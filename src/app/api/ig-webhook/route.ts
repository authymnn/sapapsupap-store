import crypto from "node:crypto";
import { after, NextResponse } from "next/server";
import {
  formatOrderForIgDm,
  getStoredCartOrder,
  isValidCartRef,
  recordWebhookLog,
  saveStoredCartOrder,
} from "@/lib/cart-orders";
import {
  handleAdminEchoDmWebhookEvent,
  handleIgCommentWebhookEvent,
  handleIgDmWebhookEvent,
  maybeRunOpportunistic1hReminders,
  type IgCommentWebhookValue,
  type IgDmAttachment,
} from "@/lib/ig-automation";
import { buildShopOrderIgDmBubbles } from "@/lib/ig-customer-dm";
import { getWebOrder, linkCustomerIgScopedId } from "@/lib/web-orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DEFAULT_VERIFY_TOKEN = "sapapsupap_ig_verify_2026";
const recentDispatches = new Map<string, number>();

interface IgMessagingEvent {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  referral?: { ref?: string; source?: string; type?: string };
  postback?: {
    title?: string;
    payload?: string;
    referral?: { ref?: string; source?: string; type?: string };
  };
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    attachments?: IgDmAttachment[];
    referral?: { ref?: string; source?: string; type?: string };
  };
}

interface IgChangeEvent {
  field?: string;
  value?: IgCommentWebhookValue;
}

interface IgWebhookPayload {
  object?: string;
  entry?: {
    id?: string;
    time?: number;
    messaging?: IgMessagingEvent[];
    changes?: IgChangeEvent[];
  }[];
}

function getVerifyToken(): string {
  return process.env.IG_WEBHOOK_VERIFY_TOKEN?.trim() || DEFAULT_VERIFY_TOKEN;
}

function verifyMetaSignature(rawBody: string, sigHeader: string | null): boolean {
  const appSecret = process.env.IG_APP_SECRET?.trim();
  if (!appSecret) return true; // Signature check enabled automatically when IG_APP_SECRET is set
  if (!sigHeader || !sigHeader.startsWith("sha256=")) return false;

  const expected = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody, "utf8")
    .digest("hex");
  const received = sigHeader.slice("sha256=".length);
  if (expected.length !== received.length) return false;

  try {
    return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(received, "hex"));
  } catch {
    return false;
  }
}

async function sendInstagramDm(
  recipientIgsid: string,
  text: string,
  igAccountIdFromWebhook?: string
): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) {
    return { ok: false, error: "Missing IG_ACCESS_TOKEN" };
  }

  const isUnifiedFacebookToken = token.startsWith("EAA");
  const baseHost = isUnifiedFacebookToken
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  const igUserId =
    process.env.IG_USER_ID?.trim() ||
    igAccountIdFromWebhook?.trim() ||
    "me";

  const endpoint = `${baseHost}/${encodeURIComponent(igUserId)}/messages`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      recipient: { id: recipientIgsid },
      message: { text },
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return { ok: false, error: `Meta Send API ${res.status}: ${errText.slice(0, 220)}` };
  }

  return { ok: true };
}

function isValidWebOrderRef(ref: string): boolean {
  return /^order_SP\d{6}-[A-F0-9]{4,8}$/i.test(ref);
}

function extractRefFromEvent(event: IgMessagingEvent): {
  ref: string | null;
  kind: "cart" | "web_order" | null;
  type: "referral" | "postback" | "message";
} {
  const candidates: Array<{ val?: string; type: "referral" | "postback" | "message" }> = [
    { val: event.referral?.ref?.trim(), type: "referral" },
    { val: event.postback?.referral?.ref?.trim(), type: "postback" },
    { val: event.message?.referral?.ref?.trim(), type: "message" },
  ];

  for (const c of candidates) {
    if (!c.val) continue;
    if (isValidCartRef(c.val)) return { ref: c.val, kind: "cart", type: c.type };
    if (isValidWebOrderRef(c.val)) return { ref: c.val, kind: "web_order", type: c.type };
  }

  // Fallback: customer manually sends cart_xxxxxxxx or order_SP... / #SP...
  const msgText = event.message?.text || "";
  const cartMatch = msgText.match(/\b(cart_[a-z0-9]{6,16})\b/i);
  if (cartMatch?.[1]) {
    return { ref: cartMatch[1].toLowerCase(), kind: "cart", type: "message" };
  }
  const orderMatch = msgText.match(/(?:order_|#)?(SP\d{6}-[A-F0-9]{4,8})\b/i);
  if (orderMatch?.[1]) {
    return {
      ref: `order_${orderMatch[1].toUpperCase()}`,
      kind: "web_order",
      type: "message",
    };
  }

  return { ref: null, kind: null, type: "message" };
}

async function processWebhookPayload(payload: IgWebhookPayload): Promise<void> {
  const ownIgId = process.env.IG_USER_ID?.trim();

  for (const entry of payload.entry ?? []) {
    const entryAccountId = entry.id;

    // 1. Handle real-time Instagram Post Comments ("F", "CF", "เอฟ", "รับ", "จอง")
    for (const change of entry.changes ?? []) {
      if (change.field === "comments" && change.value) {
        await handleIgCommentWebhookEvent(change.value, entryAccountId).catch((err) => {
          console.error("[IG Webhook] Comment F handler error:", err);
        });
      }
    }

    // 2. Handle real-time Instagram DMs (admin echo confirms, web cart refs, web order refs, AND Slip + Address auto-summary)
    for (const event of entry.messaging ?? []) {
      if (event.message?.is_echo) {
        await handleAdminEchoDmWebhookEvent(event, entryAccountId).catch((err) => {
          console.error("[IG Webhook] Admin echo confirm handler error:", err);
        });
        continue;
      }

      const senderId = event.sender?.id?.trim();
      if (!senderId || (ownIgId && senderId === ownIgId)) continue;

      const { ref, kind, type } = extractRefFromEvent(event);

      // 2a. Cart / Web Order referral links (?ref=cart_xxx or ?ref=order_SP...)
      if (ref && kind) {
        const dedupKey = `${senderId}:${ref}`;
        const lastSent = recentDispatches.get(dedupKey) || 0;
        if (Date.now() - lastSent < 90_000) continue;

        if (kind === "web_order") {
          const orderId = ref.replace(/^order_/i, "").toUpperCase();
          const webOrder = await getWebOrder(orderId);
          if (!webOrder) continue;

          recentDispatches.set(dedupKey, Date.now());
          await linkCustomerIgScopedId(
            webOrder.customer.phone,
            senderId,
            webOrder.customer.igHandle
          );

          const dmMode = webOrder.status === "confirmed" ? "confirmed" : "pending_review";
          const bubbles = buildShopOrderIgDmBubbles(webOrder, dmMode);
          for (const msgText of bubbles) {
            await sendInstagramDm(senderId, msgText, entryAccountId);
          }
          recordWebhookLog({
            at: new Date().toISOString(),
            type,
            ref,
            senderId,
            ok: true,
            detail: `ส่งสรุปยอดออเดอร์เว็บ #${orderId} เข้าแชท IG ลูกค้าสำเร็จ`,
          });
          continue;
        }

        const order = await getStoredCartOrder(ref);
        if (!order) {
          recordWebhookLog({
            at: new Date().toISOString(),
            type,
            ref,
            senderId,
            ok: false,
            detail: `ไม่พบข้อมูลตะกร้ารหัส ${ref}`,
          });
          continue;
        }

        if (order.dispatchedSenders?.includes(senderId)) {
          continue;
        }

        recentDispatches.set(dedupKey, Date.now());
        const messages = formatOrderForIgDm(order);

        let allSent = true;
        let lastError: string | undefined;

        for (const msgText of messages) {
          const res = await sendInstagramDm(senderId, msgText, entryAccountId);
          if (!res.ok) {
            allSent = false;
            lastError = res.error;
            break;
          }
        }

        if (allSent) {
          order.dispatchedSenders = [...(order.dispatchedSenders ?? []), senderId];
          await saveStoredCartOrder(order);
          recordWebhookLog({
            at: new Date().toISOString(),
            type,
            ref,
            senderId,
            ok: true,
            detail: `ส่งสรุปรายการ ${order.items.length} ชิ้นเข้าแชท IG สำเร็จ`,
          });
        } else {
          recentDispatches.delete(dedupKey);
          recordWebhookLog({
            at: new Date().toISOString(),
            type: "error",
            ref,
            senderId,
            ok: false,
            detail: lastError || "ส่งข้อความไม่สำเร็จ",
          });
        }
        continue;
      }

      // 2b. Regular customer IG DM (Slip photo + Shipping Address + Item Codes auto-summary bot)
      if (event.message) {
        await handleIgDmWebhookEvent(event, entryAccountId).catch((err) => {
          console.error("[IG Webhook] DM auto-summary handler error:", err);
        });
      }
    }
  }

  // Opportunistic 1-hour idle Queue 1 reminder check (throttled to <= once every 10 minutes)
  await maybeRunOpportunistic1hReminders();
}

/**
 * Meta Webhook Verification Challenge (GET)
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === getVerifyToken() && challenge) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return NextResponse.json(
    {
      ok: false,
      message: "Instagram Webhook Endpoint Active (Verification parameters missing or invalid)",
    },
    { status: 403 }
  );
}

/**
 * Meta Webhook Event Receiver (POST)
 * Responds 200 OK immediately while processing comments ("F" queue) and DMs (Slip + Address auto-summary)
 * reliably in the background via Next.js `after()`.
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const sigHeader = req.headers.get("x-hub-signature-256");

  if (!verifyMetaSignature(rawBody, sigHeader)) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 403 });
  }

  let payload: IgWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as IgWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (payload.object !== "instagram" && payload.object !== "page") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  after(async () => {
    await processWebhookPayload(payload);
  });

  // Always return 200 immediately so Meta never times out or retries duplicates
  return NextResponse.json({ ok: true, queued: true });
}
