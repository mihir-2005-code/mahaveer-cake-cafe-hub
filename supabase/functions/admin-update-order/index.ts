import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function isValidUuid(v: unknown): v is string {
  return typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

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

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending: ["accepted", "rejected", "cancelled"],
  accepted: ["preparing", "ready", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["out_for_delivery", "completed", "cancelled"],
  out_for_delivery: ["completed", "cancelled"],
  rejected: [],
  completed: [],
  cancelled: [],
};

const DEFAULT_NOTES: Record<string, string> = {
  accepted: "Order accepted by Mahaveer Cake & Cafe Hub.",
  rejected: "Sorry, we could not accept this order right now.",
  preparing: "Our kitchen is preparing your order fresh.",
  ready: "Your order is ready!",
  out_for_delivery: "Your order is out for delivery.",
  completed: "Order completed. Thank you for ordering from us!",
  cancelled: "Order has been cancelled.",
};

async function broadcastStatusUpdate(
  supabaseUrl: string,
  serviceRoleKey: string,
  realtimeChannel: string,
  payload: Record<string, unknown>
) {
  try {
    await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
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
    });
  } catch {
    // Non-fatal: customer tracking page also refreshes on reconnect / visibility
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

  // 4. Load existing order
  const { data: order, error: fetchErr } = await supabaseAdmin
    .from("orders")
    .select("id, order_number, order_status, payment_status, fulfillment_type, realtime_channel")
    .eq("id", orderId)
    .maybeSingle();

  if (fetchErr || !order) {
    return json(404, { error: "Order not found." });
  }

  // 5. Enforce valid status transition state machine
  const updates: Record<string, unknown> = {};
  let statusChanged = false;

  if (nextStatus && nextStatus !== order.order_status) {
    const allowed = ALLOWED_TRANSITIONS[order.order_status] || [];
    if (!allowed.includes(nextStatus)) {
      return json(409, {
        error: `Cannot change status from "${order.order_status}" to "${nextStatus}".`,
      });
    }
    if (nextStatus === "out_for_delivery" && order.fulfillment_type !== "delivery") {
      return json(400, { error: "Only delivery orders can be marked out for delivery." });
    }
    updates.order_status = nextStatus;
    statusChanged = true;
  }

  if (nextPaymentStatus && nextPaymentStatus !== order.payment_status) {
    updates.payment_status = nextPaymentStatus;
  }

  if (Object.keys(updates).length === 0) {
    return json(200, {
      unchanged: true,
      order_id: order.id,
      order_number: order.order_number,
      order_status: order.order_status,
      payment_status: order.payment_status,
    });
  }

  // 6. Apply update + record timeline entry
  const { data: updated, error: updateErr } = await supabaseAdmin
    .from("orders")
    .update(updates)
    .eq("id", order.id)
    .select("id, order_number, order_status, payment_status, updated_at")
    .single();

  if (updateErr || !updated) {
    return json(500, { error: "Could not update order." });
  }

  if (statusChanged) {
    await supabaseAdmin.from("order_status_history").insert({
      order_id: order.id,
      status: updated.order_status,
      note: note || DEFAULT_NOTES[updated.order_status] || null,
      changed_by: callerId,
    });
  }

  // 7. Broadcast PII-free status update to customer tracking channel
  await broadcastStatusUpdate(supabaseUrl, serviceRoleKey, order.realtime_channel, {
    order_status: updated.order_status,
    payment_status: updated.payment_status,
    updated_at: updated.updated_at,
    note: statusChanged ? note || DEFAULT_NOTES[updated.order_status] || null : null,
  });

  return json(200, {
    order_id: updated.id,
    order_number: updated.order_number,
    order_status: updated.order_status,
    payment_status: updated.payment_status,
    updated_at: updated.updated_at,
  });
});
