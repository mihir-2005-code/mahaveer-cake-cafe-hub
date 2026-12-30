import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  CORS_HEADERS,
  generateRecoveryCode,
  isValidToken,
  isValidUuid,
  json,
  randomHex,
  randomToken,
  sha256Hex,
} from "../_shared/crypto.ts";
import { sendOrderNotification } from "../_shared/whatsapp.ts";

const DEFAULT_SITE_URL = "https://mihir-2005-code.github.io/mahaveer-cake-cafe-hub";
const GRANT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface IncomingItem {
  product_id?: unknown;
  variant_id?: unknown;
  extra_cheese?: unknown;
  quantity?: unknown;
}

function getSiteBaseUrl(): string {
  return (Deno.env.get("PUBLIC_SITE_URL") || DEFAULT_SITE_URL).replace(/\/+$/, "");
}

async function createTrackingGrant(
  supabase: ReturnType<typeof createClient>,
  orderId: string,
  purpose: "history" | "duplicate_recovery"
): Promise<{ token: string; path: string } | null> {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + GRANT_TTL_MS).toISOString();

  const { error } = await supabase.from("order_tracking_grants").insert({
    order_id: orderId,
    token_hash: tokenHash,
    purpose,
    expires_at: expiresAt,
  });

  if (error) {
    console.error("Failed to create tracking grant", { code: error.code, purpose });
    return null;
  }

  return { token, path: `track/?token=${encodeURIComponent(token)}` };
}

async function buildDuplicateResponse(
  supabase: ReturnType<typeof createClient>,
  existingOrder: {
    id: string;
    order_number: string;
    order_status: string;
    payment_status: string;
    payment_method: string;
    fulfillment_type: string;
    free_treat_selected: string | null;
    subtotal: number;
    total_amount: number;
    idempotency_secret_hash: string | null;
    created_at: string;
  },
  settings: { upi_enabled?: boolean; upi_id?: string | null; upi_payee_name?: string | null },
  clientRequestSecret: string,
  historyVaultId: string | null
): Promise<Response> {
  // Verify caller legitimately owns this duplicate checkout attempt
  let callerVerified = false;

  if (clientRequestSecret && existingOrder.idempotency_secret_hash) {
    const providedHash = await sha256Hex(clientRequestSecret);
    if (providedHash === existingOrder.idempotency_secret_hash) {
      callerVerified = true;
    }
  }

  if (!callerVerified && historyVaultId) {
    const { data: link } = await supabase
      .from("customer_vault_orders")
      .select("id")
      .eq("vault_id", historyVaultId)
      .eq("order_id", existingOrder.id)
      .maybeSingle();
    if (link) callerVerified = true;
  }

  // If unverified caller happened to reuse a client_request_id, never leak order details or tracking token!
  if (!callerVerified) {
    return json(200, {
      duplicate: true,
      verified_owner: false,
      order_number: existingOrder.order_number,
      order_status: existingOrder.order_status,
      message: "This order was already submitted. Open your saved tracking link or My Orders to view live status.",
    });
  }

  const [{ data: items }, grant] = await Promise.all([
    supabase
      .from("order_items")
      .select("product_name, variant_label, extra_cheese, quantity, unit_price, subtotal")
      .eq("order_id", existingOrder.id)
      .order("created_at", { ascending: true }),
    createTrackingGrant(supabase, existingOrder.id, "duplicate_recovery"),
  ]);

  const body: Record<string, unknown> = {
    duplicate: true,
    verified_owner: true,
    order_number: existingOrder.order_number,
    order_status: existingOrder.order_status,
    payment_status: existingOrder.payment_status,
    payment_method: existingOrder.payment_method,
    fulfillment_type: existingOrder.fulfillment_type,
    free_treat_selected: existingOrder.free_treat_selected,
    subtotal: Number(existingOrder.subtotal),
    total_amount: Number(existingOrder.total_amount),
    created_at: existingOrder.created_at,
    items: (items || []).map((i) => ({
      product_name: i.product_name,
      variant_label: i.variant_label,
      extra_cheese: i.extra_cheese,
      quantity: i.quantity,
      unit_price: Number(i.unit_price),
      subtotal: Number(i.subtotal),
    })),
    message: "This order was already placed safely. Here is your live tracking link.",
  };

  if (grant) {
    body.tracking_token = grant.token;
    body.tracking_path = grant.path;
  }

  if (
    existingOrder.payment_method === "upi" &&
    existingOrder.payment_status !== "paid" &&
    settings.upi_enabled &&
    settings.upi_id
  ) {
    body.upi_details = {
      upi_id: settings.upi_id,
      payee_name: settings.upi_payee_name,
      amount: Number(existingOrder.total_amount),
    };
  }

  return json(200, body);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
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

  // 1. Validate store availability & settings
  const { data: settings, error: settingsErr } = await supabase
    .from("store_settings")
    .select("*")
    .eq("id", 1)
    .single();

  if (settingsErr || !settings) {
    return json(500, { error: "Could not load store settings" });
  }
  if (!settings.is_accepting_orders) {
    return json(503, { error: "The cafe is not accepting online orders right now. Please call us directly." });
  }

  // Optional existing guest history session token (to attach new orders to the same PostgreSQL vault)
  let historyVaultId: string | null = null;
  const incomingHistoryToken = typeof payload.history_token === "string" ? payload.history_token.trim() : "";
  if (incomingHistoryToken && isValidToken(incomingHistoryToken)) {
    const incomingHash = await sha256Hex(incomingHistoryToken);
    const { data: sess } = await supabase
      .from("customer_vault_sessions")
      .select("id, vault_id")
      .eq("session_token_hash", incomingHash)
      .maybeSingle();
    if (sess?.vault_id) {
      historyVaultId = sess.vault_id;
      await supabase
        .from("customer_vault_sessions")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", sess.id);
    }
  }

  // Optional per-attempt secret for verified duplicate tracking recovery
  const rawReqSecret = typeof payload.client_request_secret === "string" ? payload.client_request_secret.trim() : "";
  const clientRequestSecret = rawReqSecret && isValidToken(rawReqSecret) ? rawReqSecret : "";
  const idempotencySecretHash = clientRequestSecret ? await sha256Hex(clientRequestSecret) : null;

  // 2. Validate idempotency key (optional UUID per checkout attempt)
  let clientRequestId: string | null = null;
  if (payload.client_request_id !== undefined && payload.client_request_id !== null && payload.client_request_id !== "") {
    if (!isValidUuid(payload.client_request_id)) {
      return json(400, { error: "Invalid client_request_id format" });
    }
    clientRequestId = payload.client_request_id;

    const { data: existingOrder } = await supabase
      .from("orders")
      .select(
        "id, order_number, order_status, payment_status, payment_method, fulfillment_type, free_treat_selected, subtotal, total_amount, idempotency_secret_hash, created_at"
      )
      .eq("client_request_id", clientRequestId)
      .maybeSingle();

    if (existingOrder) {
      return await buildDuplicateResponse(supabase, existingOrder, settings, clientRequestSecret, historyVaultId);
    }
  }

  // 3. Validate customer fields
  const customerName = typeof payload.customer_name === "string" ? payload.customer_name.trim() : "";
  const customerPhone = typeof payload.customer_phone === "string" ? payload.customer_phone.trim() : "";
  const fulfillmentType = payload.fulfillment_type;
  const deliveryAddress = typeof payload.delivery_address === "string" ? payload.delivery_address.trim() : "";
  const specialInstructions = typeof payload.special_instructions === "string" ? payload.special_instructions.trim() : "";
  const paymentMethod = payload.payment_method;
  const freeTreatInput = typeof payload.free_treat_selected === "string" ? payload.free_treat_selected.trim() : "";

  if (customerName.length < 2 || customerName.length > 100) {
    return json(400, { error: "Please enter a valid full name (2–100 characters)." });
  }
  if (!/^[0-9+\-\s()]{8,20}$/.test(customerPhone)) {
    return json(400, { error: "Please enter a valid mobile number." });
  }
  if (fulfillmentType !== "pickup" && fulfillmentType !== "delivery") {
    return json(400, { error: "Fulfillment type must be pickup or delivery." });
  }
  if (fulfillmentType === "delivery" && (deliveryAddress.length < 5 || deliveryAddress.length > 500)) {
    return json(400, { error: "Please enter a complete delivery address (at least 5 characters)." });
  }
  if (specialInstructions.length > 500) {
    return json(400, { error: "Special instructions must be 500 characters or fewer." });
  }
  if (
    paymentMethod !== "cash_on_pickup" &&
    paymentMethod !== "cash_on_delivery" &&
    paymentMethod !== "upi"
  ) {
    return json(400, { error: "Invalid payment method selected." });
  }
  if (paymentMethod === "cash_on_pickup" && fulfillmentType !== "pickup") {
    return json(400, { error: "Cash on pickup is only available for pickup orders." });
  }
  if (paymentMethod === "cash_on_delivery" && fulfillmentType !== "delivery") {
    return json(400, { error: "Cash on delivery is only available for delivery orders." });
  }
  if (paymentMethod === "upi" && !settings.upi_enabled) {
    return json(400, { error: "Direct UPI payment is currently unavailable. Please choose cash." });
  }

  // 4. Validate requested items (ignore ANY client-supplied prices or totals!)
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return json(400, { error: "Your order must contain at least one item." });
  }
  if (payload.items.length > 30) {
    return json(400, { error: "Maximum 30 distinct line items per online order." });
  }

  const parsedItems: { product_id: string; variant_id: string | null; extra_cheese: boolean; quantity: number }[] = [];
  const productIds = new Set<string>();

  for (const raw of payload.items as IncomingItem[]) {
    if (!raw || typeof raw !== "object") {
      return json(400, { error: "Invalid item format." });
    }
    if (!isValidUuid(raw.product_id)) {
      return json(400, { error: "Invalid product ID." });
    }
    let variantId: string | null = null;
    if (raw.variant_id !== undefined && raw.variant_id !== null && raw.variant_id !== "") {
      if (!isValidUuid(raw.variant_id)) {
        return json(400, { error: "Invalid variant ID." });
      }
      variantId = raw.variant_id;
    }
    const qty = Number(raw.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
      return json(400, { error: "Each item quantity must be a whole number between 1 and 50." });
    }
    const extraCheese = raw.extra_cheese === true;
    productIds.add(raw.product_id);
    parsedItems.push({ product_id: raw.product_id, variant_id: variantId, extra_cheese: extraCheese, quantity: qty });
  }

  // 5. Fetch trusted products & variants from DB
  const { data: dbProducts, error: prodErr } = await supabase
    .from("products")
    .select("id, name, price, is_available, allow_extra_cheese, extra_cheese_price")
    .in("id", Array.from(productIds));

  if (prodErr || !dbProducts) {
    return json(500, { error: "Could not verify products." });
  }
  const productMap = new Map(dbProducts.map((p) => [p.id, p]));

  const { data: allVariantsForProducts, error: varErr } = await supabase
    .from("product_variants")
    .select("id, product_id, label, price, is_available")
    .in("product_id", Array.from(productIds));

  if (varErr || !allVariantsForProducts) {
    return json(500, { error: "Could not verify product variants." });
  }
  const variantById = new Map(allVariantsForProducts.map((v) => [v.id, v]));
  const productsWithVariants = new Set(allVariantsForProducts.map((v) => v.product_id));

  // 6. Compute trusted subtotal & immutable order_items snapshots
  const orderItemRows: {
    product_id: string;
    variant_id: string | null;
    product_name: string;
    variant_label: string | null;
    extra_cheese: boolean;
    quantity: number;
    unit_price: number;
    subtotal: number;
  }[] = [];

  let computedSubtotal = 0;

  for (const reqItem of parsedItems) {
    const product = productMap.get(reqItem.product_id);
    if (!product) {
      return json(400, { error: "One or more selected items no longer exist." });
    }
    if (!product.is_available) {
      return json(409, { error: `"${product.name}" is currently unavailable.` });
    }

    let unitPrice = Number(product.price);
    let variantLabel: string | null = null;
    let resolvedVariantId: string | null = null;

    if (productsWithVariants.has(product.id)) {
      if (!reqItem.variant_id) {
        return json(400, { error: `Please select a size/option for "${product.name}".` });
      }
      const variant = variantById.get(reqItem.variant_id);
      if (!variant || variant.product_id !== product.id) {
        return json(400, { error: `Invalid option selected for "${product.name}".` });
      }
      if (!variant.is_available) {
        return json(409, { error: `"${product.name} (${variant.label})" is currently unavailable.` });
      }
      unitPrice = Number(variant.price);
      variantLabel = variant.label;
      resolvedVariantId = variant.id;
    } else if (reqItem.variant_id) {
      return json(400, { error: `Invalid option for "${product.name}".` });
    }

    let appliedExtraCheese = false;
    if (reqItem.extra_cheese) {
      if (!product.allow_extra_cheese) {
        return json(400, { error: `Extra cheese is not available for "${product.name}".` });
      }
      unitPrice += Number(product.extra_cheese_price);
      appliedExtraCheese = true;
    }

    unitPrice = Math.round(unitPrice * 100) / 100;
    const lineSubtotal = Math.round(unitPrice * reqItem.quantity * 100) / 100;
    computedSubtotal = Math.round((computedSubtotal + lineSubtotal) * 100) / 100;

    orderItemRows.push({
      product_id: product.id,
      variant_id: resolvedVariantId,
      product_name: product.name,
      variant_label: variantLabel,
      extra_cheese: appliedExtraCheese,
      quantity: reqItem.quantity,
      unit_price: unitPrice,
      subtotal: lineSubtotal,
    });
  }

  // 7. Server-side complimentary treat validation
  const threshold = Number(settings.free_treat_threshold);
  const allowedFreebies: string[] = Array.isArray(settings.free_treat_options) ? settings.free_treat_options : [];
  let freeTreatSelected: string | null = null;
  if (computedSubtotal >= threshold && allowedFreebies.length > 0) {
    if (freeTreatInput && allowedFreebies.includes(freeTreatInput)) {
      freeTreatSelected = freeTreatInput;
    } else {
      freeTreatSelected = allowedFreebies[0];
    }
  }

  // 8. Ensure a persistent guest order vault exists (ZERO raw credentials stored!)
  let createdVaultCredentials: { history_token: string; recovery_code: string } | null = null;
  let targetVaultId = historyVaultId;

  if (!targetVaultId) {
    const recoveryCode = generateRecoveryCode();
    const recoveryCodeHash = await sha256Hex(recoveryCode);
    const historyToken = randomToken(32);
    const sessionTokenHash = await sha256Hex(historyToken);

    const { data: vaultRow, error: vaultErr } = await supabase
      .from("customer_order_vaults")
      .insert({ recovery_code_hash: recoveryCodeHash })
      .select("id")
      .single();

    if (!vaultErr && vaultRow?.id) {
      const { error: sessErr } = await supabase.from("customer_vault_sessions").insert({
        vault_id: vaultRow.id,
        session_token_hash: sessionTokenHash,
      });
      if (!sessErr) {
        targetVaultId = vaultRow.id;
        createdVaultCredentials = { history_token: historyToken, recovery_code: recoveryCode };
      } else {
        console.error("Failed to create vault session", { code: sessErr.code });
      }
    } else if (vaultErr) {
      console.error("Failed to create order vault", { code: vaultErr.code });
    }
  }

  // 9. Generate cryptographically secure tracking token (store ONLY SHA-256 hash!)
  const trackingToken = randomToken(32);
  const trackingTokenHash = await sha256Hex(trackingToken);
  const realtimeChannel = randomHex(16);
  const initialPaymentStatus = paymentMethod === "upi" ? "pending_verification" : "unpaid";

  // 10. Atomically create order + items + initial pending timeline row + vault link
  const { data: createdOrder, error: rpcErr } = await supabase.rpc("create_order_atomic", {
    p_client_request_id: clientRequestId,
    p_idempotency_secret_hash: idempotencySecretHash,
    p_customer_name: customerName,
    p_customer_phone: customerPhone,
    p_delivery_address: fulfillmentType === "delivery" ? deliveryAddress : null,
    p_fulfillment_type: fulfillmentType,
    p_special_instructions: specialInstructions || null,
    p_subtotal: computedSubtotal,
    p_total_amount: computedSubtotal,
    p_free_treat_selected: freeTreatSelected,
    p_payment_method: paymentMethod,
    p_payment_status: initialPaymentStatus,
    p_tracking_token_hash: trackingTokenHash,
    p_realtime_channel: realtimeChannel,
    p_items: orderItemRows,
    p_vault_id: targetVaultId,
    p_initial_note: "Order received — waiting for cafe confirmation.",
  });

  if (rpcErr || !createdOrder) {
    if (rpcErr?.code === "23505" && clientRequestId) {
      const { data: dup } = await supabase
        .from("orders")
        .select(
          "id, order_number, order_status, payment_status, payment_method, fulfillment_type, free_treat_selected, subtotal, total_amount, idempotency_secret_hash, created_at"
        )
        .eq("client_request_id", clientRequestId)
        .maybeSingle();
      if (dup) {
        return await buildDuplicateResponse(supabase, dup, settings, clientRequestSecret, historyVaultId);
      }
    }
    console.error("create_order_atomic failed", { code: rpcErr?.code });
    return json(500, { error: "Could not place order. Please try again." });
  }

  const orderId = String(createdOrder.id);
  const orderNumber = String(createdOrder.order_number);
  const trackingPath = `track/?token=${encodeURIComponent(trackingToken)}`;
  const fullTrackingUrl = `${getSiteBaseUrl()}/${trackingPath}`;

  // 11. Trigger order confirmation notification (non-fatal if unconfigured or fails)
  const notification = await sendOrderNotification(supabase, {
    orderId,
    orderNumber,
    customerName,
    customerPhone,
    totalAmount: Number(createdOrder.total_amount),
    fulfillmentType,
    eventType: "order_placed",
    trackingUrl: fullTrackingUrl,
    recoveryCode: createdVaultCredentials?.recovery_code || null,
  });

  // 12. Return safe confirmation payload + ONE-TIME raw tracking token
  const responseBody: Record<string, unknown> = {
    duplicate: false,
    order_number: orderNumber,
    tracking_token: trackingToken,
    tracking_path: trackingPath,
    realtime_channel: realtimeChannel,
    subtotal: Number(createdOrder.subtotal),
    total_amount: Number(createdOrder.total_amount),
    free_treat_selected: createdOrder.free_treat_selected,
    fulfillment_type: fulfillmentType,
    payment_method: createdOrder.payment_method,
    payment_status: createdOrder.payment_status,
    order_status: createdOrder.order_status,
    created_at: createdOrder.created_at,
    items: orderItemRows.map((i) => ({
      product_name: i.product_name,
      variant_label: i.variant_label,
      extra_cheese: i.extra_cheese,
      quantity: i.quantity,
      unit_price: i.unit_price,
      subtotal: i.subtotal,
    })),
    notification,
  };

  if (createdVaultCredentials) {
    responseBody.history_token = createdVaultCredentials.history_token;
    responseBody.recovery_code = createdVaultCredentials.recovery_code;
  }

  if (paymentMethod === "upi" && settings.upi_enabled && settings.upi_id) {
    responseBody.upi_details = {
      upi_id: settings.upi_id,
      payee_name: settings.upi_payee_name,
      amount: Number(createdOrder.total_amount),
    };
  }

  return json(201, responseBody);
});
