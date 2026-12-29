import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(hash));
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "****";
  return `••••••${digits.slice(-4)}`;
}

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

  // Cryptographic token must be present and well-formed (32 bytes base64url ≈ 43 chars)
  if (token.length < 32 || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return json(400, { error: "Invalid tracking link." });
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

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select(
      "id, order_number, customer_name, customer_phone, fulfillment_type, special_instructions, subtotal, total_amount, free_treat_selected, payment_method, payment_status, order_status, realtime_channel, created_at, updated_at"
    )
    .eq("tracking_token_hash", tokenHash)
    .maybeSingle();

  if (orderErr) {
    return json(500, { error: "Could not look up order." });
  }
  if (!order) {
    return json(404, { error: "Order not found for this tracking link." });
  }

  const [{ data: items }, { data: history }, { data: settings }] = await Promise.all([
    supabase
      .from("order_items")
      .select("product_name, variant_label, extra_cheese, quantity, unit_price, subtotal")
      .eq("order_id", order.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("order_status_history")
      .select("status, note, created_at")
      .eq("order_id", order.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("store_settings")
      .select("upi_enabled, upi_id, upi_payee_name")
      .eq("id", 1)
      .maybeSingle(),
  ]);

  const firstName = (order.customer_name || "").split(/\s+/)[0] || "Guest";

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
    timeline: history || [],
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
