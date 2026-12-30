import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { CORS_HEADERS, isValidToken, json, maskPhone, sha256Hex } from "../_shared/crypto.ts";

const STATUS_DESCRIPTIONS: Record<string, string> = {
  pending: "We have received your order and are waiting for the cafe to confirm it.",
  accepted: "Your order has been accepted and queued for preparation.",
  preparing: "Our kitchen is freshly preparing your order.",
  ready: "Your order is ready!",
  out_for_delivery: "Your order is on the way to your delivery address.",
  completed: "Your order has been completed. Thank you for ordering from Mahaveer Cake & Cafe Hub!",
  rejected: "Sorry, the cafe could not accept this order right now.",
  cancelled: "This order has been cancelled.",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST" && req.method !== "GET") {
    return json(405, { error: "Method not allowed" });
  }

  let token = "";
  if (req.method === "GET") {
    const url = new URL(req.url);
    token = (url.searchParams.get("token") || "").trim();
  } else {
    try {
      const body = await req.json();
      token = typeof body?.token === "string" ? body.token.trim() : "";
    } catch {
      return json(400, { error: "Invalid JSON request body" });
    }
  }

  if (!isValidToken(token)) {
    return json(400, { error: "Invalid tracking link format." });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json(500, { error: "Server configuration missing" });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tokenHash = await sha256Hex(token);
  const selectCols =
    "id, order_number, customer_name, customer_phone, fulfillment_type, special_instructions, subtotal, total_amount, free_treat_selected, payment_method, payment_status, order_status, realtime_channel, created_at, updated_at";

  // 1. Primary lookup: permanent per-order tracking token hash
  let { data: order, error: orderErr } = await supabase
    .from("orders")
    .select(selectCols)
    .eq("tracking_token_hash", tokenHash)
    .maybeSingle();

  if (orderErr) {
    console.error("track-order primary lookup error", { code: orderErr.code });
    return json(500, { error: "Could not look up order." });
  }

  // 2. Secondary lookup: expiring single-order tracking grant (from history or duplicate recovery)
  if (!order) {
    const { data: grant, error: grantErr } = await supabase
      .from("order_tracking_grants")
      .select("order_id, expires_at")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (grantErr) {
      console.error("track-order grant lookup error", { code: grantErr.code });
      return json(500, { error: "Could not look up order." });
    }

    if (grant) {
      if (new Date(grant.expires_at).getTime() < Date.now()) {
        return json(410, {
          error:
            "This temporary tracking link has expired. Open My Orders or use your Recovery Code to generate a fresh link.",
          expired: true,
        });
      }

      const res = await supabase
        .from("orders")
        .select(selectCols)
        .eq("id", grant.order_id)
        .maybeSingle();

      if (res.error) {
        return json(500, { error: "Could not look up order." });
      }
      order = res.data;
    }
  }

  if (!order) {
    return json(404, { error: "Order not found for this tracking link." });
  }

  const [
    { data: items, error: itemsErr },
    { data: history, error: histErr },
    { data: settings },
    { data: feedbackRow },
  ] = await Promise.all([
    supabase
      .from("order_items")
      .select("product_name, variant_label, extra_cheese, quantity, unit_price, subtotal")
      .eq("order_id", order.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("order_status_history")
      .select("id, status, note, created_at")
      .eq("order_id", order.id)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
    supabase
      .from("store_settings")
      .select("upi_enabled, upi_id, upi_payee_name")
      .eq("id", 1)
      .maybeSingle(),
    supabase
      .from("order_feedback")
      .select("id")
      .eq("order_id", order.id)
      .maybeSingle(),
  ]);

  if (itemsErr || histErr) {
    console.error("track-order detail fetch failed", { itemsErr: itemsErr?.code, histErr: histErr?.code });
    return json(500, { error: "Could not load order timeline." });
  }

  const firstName = (order.customer_name || "").split(/\s+/)[0] || "Guest";
  const statusDescription =
    order.order_status === "ready" && order.fulfillment_type === "delivery"
      ? "Your order is packed and ready for dispatch."
      : order.order_status === "ready"
        ? "Your order is ready for pickup at the counter!"
        : STATUS_DESCRIPTIONS[order.order_status] || "";

  const responseBody: Record<string, unknown> = {
    order_number: order.order_number,
    customer_first_name: firstName,
    customer_phone_masked: maskPhone(order.customer_phone),
    fulfillment_type: order.fulfillment_type,
    special_instructions: order.special_instructions,
    subtotal: Number(order.subtotal),
    total_amount: Number(order.total_amount),
    free_treat_selected: order.free_treat_selected,
    payment_method: order.payment_method,
    payment_status: order.payment_status,
    order_status: order.order_status,
    status_description: statusDescription,
    feedback_submitted: Boolean(feedbackRow?.id),
    realtime_channel: order.realtime_channel,
    created_at: order.created_at,
    updated_at: order.updated_at,
    items: (items || []).map((i) => ({
      product_name: i.product_name,
      variant_label: i.variant_label,
      extra_cheese: i.extra_cheese,
      quantity: i.quantity,
      unit_price: Number(i.unit_price),
      subtotal: Number(i.subtotal),
    })),
    timeline: (history || []).map((h) => ({
      id: h.id,
      status: h.status,
      note: h.note,
      created_at: h.created_at,
    })),
  };

  if (
    order.payment_method === "upi" &&
    order.payment_status !== "paid" &&
    settings?.upi_enabled &&
    settings?.upi_id
  ) {
    responseBody.upi_details = {
      upi_id: settings.upi_id,
      payee_name: settings.upi_payee_name,
      amount: Number(order.total_amount),
    };
  }

  return json(200, responseBody);
});
