import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  formatOrderForIgDm,
  getStoredCartOrder,
  isValidCartRef,
  recordWebhookLog,
  saveStoredCartOrder,
} from "@/lib/cart-orders";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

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
    referral?: { ref?: string; source?: string; type?: string };
  };
}

interface IgWebhookPayload {
  object?: string;
  entry?: {
    id?: string;
    time?: number;
    messaging?: IgMessagingEvent[];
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

function extractCartRefFromEvent(event: IgMessagingEvent): {
  ref: string | null;
  type: "referral" | "postback" | "message";
} {
  const directRef = event.referral?.ref?.trim();
  if (directRef && isValidCartRef(directRef)) {
    return { ref: directRef, type: "referral" };
  }

  const postbackRef = event.postback?.referral?.ref?.trim();
  if (postbackRef && isValidCartRef(postbackRef)) {
    return { ref: postbackRef, type: "postback" };
  }

  const messageRef = event.message?.referral?.ref?.trim();
  if (messageRef && isValidCartRef(messageRef)) {
    return { ref: messageRef, type: "message" };
  }

  // Fallback: if customer manually sends the ref token "cart_xxxxxxxx" in chat
  const msgText = event.message?.text || "";
  const textMatch = msgText.match(/\b(cart_[a-z0-9]{6,16})\b/i);
  if (textMatch?.[1]) {
    return { ref: textMatch[1].toLowerCase(), type: "message" };
  }

  return { ref: null, type: "message" };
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
 * Handles messaging_referrals, messaging_postbacks, and messages with ?ref=cart_xxx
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

  const ownIgId = process.env.IG_USER_ID?.trim();

  for (const entry of payload.entry ?? []) {
    const entryAccountId = entry.id;
    for (const event of entry.messaging ?? []) {
      if (event.message?.is_echo) continue;

      const senderId = event.sender?.id?.trim();
      if (!senderId || (ownIgId && senderId === ownIgId)) continue;

      const { ref, type } = extractCartRefFromEvent(event);
      if (!ref) continue;

      const dedupKey = `${senderId}:${ref}`;
      const lastSent = recentDispatches.get(dedupKey) || 0;
      if (Date.now() - lastSent < 90_000) continue;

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
        continue; // Already auto-replied this cart to this customer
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
    }
  }

  // Always return 200 quickly so Meta does not retry indefinitely
  return NextResponse.json({ ok: true });
}
