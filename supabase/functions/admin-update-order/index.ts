import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { CORS_HEADERS, isValidUuid, json } from "../_shared/crypto.ts";
import { sendOrderNotification, type NotificationEventType } from "../_shared/whatsapp.ts";

const VALID_ORDER_STATUSES = [
  "pending",
  "accepted",
  "rejected",
  "preparing",
  "ready",
  "out_for_delivery",
  "completed",
  "cancelled",
] as const;

const VALID_PAYMENT_STATUSES = ["unpaid", "pending_verification", "paid"] as const;

async function broadcastStatusUpdate(
  supabaseUrl: string,
  serviceRoleKey: string,
  realtimeChannel: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; status: number }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({
        messages: [
          {
            topic: `order:${realtimeChannel}`,
            event: "status_update",
            payload, // Strictly PII-free: no name, phone, address, or token!
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("Realtime broadcast failed", {
        status: res.status,
        reason: errText.slice(0, 160),
      });
      return { ok: false, status: res.status };
    }

    return { ok: true, status: res.status };
  } catch (err) {
    console.error("Realtime broadcast request error", {
      message: err instanceof Error ? err.message.slice(0, 160) : "unknown",
    });
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timeout);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authHeader = req.headers.get("Authorization") || "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json(500, { error: "Server configuration missing" });
  }

  if (!authHeader.startsWith("Bearer ")) {
    return json(401, { error: "Missing authorization token." });
  }
  const jwt = authHeader.slice(7).trim();

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Verify caller's Supabase Auth JWT
  const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return json(401, { error: "Invalid or expired session." });
  }
  const callerId = userData.user.id;

  // 2. Verify caller is explicitly listed in public.admin_users
  const { data: adminRow, error: adminErr } = await supabaseAdmin
    .from("admin_users")
    .select("id")
    .eq("user_id", callerId)
    .maybeSingle();

  if (adminErr || !adminRow) {
    return json(403, { error: "Forbidden: administrator access required." });
  }

  // 3. Parse and validate body
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON request body." });
  }

  if (!isValidUuid(body.order_id)) {
    return json(400, { error: "Invalid order_id." });
  }
  const orderId = body.order_id;
  const nextStatus = typeof body.order_status === "string" ? body.order_status.trim() : "";
  const nextPaymentStatus = typeof body.payment_status === "string" ? body.payment_status.trim() : "";
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";

  if (!nextStatus && !nextPaymentStatus) {
    return json(400, { error: "Provide order_status and/or payment_status to update." });
  }
  if (nextStatus && !VALID_ORDER_STATUSES.includes(nextStatus as typeof VALID_ORDER_STATUSES[number])) {
    return json(400, { error: "Invalid order_status value." });
  }
  if (
    nextPaymentStatus &&
    !VALID_PAYMENT_STATUSES.includes(nextPaymentStatus as typeof VALID_PAYMENT_STATUSES[number])
  ) {
    return json(400, { error: "Invalid payment_status value." });
  }

  // 4. Execute atomic PostgreSQL transaction (row lock + transition check + order update + history insert)
  const { data: txResult, error: rpcErr } = await supabaseAdmin.rpc("admin_transition_order", {
    p_order_id: orderId,
    p_next_status: nextStatus || null,
    p_next_payment_status: nextPaymentStatus || null,
    p_note: note || null,
    p_changed_by: callerId,
  });

  if (rpcErr || !txResult) {
    if (rpcErr?.code === "P0002") return json(404, { error: rpcErr.message || "Order not found." });
    if (rpcErr?.code === "P0001") return json(409, { error: rpcErr.message || "Invalid status transition." });
    if (rpcErr?.code === "22023") return json(400, { error: rpcErr.message || "Invalid update parameters." });
    console.error("admin_transition_order failed", { code: rpcErr?.code });
    return json(500, { error: "Could not update order." });
  }

  if (txResult.unchanged) {
    return json(200, {
      unchanged: true,
      order_id: txResult.order_id,
      order_number: txResult.order_number,
      order_status: txResult.order_status,
      payment_status: txResult.payment_status,
      broadcast_sent: false,
    });
  }

  // 5. Broadcast strictly PII-free update to the customer's tracking channel & validate HTTP response
  const broadcast = await broadcastStatusUpdate(
    supabaseUrl,
    serviceRoleKey,
    String(txResult.realtime_channel),
    {
      order_status: txResult.order_status,
      payment_status: txResult.payment_status,
      updated_at: txResult.updated_at,
      status_changed: Boolean(txResult.status_changed),
      payment_changed: Boolean(txResult.payment_changed),
      note: txResult.history_note || null,
    }
  );

  // 6. Trigger WhatsApp customer notification when order status changed (non-fatal)
  let notification = null;
  if (txResult.status_changed && txResult.order_status !== "pending") {
    notification = await sendOrderNotification(supabaseAdmin, {
      orderId: String(txResult.order_id),
      orderNumber: String(txResult.order_number),
      customerName: String(txResult.customer_name || "Guest"),
      customerPhone: String(txResult.customer_phone || ""),
      totalAmount: Number(txResult.total_amount || 0),
      fulfillmentType: String(txResult.fulfillment_type || "pickup"),
      eventType: txResult.order_status as NotificationEventType,
      note: txResult.history_note ? String(txResult.history_note) : null,
    });
  }

  return json(200, {
    order_id: txResult.order_id,
    order_number: txResult.order_number,
    order_status: txResult.order_status,
    payment_status: txResult.payment_status,
    updated_at: txResult.updated_at,
    status_changed: Boolean(txResult.status_changed),
    payment_changed: Boolean(txResult.payment_changed),
    broadcast_sent: broadcast.ok,
    broadcast_status: broadcast.status,
    notification,
  });
});
