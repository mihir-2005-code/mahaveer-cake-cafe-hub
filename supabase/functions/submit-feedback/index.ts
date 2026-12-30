import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { CORS_HEADERS, isValidToken, json, sha256Hex } from "../_shared/crypto.ts";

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
    return json(400, { error: "Invalid JSON request body." });
  }

  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!isValidToken(token)) {
    return json(400, { error: "Invalid tracking link format." });
  }

  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return json(400, { error: "Please select a star rating from 1 to 5." });
  }

  const comment = typeof body.comment === "string" ? body.comment.trim() : "";
  if (comment.length > 1000) {
    return json(400, { error: "Feedback message must be 1,000 characters or fewer." });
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

  // 1. Verify tracking token against permanent order token OR active single-order grant
  let { data: order, error: orderErr } = await supabase
    .from("orders")
    .select("id, order_number, order_status")
    .eq("tracking_token_hash", tokenHash)
    .maybeSingle();

  if (orderErr) {
    console.error("submit-feedback primary lookup error", { code: orderErr.code });
    return json(500, { error: "Could not verify order." });
  }

  if (!order) {
    const { data: grant, error: grantErr } = await supabase
      .from("order_tracking_grants")
      .select("order_id, expires_at")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (grantErr) {
      console.error("submit-feedback grant lookup error", { code: grantErr.code });
      return json(500, { error: "Could not verify order." });
    }

    if (grant) {
      if (new Date(grant.expires_at).getTime() < Date.now()) {
        return json(410, {
          error: "This temporary tracking link has expired. Open My Orders to get a fresh link.",
          expired: true,
        });
      }
      const res = await supabase
        .from("orders")
        .select("id, order_number, order_status")
        .eq("id", grant.order_id)
        .maybeSingle();
      if (res.error) return json(500, { error: "Could not verify order." });
      order = res.data;
    }
  }

  if (!order) {
    return json(404, { error: "Order not found for this tracking link." });
  }

  // 2. Allow feedback ONLY after order is completed / delivered
  if (order.order_status !== "completed") {
    return json(409, {
      error: "Private feedback is available once your order has been completed.",
    });
  }

  // 3. Save private feedback (unique constraint enforces 1 submission per order)
  const { error: insertErr } = await supabase.from("order_feedback").insert({
    order_id: order.id,
    rating,
    comment,
  });

  if (insertErr) {
    if (insertErr.code === "23505") {
      return json(409, {
        error: "Feedback has already been submitted for this order. Thank you!",
        already_submitted: true,
      });
    }
    console.error("submit-feedback insert error", { code: insertErr.code });
    return json(500, { error: "Could not save your feedback. Please try again." });
  }

  // Never echo raw comment text back in public responses
  return json(201, {
    submitted: true,
    order_number: order.order_number,
    message: "Thank you! Your private feedback has been sent to the Mahaveer Cake & Cafe Hub team.",
  });
});
