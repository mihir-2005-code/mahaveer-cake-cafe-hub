import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { maskPhone, normalizeIndianWhatsAppPhone } from "./crypto.ts";

export type NotificationEventType =
  | "order_placed"
  | "accepted"
  | "rejected"
  | "preparing"
  | "ready"
  | "out_for_delivery"
  | "completed"
  | "cancelled";

export interface NotificationInput {
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  totalAmount: number;
  fulfillmentType: string;
  eventType: NotificationEventType;
  note?: string | null;
  trackingUrl?: string | null;
  recoveryCode?: string | null;
}

export interface NotificationResult {
  channel: "whatsapp";
  status: "sent" | "skipped_unconfigured" | "failed" | "duplicate_skipped";
  provider: "meta_whatsapp";
  provider_message_id?: string;
}

const DEFAULT_TEMPLATES: Record<NotificationEventType, { env: string; fallback: string; label: string }> = {
  order_placed: {
    env: "WHATSAPP_TEMPLATE_ORDER_PLACED",
    fallback: "mahaveer_order_placed",
    label: "Order Placed (Pending Confirmation)",
  },
  accepted: {
    env: "WHATSAPP_TEMPLATE_ACCEPTED",
    fallback: "mahaveer_order_accepted",
    label: "Accepted",
  },
  rejected: {
    env: "WHATSAPP_TEMPLATE_REJECTED",
    fallback: "mahaveer_order_rejected",
    label: "Rejected",
  },
  preparing: {
    env: "WHATSAPP_TEMPLATE_PREPARING",
    fallback: "mahaveer_order_preparing",
    label: "Preparing",
  },
  ready: {
    env: "WHATSAPP_TEMPLATE_READY",
    fallback: "mahaveer_order_ready",
    label: "Ready",
  },
  out_for_delivery: {
    env: "WHATSAPP_TEMPLATE_OUT_FOR_DELIVERY",
    fallback: "mahaveer_order_out_for_delivery",
    label: "Out for Delivery",
  },
  completed: {
    env: "WHATSAPP_TEMPLATE_COMPLETED",
    fallback: "mahaveer_order_completed",
    label: "Completed",
  },
  cancelled: {
    env: "WHATSAPP_TEMPLATE_CANCELLED",
    fallback: "mahaveer_order_cancelled",
    label: "Cancelled",
  },
};

function sanitizeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "Unknown provider error");
  return raw.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]").slice(0, 480);
}

/**
 * Sends a WhatsApp Business Cloud API (Meta) template message with:
 *  - DB-enforced deduplication via unique(order_id, event_type, channel)
 *  - Honest `skipped_unconfigured` status when secrets are not yet set
 *  - Strict secret safety (never exposed to frontend, never logged)
 *  - Zero PII leakage in logs or DB (masked phone only in order_notifications)
 *  - Never throws — provider failure cannot lose or fail a customer's order
 */
export async function sendOrderNotification(
  supabaseAdmin: SupabaseClient,
  input: NotificationInput
): Promise<NotificationResult> {
  const channel = "whatsapp" as const;
  const provider = "meta_whatsapp" as const;
  const phoneMasked = maskPhone(input.customerPhone);
  const tplMeta = DEFAULT_TEMPLATES[input.eventType];
  const templateName = (Deno.env.get(tplMeta.env) || "").trim() || tplMeta.fallback;
  const templateLang = (Deno.env.get("WHATSAPP_TEMPLATE_LANG") || "en").trim();

  // Check secrets (server-side Edge Function secrets ONLY)
  const accessToken = (Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "").trim();
  const phoneNumberId = (Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "").trim();
  const graphVersion = (Deno.env.get("WHATSAPP_GRAPH_VERSION") || "v22.0").trim();
  const configured = Boolean(accessToken && phoneNumberId);

  // Step 1: Claim unique notification slot to prevent duplicates
  const { data: inserted, error: insertErr } = await supabaseAdmin
    .from("order_notifications")
    .insert({
      order_id: input.orderId,
      event_type: input.eventType,
      channel,
      recipient_phone_masked: phoneMasked,
      template_name: templateName,
      status: configured ? "pending" : "skipped_unconfigured",
      provider,
      error_message: configured
        ? null
        : "WhatsApp Cloud API secrets not configured (set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID).",
    })
    .select("id")
    .single();

  if (insertErr) {
    if (insertErr.code === "23505") {
      // Check if previous attempt succeeded; if failed, allow one retry via update
      const { data: existing } = await supabaseAdmin
        .from("order_notifications")
        .select("id, status, attempts")
        .eq("order_id", input.orderId)
        .eq("event_type", input.eventType)
        .eq("channel", channel)
        .maybeSingle();

      if (!existing || existing.status === "sent" || existing.status === "pending") {
        return { channel, status: "duplicate_skipped", provider };
      }
      if (!configured) {
        return { channel, status: "skipped_unconfigured", provider };
      }
      // Retry previously failed/skipped row once provider is configured
      if ((existing.attempts || 1) >= 3) {
        return { channel, status: "failed", provider };
      }
      await supabaseAdmin
        .from("order_notifications")
        .update({
          status: "pending",
          error_message: null,
          attempts: (existing.attempts || 1) + 1,
        })
        .eq("id", existing.id);

      return await dispatchMetaTemplate(supabaseAdmin, existing.id, {
        input,
        tplMeta,
        templateName,
        templateLang,
        accessToken,
        phoneNumberId,
        graphVersion,
      });
    }

    console.error("Failed to record order_notifications row", { code: insertErr.code, event: input.eventType });
    return { channel, status: "failed", provider };
  }

  if (!configured || !inserted) {
    return { channel, status: "skipped_unconfigured", provider };
  }

  return await dispatchMetaTemplate(supabaseAdmin, inserted.id, {
    input,
    tplMeta,
    templateName,
    templateLang,
    accessToken,
    phoneNumberId,
    graphVersion,
  });
}

async function dispatchMetaTemplate(
  supabaseAdmin: SupabaseClient,
  notificationId: string,
  ctx: {
    input: NotificationInput;
    tplMeta: { label: string };
    templateName: string;
    templateLang: string;
    accessToken: string;
    phoneNumberId: string;
    graphVersion: string;
  }
): Promise<NotificationResult> {
  const channel = "whatsapp" as const;
  const provider = "meta_whatsapp" as const;
  const to = normalizeIndianWhatsAppPhone(ctx.input.customerPhone);

  if (!to) {
    await supabaseAdmin
      .from("order_notifications")
      .update({
        status: "failed",
        error_message: "Customer phone number could not be normalized to E.164 format.",
      })
      .eq("id", notificationId);
    return { channel, status: "failed", provider };
  }

  const firstName = (ctx.input.customerName || "Guest").trim().split(/\s+/)[0] || "Guest";
  const amountText = `₹${Number(ctx.input.totalAmount).toLocaleString("en-IN")}`;
  const detailText =
    ctx.input.note?.trim() ||
    (ctx.input.trackingUrl ? `Track live: ${ctx.input.trackingUrl}` : "Thank you for ordering from Mahaveer Cake & Cafe Hub.");

  // Meta WhatsApp Cloud API approved template body parameters:
  //   {{1}} = Customer first name
  //   {{2}} = Order number (e.g., MC-20261230-0005)
  //   {{3}} = Status / event label
  //   {{4}} = Order total (e.g., ₹499)
  //   {{5}} = Detail / tracking URL / cafe note
  const bodyParameters = [
    { type: "text", text: firstName.slice(0, 60) },
    { type: "text", text: ctx.input.orderNumber },
    { type: "text", text: ctx.tplMeta.label },
    { type: "text", text: amountText },
    { type: "text", text: detailText.slice(0, 300) },
  ];

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: ctx.templateName,
      language: { code: ctx.templateLang },
      components: [{ type: "body", parameters: bodyParameters }],
    },
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(`https://graph.facebook.com/${ctx.graphVersion}/${ctx.phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ctx.accessToken}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const apiErr = data?.error?.message || `Meta WhatsApp API returned HTTP ${res.status}`;
      console.error("WhatsApp API error", { status: res.status, event: ctx.input.eventType });
      await supabaseAdmin
        .from("order_notifications")
        .update({
          status: "failed",
          error_message: sanitizeError(apiErr),
        })
        .eq("id", notificationId);
      return { channel, status: "failed", provider };
    }

    const msgId = typeof data?.messages?.[0]?.id === "string" ? data.messages[0].id : undefined;
    await supabaseAdmin
      .from("order_notifications")
      .update({
        status: "sent",
        provider_message_id: msgId || null,
        error_message: null,
        sent_at: new Date().toISOString(),
      })
      .eq("id", notificationId);

    return { channel, status: "sent", provider, provider_message_id: msgId };
  } catch (err) {
    console.error("WhatsApp API request failed", { event: ctx.input.eventType });
    await supabaseAdmin
      .from("order_notifications")
      .update({
        status: "failed",
        error_message: sanitizeError(err),
      })
      .eq("id", notificationId);
    return { channel, status: "failed", provider };
  } finally {
    clearTimeout(timeout);
  }
}
