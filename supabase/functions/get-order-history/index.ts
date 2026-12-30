import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  CORS_HEADERS,
  generateRecoveryCode,
  getClientIp,
  isValidToken,
  json,
  normalizeRecoveryCode,
  randomToken,
  sha256Hex,
} from "../_shared/crypto.ts";

const GRANT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_FAILED_RECOVERY_ATTEMPTS = 10;
const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

async function isRateLimited(supabase: ReturnType<typeof createClient>, ipHash: string): Promise<boolean> {
  const since = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
  const { count } = await supabase
    .from("order_recovery_attempts")
    .select("id", { count: "exact", head: true })
    .eq("ip_hash", ipHash)
    .eq("succeeded", false)
    .gte("created_at", since);
  return (count || 0) >= MAX_FAILED_RECOVERY_ATTEMPTS;
}

async function logAttempt(supabase: ReturnType<typeof createClient>, ipHash: string, succeeded: boolean) {
  await supabase.from("order_recovery_attempts").insert({ ip_hash: ipHash, succeeded });
}

function extractTrackingToken(input: string): string {
  const raw = input.trim();
  if (isValidToken(raw)) return raw;
  try {
    const parsed = new URL(raw);
    const param = (parsed.searchParams.get("token") || "").trim();
    if (isValidToken(param)) return param;
  } catch {
    // Check relative path style: track/?token=...
    const m = raw.match(/[?&]token=([A-Za-z0-9_-]{32,128})/);
    if (m && isValidToken(m[1])) return m[1];
  }
  return "";
}

async function loadVaultOrdersWithGrants(
  supabase: ReturnType<typeof createClient>,
  vaultId: string
) {
  const { data: links, error: linkErr } = await supabase
    .from("customer_vault_orders")
    .select("order_id")
    .eq("vault_id", vaultId);

  if (linkErr) {
    throw linkErr;
  }
  const orderIds = (links || []).map((l) => l.order_id);
  if (!orderIds.length) return [];

  const { data: orders, error: ordErr } = await supabase
    .from("orders")
    .select(
      "id, order_number, fulfillment_type, payment_method, payment_status, order_status, free_treat_selected, subtotal, total_amount, created_at, updated_at, order_items(product_name, variant_label, extra_cheese, quantity, unit_price, subtotal), order_feedback(id)"
    )
    .in("id", orderIds)
    .order("created_at", { ascending: false })
    .limit(50);

  if (ordErr) throw ordErr;
  if (!orders?.length) return [];

  // Mint fresh single-order expiring tracking grants (only SHA-256 hashes stored in DB!)
  const expiresAt = new Date(Date.now() + GRANT_TTL_MS).toISOString();
  const grantRows: { order_id: string; token_hash: string; purpose: "history"; expires_at: string }[] = [];
  const rawTokens = new Map<string, string>();

  for (const o of orders) {
    const token = randomToken(32);
    rawTokens.set(o.id, token);
    grantRows.push({
      order_id: o.id,
      token_hash: await sha256Hex(token),
      purpose: "history",
      expires_at: expiresAt,
    });
  }

  const { error: grantErr } = await supabase.from("order_tracking_grants").insert(grantRows);
  if (grantErr) {
    console.error("Failed to insert history tracking grants", { code: grantErr.code });
  }

  // Opportunistically clean up expired grants/attempts
  if (Math.random() < 0.15) {
    await supabase.rpc("cleanup_expired_tracking_grants");
  }

  return orders.map((o) => {
    const rawToken = grantErr ? "" : rawTokens.get(o.id) || "";
    return {
      order_number: o.order_number,
      fulfillment_type: o.fulfillment_type,
      payment_method: o.payment_method,
      payment_status: o.payment_status,
      order_status: o.order_status,
      feedback_submitted: Array.isArray(o.order_feedback)
        ? o.order_feedback.length > 0
        : Boolean(o.order_feedback && (o.order_feedback as { id?: string }).id),
      free_treat_selected: o.free_treat_selected,
      subtotal: Number(o.subtotal),
      total_amount: Number(o.total_amount),
      created_at: o.created_at,
      updated_at: o.updated_at,
      tracking_token: rawToken || undefined,
      tracking_path: rawToken ? `track/?token=${encodeURIComponent(rawToken)}` : "",
      items: Array.isArray(o.order_items)
        ? o.order_items.map((i) => ({
            product_name: i.product_name,
            variant_label: i.variant_label,
            extra_cheese: i.extra_cheese,
            quantity: i.quantity,
            unit_price: Number(i.unit_price),
            subtotal: Number(i.subtotal),
          }))
        : [],
    };
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON request body" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json(500, { error: "Server configuration missing" });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const action = typeof body.action === "string" ? body.action.trim() : "list";
  const ipHash = await sha256Hex(getClientIp(req));

  // ========================================================================
  // Action: link_order — import a pre-existing order via its tracking link
  // ========================================================================
  if (action === "link_order") {
    if (await isRateLimited(supabase, ipHash)) {
      return json(429, { error: "Too many attempts. Please wait 15 minutes and try again." });
    }

    const token = extractTrackingToken(typeof body.tracking_token === "string" ? body.tracking_token : "");
    if (!token) {
      await logAttempt(supabase, ipHash, false);
      return json(400, { error: "Please paste a valid tracking link or token." });
    }

    const tokenHash = await sha256Hex(token);
    let orderId: string | null = null;

    const { data: order } = await supabase
      .from("orders")
      .select("id")
      .eq("tracking_token_hash", tokenHash)
      .maybeSingle();

    if (order?.id) {
      orderId = order.id;
    } else {
      const { data: grant } = await supabase
        .from("order_tracking_grants")
        .select("order_id, expires_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (grant?.order_id && new Date(grant.expires_at).getTime() >= Date.now()) {
        orderId = grant.order_id;
      }
    }

    if (!orderId) {
      await logAttempt(supabase, ipHash, false);
      return json(404, { error: "Order not found or tracking link expired." });
    }

    // Resolve or create caller's vault
    let vaultId: string | null = null;
    let newCredentials: { history_token: string; recovery_code: string } | null = null;
    const incomingHistoryToken = typeof body.history_token === "string" ? body.history_token.trim() : "";

    if (incomingHistoryToken && isValidToken(incomingHistoryToken)) {
      const sessHash = await sha256Hex(incomingHistoryToken);
      const { data: sess } = await supabase
        .from("customer_vault_sessions")
        .select("vault_id")
        .eq("session_token_hash", sessHash)
        .maybeSingle();
      if (sess?.vault_id) vaultId = sess.vault_id;
    }

    if (!vaultId) {
      const recoveryCode = generateRecoveryCode();
      const historyToken = randomToken(32);
      const { data: vaultRow, error: vErr } = await supabase
        .from("customer_order_vaults")
        .insert({ recovery_code_hash: await sha256Hex(recoveryCode) })
        .select("id")
        .single();
      if (vErr || !vaultRow?.id) {
        return json(500, { error: "Could not save order to history vault." });
      }
      const { error: sErr } = await supabase.from("customer_vault_sessions").insert({
        vault_id: vaultRow.id,
        session_token_hash: await sha256Hex(historyToken),
      });
      if (sErr) {
        return json(500, { error: "Could not create history session." });
      }
      vaultId = vaultRow.id;
      newCredentials = { history_token: historyToken, recovery_code: recoveryCode };
    }

    await supabase
      .from("customer_vault_orders")
      .upsert({ vault_id: vaultId, order_id: orderId }, { onConflict: "vault_id,order_id" });
    await logAttempt(supabase, ipHash, true);

    try {
      const orders = await loadVaultOrdersWithGrants(supabase, vaultId);
      return json(200, {
        linked: true,
        orders,
        ...(newCredentials || {}),
      });
    } catch {
      return json(500, { error: "Order linked, but could not reload history." });
    }
  }

  // ========================================================================
  // Action: list — retrieve persistent history via history_token OR recovery_code
  // ========================================================================
  const incomingHistoryToken = typeof body.history_token === "string" ? body.history_token.trim() : "";
  const incomingRecoveryCode = normalizeRecoveryCode(body.recovery_code);

  if (incomingHistoryToken) {
    if (!isValidToken(incomingHistoryToken)) {
      return json(401, { error: "Invalid history session token." });
    }
    const sessHash = await sha256Hex(incomingHistoryToken);
    const { data: sess, error: sessErr } = await supabase
      .from("customer_vault_sessions")
      .select("id, vault_id")
      .eq("session_token_hash", sessHash)
      .maybeSingle();

    if (sessErr) return json(500, { error: "Could not verify order history session." });
    if (!sess?.vault_id) {
      return json(404, { error: "Order history session not found. Use your Recovery Code to restore orders." });
    }

    const nowIso = new Date().toISOString();
    await Promise.all([
      supabase.from("customer_vault_sessions").update({ last_used_at: nowIso }).eq("id", sess.id),
      supabase.from("customer_order_vaults").update({ last_accessed_at: nowIso }).eq("id", sess.vault_id),
    ]);

    try {
      const orders = await loadVaultOrdersWithGrants(supabase, sess.vault_id);
      return json(200, { orders });
    } catch {
      return json(500, { error: "Could not load order history." });
    }
  }

  if (body.recovery_code !== undefined) {
    if (await isRateLimited(supabase, ipHash)) {
      return json(429, { error: "Too many failed attempts. Please wait 15 minutes and try again." });
    }
    if (!incomingRecoveryCode) {
      await logAttempt(supabase, ipHash, false);
      return json(400, { error: "Invalid recovery code format. Expected MH-XXXX-XXXX-XXXX." });
    }

    const codeHash = await sha256Hex(incomingRecoveryCode);
    const { data: vault, error: vErr } = await supabase
      .from("customer_order_vaults")
      .select("id")
      .eq("recovery_code_hash", codeHash)
      .maybeSingle();

    if (vErr) return json(500, { error: "Could not verify recovery code." });
    if (!vault?.id) {
      await logAttempt(supabase, ipHash, false);
      return json(404, { error: "No order history found for that recovery code." });
    }

    await logAttempt(supabase, ipHash, true);

    // Issue an independent device session token so existing devices remain signed in!
    const newSessionToken = randomToken(32);
    const nowIso = new Date().toISOString();
    const { error: sessInsertErr } = await supabase.from("customer_vault_sessions").insert({
      vault_id: vault.id,
      session_token_hash: await sha256Hex(newSessionToken),
      last_used_at: nowIso,
    });
    if (sessInsertErr) {
      return json(500, { error: "Could not create device session." });
    }
    await supabase.from("customer_order_vaults").update({ last_accessed_at: nowIso }).eq("id", vault.id);

    try {
      const orders = await loadVaultOrdersWithGrants(supabase, vault.id);
      return json(200, {
        recovered: true,
        history_token: newSessionToken,
        orders,
      });
    } catch {
      return json(500, { error: "Could not load recovered order history." });
    }
  }

  return json(400, { error: "Provide a history_token or recovery_code." });
});
