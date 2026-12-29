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

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(hash));
}

function isValidUuid(v: unknown): v is string {
  return typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

interface IncomingItem {
  product_id?: unknown;
  variant_id?: unknown;
  extra_cheese?: unknown;
  quantity?: unknown;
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

  // 2. Validate idempotency key (optional UUID per checkout attempt)
  let clientRequestId: string | null = null;
  if (payload.client_request_id !== undefined && payload.client_request_id !== null && payload.client_request_id !== "") {
    if (!isValidUuid(payload.client_request_id)) {
      return json(400, { error: "Invalid client_request_id format" });
    }
    clientRequestId = payload.client_request_id;

    // If already processed, return duplicate notice safely (never expose another token)
    const { data: existingOrder } = await supabase
      .from("orders")
      .select("order_number, order_status, total_amount, created_at")
      .eq("client_request_id", clientRequestId)
      .maybeSingle();

    if (existingOrder) {
      return json(200, {
        duplicate: true,
        order_number: existingOrder.order_number,
        order_status: existingOrder.order_status,
        total_amount: Number(existingOrder.total_amount),
        message: "This order was already submitted.",
      });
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
  const variantIds = new Set<string>();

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
      variantIds.add(variantId);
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

  // 7. Server-side ₹999+ complimentary treat validation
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

  // 8. Generate cryptographically secure tracking token (store ONLY SHA-256 hash!)
  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const trackingToken = bytesToBase64Url(tokenBytes);
  const trackingTokenHash = await sha256Hex(trackingToken);

  const channelBytes = crypto.getRandomValues(new Uint8Array(16));
  const realtimeChannel = bytesToHex(channelBytes);

  const initialPaymentStatus = paymentMethod === "upi" ? "pending_verification" : "unpaid";

  // 9. Insert order (always status = 'pending')
  const { data: createdOrder, error: orderErr } = await supabase
    .from("orders")
    .insert({
      client_request_id: clientRequestId,
      customer_name: customerName,
      customer_phone: customerPhone,
      delivery_address: fulfillmentType === "delivery" ? deliveryAddress : null,
      fulfillment_type: fulfillmentType,
      special_instructions: specialInstructions || null,
      subtotal: computedSubtotal,
      total_amount: computedSubtotal,
      free_treat_selected: freeTreatSelected,
      payment_method: paymentMethod,
      payment_status: initialPaymentStatus,
      order_status: "pending",
      tracking_token_hash: trackingTokenHash,
      realtime_channel: realtimeChannel,
    })
    .select("id, order_number, subtotal, total_amount, payment_method, payment_status, order_status, free_treat_selected, created_at")
    .single();

  if (orderErr || !createdOrder) {
    if (orderErr?.code === "23505" && clientRequestId) {
      const { data: dup } = await supabase
        .from("orders")
        .select("order_number, order_status, total_amount")
        .eq("client_request_id", clientRequestId)
        .maybeSingle();
      if (dup) {
        return json(200, {
          duplicate: true,
          order_number: dup.order_number,
          order_status: dup.order_status,
          total_amount: Number(dup.total_amount),
          message: "This order was already submitted.",
        });
      }
    }
    return json(500, { error: "Could not place order. Please try again." });
  }

  // 10. Insert order items & initial status history
  const itemsToInsert = orderItemRows.map((row) => ({ ...row, order_id: createdOrder.id }));
  const { error: itemsErr } = await supabase.from("order_items").insert(itemsToInsert);
  if (itemsErr) {
    await supabase.from("orders").delete().eq("id", createdOrder.id);
    return json(500, { error: "Could not save order items. Please try again." });
  }

  await supabase.from("order_status_history").insert({
    order_id: createdOrder.id,
    status: "pending",
    note: "Order received — waiting for cafe confirmation.",
  });

  // 11. Return safe confirmation payload + ONE-TIME raw tracking token
  const responseBody: Record<string, unknown> = {
    duplicate: false,
    order_number: createdOrder.order_number,
    tracking_token: trackingToken,
    tracking_path: `track/?token=${encodeURIComponent(trackingToken)}`,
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
  };

  if (paymentMethod === "upi" && settings.upi_enabled && settings.upi_id) {
    responseBody.upi_details = {
      upi_id: settings.upi_id,
      payee_name: settings.upi_payee_name,
      amount: Number(createdOrder.total_amount),
    };
  }

  return json(201, responseBody);
});
