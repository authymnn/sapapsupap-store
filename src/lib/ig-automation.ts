import { recordWebhookLog } from "./cart-orders";
import { sendIgDmTextToIgsid } from "./ig-customer-dm";
import { parseThaiShippingFromDmText } from "./ig-dm-importer";
import { buildSignedIgQrCardUrl } from "./ig-qr-card";
import { extractSlipInfoWithAiVision } from "./slip-ai";
import { detectThaiBankSlipMiniQr } from "./slip-verifier";
import {
  sendTelegramIgCommentQueueAlert,
  sendTelegramIgDmAutoOrderAlert,
} from "./telegram";
import {
  enqueueIgCommentF,
  getCachedCatalogFromDb,
  getIgBotSettings,
  getIgDmSession,
  listIgCommentQueues,
  markIgCommentQueuesPaid,
  nextDailyIgOrderSeq,
  normalizeThaiPhone,
  updateIgCommentQueue,
  upsertCustomerProfile,
  upsertIgDmSession,
  upsertIgPulledOrders,
  type IgBotSettings,
  type IgCommentQueueRecord,
} from "./web-orders";

export interface IgCommentWebhookValue {
  id?: string;
  text?: string;
  parent_id?: string;
  media?: { id?: string; media_product_type?: string };
  from?: { id?: string; username?: string };
}

export interface IgDmAttachment {
  type?: string;
  payload?: {
    url?: string;
    title?: string;
    ig_post_media_id?: string;
    reel_video_id?: string;
  };
}

export interface IgDmWebhookEvent {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    attachments?: IgDmAttachment[];
  };
}

interface ResolvedIgProduct {
  igPostId: string;
  code: string;
  title: string;
  price: number | null;
  status: "available" | "reserved" | "sold";
  igPermalink: string;
  imageUrl?: string;
}

const QUESTION_OR_INQUIRY_RE =
  /[?？]|ไหม|มั้ย|ม้าย|เท่าไหร่|เท่าไร|กี่บาท|ราคา|ตำหนิ|รอบอก|อกเท่า|เอวเท่า|ยาวเท่า|ส่งฟรี|ขอดู|ขอรูป|สภาพ|ยังมี|ว่างอยู่|หลุด|สอบถาม|สอบถามเพิ่มเติม|ลดได้|ลดอีก/i;

const CLAIM_F_COMMENT_RE =
  /^(?:f+|cf+|เอฟ|เอฟครับ|เอฟค่ะ|เอฟคับ|เอฟค่า|รับ|รับครับ|รับค่ะ|รับคับ|รับค่า|รับตัวนี้|รับใบนี้|รับครับผม|จอง|จองครับ|จองค่ะ|จองคับ|จองค่า|เอาตัวนี้|เอาใบนี้)(?:[\s!.,🙏🤎🔥❤️🤍🖤👍✨]*(?:ครับ|ค่ะ|คับ|ค่า|ค้าบ|คร้าบ|จ้า|นะ|นะครับ|นะคะ|ตัวนี้|ใบนี้|ด้วย|เลย|1|q1|คิว\s*1)?)*[\s!.,🙏🤎🔥❤️🤍🖤👍✨]*$/i;

const CODE_EXTRACT_RE = /\b(L\d{1,4}\.\d{1,3}|HAT\s*#?\d+)\b/gi;
const ADDRESS_PARTIAL_RE =
  /(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|กทม|กรุงเทพ|หมู่|ซอย|ซ\.|ถนน|ถ\.|บ้านเลขที่|เลขที่|คอนโด|หอพัก|\d+\/\d+)/;

const recentSoldReplyPosts = new Map<string, number>();
const inFlightAutoSummaries = new Set<string>();

function getIgGraphCfg(overrideAccountId?: string) {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return null;
  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";
  const igUserId =
    process.env.IG_USER_ID?.trim() || overrideAccountId?.trim() || "17841464540746251";
  const ownerHandle = (process.env.IG_USERNAME || "sapapsupap.store")
    .replace(/^@/, "")
    .toLowerCase();
  return { token, baseHost, igUserId, ownerHandle };
}

/**
 * Strictly detects a genuine customer purchase claim comment (F, CF, เอฟ, รับ, จอง)
 * while rejecting questions ("F ได้ไหม", "เท่าไหร่", "อกเท่าไหร่", etc.) and long chatter.
 */
export function isClaimFComment(rawText: string): boolean {
  const text = String(rawText || "").trim();
  if (!text || text.length > 42) return false;
  if (QUESTION_OR_INQUIRY_RE.test(text)) return false;

  // Allow explicit "F L240.48" or "รับ L240.48" style
  const withoutCode = text.replace(CODE_EXTRACT_RE, "").trim();
  if (!withoutCode) return false;
  return CLAIM_F_COMMENT_RE.test(withoutCode);
}

export function extractCodesFromText(text: string): string[] {
  const set = new Set<string>();
  for (const m of String(text || "").matchAll(CODE_EXTRACT_RE)) {
    set.add(m[1].toUpperCase().replace(/\s+/g, " "));
  }
  return Array.from(set);
}

/**
 * Publicly replies directly to a customer's IG comment (`POST /{comment_id}/replies`).
 * Every bot reply starts with 🤖 so it is clearly distinguishable from human admin replies.
 */
export async function replyToIgComment(
  commentId: string,
  message: string
): Promise<{ ok: boolean; replyId?: string; error?: string }> {
  const cfg = getIgGraphCfg();
  if (!cfg) return { ok: false, error: "Missing IG_ACCESS_TOKEN" };

  try {
    const params = new URLSearchParams({
      message: message.slice(0, 2000),
      access_token: cfg.token,
    });
    const res = await fetch(`${cfg.baseHost}/${encodeURIComponent(commentId)}/replies`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      signal: AbortSignal.timeout(9000),
    });
    const json = (await res.json().catch(() => null)) as {
      id?: string;
      error?: { message?: string };
    } | null;

    if (!res.ok || !json?.id) {
      return {
        ok: false,
        error: json?.error?.message || `IG Comment Reply ${res.status}`,
      };
    }
    return { ok: true, replyId: json.id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ตอบคอมเมนต์ IG ไม่สำเร็จ",
    };
  }
}

/**
 * Sends a Meta Instagram Private Reply DM with our crisp Payment QR Card image (`attachment.type = "image"`)
 * triggered by a specific `comment_id` (works within 7 days even for brand-new customers!).
 * Automatically falls back to Generic Template card -> Text with QR URL if Meta ever rejects direct image.
 */
export async function sendIgPrivateReplyQrCardFromComment(params: {
  commentId: string;
  qrImageUrl: string;
  title: string;
  subtitle: string;
  fallbackText: string;
  overrideIgAccountId?: string;
}): Promise<{ ok: boolean; deliveryMode?: "image" | "template" | "text"; error?: string }> {
  const cfg = getIgGraphCfg(params.overrideIgAccountId);
  if (!cfg) return { ok: false, error: "Missing IG_ACCESS_TOKEN" };

  const endpoint = `${cfg.baseHost}/${encodeURIComponent(cfg.igUserId)}/messages`;

  const trySend = async (messagePayload: Record<string, unknown>) => {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.token}`,
        },
        body: JSON.stringify({
          recipient: { comment_id: params.commentId },
          message: messagePayload,
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        return { ok: false, error: `Meta Private Reply ${res.status}: ${errText.slice(0, 180)}` };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "ส่ง Private Reply ไม่สำเร็จ",
      };
    }
  };

  // 1. Primary: Direct Full-Size QR Card Image (1-tap save & scan in Thai banking apps!)
  const imgAttempt = await trySend({
    attachment: {
      type: "image",
      payload: {
        url: params.qrImageUrl,
      },
    },
  });
  if (imgAttempt.ok) return { ok: true, deliveryMode: "image" };

  // Don't retry with fallback if comment itself is invalid/expired/already replied
  if (imgAttempt.error?.includes("2534025") || imgAttempt.error?.includes("already")) {
    return imgAttempt;
  }

  // 2. Fallback 1: Generic Template Card with QR preview image + open button
  const tplAttempt = await trySend({
    attachment: {
      type: "template",
      payload: {
        template_type: "generic",
        elements: [
          {
            title: params.title.slice(0, 80),
            subtitle: params.subtitle.slice(0, 80),
            image_url: params.qrImageUrl,
            buttons: [
              {
                type: "web_url",
                url: params.qrImageUrl,
                title: "เปิดรูป QR เต็มจอ",
              },
            ],
          },
        ],
      },
    },
  });
  if (tplAttempt.ok) return { ok: true, deliveryMode: "template" };

  // 3. Fallback 2: Plain text containing direct QR link
  const txtAttempt = await trySend({
    text: params.fallbackText.slice(0, 950),
  });
  if (txtAttempt.ok) return { ok: true, deliveryMode: "text" };

  return { ok: false, error: txtAttempt.error || imgAttempt.error };
}

export async function sendIgImageToIgsid(
  recipientIgsid: string,
  imageUrl: string,
  overrideIgAccountId?: string
): Promise<{ ok: boolean; error?: string }> {
  const cfg = getIgGraphCfg(overrideIgAccountId);
  if (!cfg) return { ok: false, error: "Missing IG_ACCESS_TOKEN" };

  try {
    const res = await fetch(`${cfg.baseHost}/${encodeURIComponent(cfg.igUserId)}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.token}`,
      },
      body: JSON.stringify({
        recipient: { id: recipientIgsid },
        message: {
          attachment: {
            type: "image",
            payload: { url: imageUrl },
          },
        },
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { ok: false, error: `Meta Image DM ${res.status}: ${errText.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งรูป QR เข้าแชท IG ไม่สำเร็จ",
    };
  }
}

async function resolveProductByIgPostId(igPostId: string): Promise<ResolvedIgProduct | null> {
  if (!igPostId) return null;

  // 1. Check cached catalog in Supabase first (fast, ~0ms in memory)
  const cached = await getCachedCatalogFromDb().catch(() => null);
  if (cached?.products) {
    const matched = cached.products.find(
      (p) => p.igPostId === igPostId || p.id === `prod_${igPostId}`
    );
    if (matched) {
      return {
        igPostId,
        code: matched.code,
        title: matched.title,
        price: matched.price ?? null,
        status: matched.status,
        igPermalink: matched.igPermalink,
        imageUrl: matched.imageUrl,
      };
    }
  }

  // 2. Fallback: fetch fresh media caption directly from Instagram Graph API
  const cfg = getIgGraphCfg();
  if (!cfg) return null;
  try {
    const url = `${cfg.baseHost}/${encodeURIComponent(
      igPostId
    )}?fields=id,caption,permalink,media_url,thumbnail_url&access_token=${encodeURIComponent(
      cfg.token
    )}`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      id?: string;
      caption?: string;
      permalink?: string;
      media_url?: string;
      thumbnail_url?: string;
    };
    const caption = json.caption || "";
    const codes = extractCodesFromText(caption);
    if (codes.length === 0) return null; // Not a product post

    const firstLine = caption.split(/\r?\n/)[0]?.trim() || codes[0];
    const priceMatch = caption.match(/ราคา\s*[:：]?\s*([\d,]{2,5})\s*(?:฿|บาท|B\b)/i);
    const parsedPrice = priceMatch ? Number(priceMatch[1].replace(/,/g, "")) : null;
    const isSold = /(?:❌\s*sold\s*❌|\bsold\b|ขายแล้ว)/i.test(caption);

    return {
      igPostId,
      code: codes[0],
      title: firstLine.replace(new RegExp(`^${codes[0].replace(".", "\\.")}\\s*`, "i"), "").slice(0, 80) || codes[0],
      price: parsedPrice && Number.isFinite(parsedPrice) ? parsedPrice : null,
      status: isSold ? "sold" : "available",
      igPermalink: json.permalink || `https://www.instagram.com/sapapsupap.store/`,
      imageUrl: json.media_url || json.thumbnail_url || undefined,
    };
  } catch {
    return null;
  }
}

export function buildQueue1PrivateDmText(params: {
  productCode: string;
  productTitle: string;
  productPrice: number | null;
  settings: IgBotSettings;
  queueNumber?: number;
  qrImageUrl?: string;
}): string {
  const qNum = params.queueNumber ?? 1;
  const ship = params.settings.shippingFee ?? 40;
  const priceLine =
    params.productPrice && params.productPrice > 0
      ? `💰 ราคาสินค้า: ฿${params.productPrice.toLocaleString()} + ค่าส่งเหมา ฿${ship} = รวม ฿${(
          params.productPrice + ship
        ).toLocaleString()} ครับ`
      : `💰 ค่าส่งเหมา ฿${ship} (ระบุยอดตามราคาสินค้าได้เลยครับ)`;

  return [
    qNum === 1
      ? `สวัสดีครับ ได้รับสิทธิ์ คิว 1 รายการ [${params.productCode}] ${params.productTitle} แล้วครับ 🎉`
      : `สวัสดีครับ ถึงคิวของคุณแล้ว! (คิว ${qNum}) รายการ [${params.productCode}] ${params.productTitle} 🎉`,
    priceLine,
    params.qrImageUrl ? `📲 เปิดรูป QR โอนเงิน: ${params.qrImageUrl}` : "",
    ``,
    `📌 รบกวนส่งในแชทนี้เพื่อยืนยันออเดอร์:`,
    `1) รูปสลิปโอนเงิน`,
    `2) ชื่อ-นามสกุล + ที่อยู่จัดส่ง + รหัสไปรษณีย์ + เบอร์โทร`,
    ``,
    `เมื่อส่งสลิปพร้อมที่อยู่ครบ ระบบจะสรุปรายการและรันเลขออเดอร์ให้ทันทีครับ 🙏`,
    `SAPAPSUPAP.STORE`,
  ]
    .filter((line) => line !== undefined)
    .join("\n")
    .slice(0, 950);
}

/**
 * PART 2: Real-Time IG Comment `F` Queue Bot
 * - Queue 1: Public reply `🤖 คิว 1 รอแอดมินยืนยันครับ ...` + Private Reply DM with Bank Account & Address request + Pre-seed DM session + Telegram alert.
 * - Queue 2+: Public reply `🤖 คิว N รอแอดมินยืนยันครับ ⏳` + Telegram alert.
 */
export async function handleIgCommentWebhookEvent(
  value: IgCommentWebhookValue,
  entryAccountId?: string
): Promise<{ handled: boolean; action: string }> {
  const commentId = value.id?.trim() || "";
  const commentText = value.text?.trim() || "";
  const igPostId = value.media?.id?.trim() || "";
  const fromId = value.from?.id?.trim() || "";
  const fromUsername = value.from?.username?.trim().replace(/^@/, "") || "";

  if (!commentId || !commentText || !igPostId) {
    return { handled: false, action: "missing_fields" };
  }

  // Strict self-loop guard: never respond to threaded replies or @sapapsupap.store's own comments!
  if (value.parent_id) {
    return { handled: false, action: "ignored_reply_thread" };
  }
  const cfg = getIgGraphCfg(entryAccountId);
  if (
    cfg &&
    ((fromId && fromId === cfg.igUserId) ||
      (fromUsername && fromUsername.toLowerCase() === cfg.ownerHandle))
  ) {
    return { handled: false, action: "ignored_own_comment" };
  }

  const settings = await getIgBotSettings();
  if (!settings.enableCommentFBot) {
    return { handled: false, action: "disabled_in_settings" };
  }

  if (!isClaimFComment(commentText)) {
    return { handled: false, action: "not_f_comment" };
  }

  const product = await resolveProductByIgPostId(igPostId);
  if (!product) {
    return { handled: false, action: "not_product_post" };
  }

  // Check if product is already SOLD
  if (product.status === "sold") {
    const dedupKey = `${igPostId}:${fromId || fromUsername}`;
    const last = recentSoldReplyPosts.get(dedupKey) || 0;
    if (Date.now() - last > 300_000) {
      recentSoldReplyPosts.set(dedupKey, Date.now());
      await replyToIgComment(commentId, `🤖 รายการ [${product.code}] ขายแล้วครับ (SOLD) 🙏`);
    }
    recordWebhookLog({
      at: new Date().toISOString(),
      type: "comment",
      ref: product.code,
      senderId: fromUsername || fromId,
      ok: true,
      detail: `@${fromUsername || fromId} เม้นต์ "${commentText}" บน [${product.code}] แต่สินค้าขายแล้ว (แจ้ง SOLD แล้ว)`,
    });
    return { handled: true, action: "replied_sold" };
  }

  // Atomically assign queue number in Supabase (pg_advisory_xact_lock prevents race conditions!)
  const enq = await enqueueIgCommentF({
    commentId,
    igPostId,
    productCode: product.code,
    productTitle: product.title,
    productPrice: product.price,
    commenterIgsid: fromId,
    commenterUsername: fromUsername,
    commentText,
  });

  if (enq.duplicate || !enq.row) {
    return { handled: false, action: enq.duplicate ? `duplicate_${enq.reason}` : "enqueue_failed" };
  }

  const qRow = enq.row;
  const qNum = qRow.queueNumber;

  if (qNum === 1) {
    // 1. Publicly reply to customer's comment
    const pubMsg = `🤖 คิว 1 รอแอดมินยืนยันครับ 📩 ทักแชทส่งรูป QR โอนเงินและขอที่อยู่ให้แล้วครับ`;
    const pubRes = await replyToIgComment(commentId, pubMsg);

    // 2. Build dynamic signed Tung Ngern QR Card image URL & send directly as Private Reply Image!
    const qrImageUrl = buildSignedIgQrCardUrl({
      code: product.code,
      price: product.price,
      ship: settings.shippingFee,
      q: 1,
      title: product.title,
    });
    const totalAmt =
      product.price && product.price > 0 ? product.price + settings.shippingFee : null;
    const fallbackText = buildQueue1PrivateDmText({
      productCode: product.code,
      productTitle: product.title,
      productPrice: product.price,
      settings,
      queueNumber: 1,
      qrImageUrl,
    });
    const dmRes = await sendIgPrivateReplyQrCardFromComment({
      commentId,
      qrImageUrl,
      title: `คิว 1 [${product.code}]${totalAmt ? ` · ยอดรวม ฿${totalAmt.toLocaleString()}` : ""}`,
      subtitle: "สแกน QR โอนเงิน แล้วส่งสลิปพร้อมชื่อ-ที่อยู่-เบอร์โทรในแชทนี้ครับ",
      fallbackText,
      overrideIgAccountId: entryAccountId,
    });

    // 3. Pre-seed DM session with product code so when they send Slip + Address, we ALREADY know the exact code!
    if (fromId) {
      await upsertIgDmSession({
        senderIgsid: fromId,
        igHandle: fromUsername || undefined,
        itemCodes: [product.code],
        activePostIds: [igPostId],
      }).catch(() => {});
    }

    // 4. Persist reply/DM results
    await updateIgCommentQueue({
      commentId,
      publicReplyId: pubRes.replyId,
      privateDmSent: dmRes.ok,
      privateDmError: dmRes.ok ? "" : dmRes.error || "Private Reply failed",
    }).catch(() => {});

    // 5. Notify Telegram Admin group
    await sendTelegramIgCommentQueueAlert({
      queueNumber: 1,
      productCode: product.code,
      productTitle: product.title,
      productPrice: product.price,
      shippingFee: settings.shippingFee,
      commenterUsername: fromUsername || fromId,
      commentText,
      igPermalink: product.igPermalink,
      privateDmSent: dmRes.ok,
      privateDmError: dmRes.error,
    }).catch(() => {});

    recordWebhookLog({
      at: new Date().toISOString(),
      type: "comment",
      ref: product.code,
      senderId: fromUsername || fromId,
      ok: pubRes.ok,
      detail: `คิว 1 [${product.code}] @${fromUsername || fromId} — เม้นต์ตอบ: ${
        pubRes.ok ? "สำเร็จ" : pubRes.error
      } · ทัก DM: ${dmRes.ok ? "ส่งแล้ว" : dmRes.error}`,
    });

    return { handled: true, action: "queue_1_replied_and_dmed" };
  }

  // Queue 2, 3, ...: Public reply only + Telegram alert (wait until Queue 1 pays or drops!)
  const pubMsg = `🤖 คิว ${qNum} รอแอดมินยืนยันครับ ⏳`;
  const pubRes = await replyToIgComment(commentId, pubMsg);

  await updateIgCommentQueue({
    commentId,
    publicReplyId: pubRes.replyId,
  }).catch(() => {});

  await sendTelegramIgCommentQueueAlert({
    queueNumber: qNum,
    productCode: product.code,
    productTitle: product.title,
    productPrice: product.price,
    shippingFee: settings.shippingFee,
    commenterUsername: fromUsername || fromId,
    commentText,
    igPermalink: product.igPermalink,
    privateDmSent: false,
  }).catch(() => {});

  recordWebhookLog({
    at: new Date().toISOString(),
    type: "comment",
    ref: product.code,
    senderId: fromUsername || fromId,
    ok: pubRes.ok,
    detail: `คิว ${qNum} [${product.code}] @${fromUsername || fromId} — เม้นต์ตอบ: ${
      pubRes.ok ? "สำเร็จ" : pubRes.error
    }`,
  });

  return { handled: true, action: `queue_${qNum}_replied` };
}

/**
 * Admin helper: promotes a Queue 2+ commenter by sending them the Tung Ngern Payment QR Card Image
 * via Meta Private Reply (using their original comment_id) or direct DM fallback!
 */
export async function sendPaymentDmToQueuedCommenter(
  queueRow: IgCommentQueueRecord
): Promise<{ ok: boolean; method: "private_reply" | "direct_dm" | "none"; error?: string }> {
  const settings = await getIgBotSettings();
  const qrImageUrl = buildSignedIgQrCardUrl({
    code: queueRow.productCode || "ITEM",
    price: queueRow.productPrice,
    ship: settings.shippingFee,
    q: queueRow.queueNumber,
    title: queueRow.productTitle || queueRow.productCode || "",
  });
  const totalAmt =
    queueRow.productPrice && queueRow.productPrice > 0
      ? queueRow.productPrice + settings.shippingFee
      : null;

  const dmText = buildQueue1PrivateDmText({
    productCode: queueRow.productCode || "สินค้า",
    productTitle: queueRow.productTitle || queueRow.productCode || "",
    productPrice: queueRow.productPrice,
    settings,
    queueNumber: queueRow.queueNumber,
    qrImageUrl,
  });

  let dmRes: { ok: boolean; error?: string } = await sendIgPrivateReplyQrCardFromComment({
    commentId: queueRow.commentId,
    qrImageUrl,
    title: `คิว ${queueRow.queueNumber} [${queueRow.productCode || "IG"}]${
      totalAmt ? ` · ยอดรวม ฿${totalAmt.toLocaleString()}` : ""
    }`,
    subtitle: "สแกน QR โอนเงิน แล้วส่งสลิปพร้อมชื่อ-ที่อยู่-เบอร์โทรในแชทนี้ครับ",
    fallbackText: dmText,
  });
  let method: "private_reply" | "direct_dm" | "none" = dmRes.ok ? "private_reply" : "none";

  if (!dmRes.ok && queueRow.commenterIgsid) {
    const imgDirect = await sendIgImageToIgsid(queueRow.commenterIgsid, qrImageUrl);
    if (imgDirect.ok) {
      await sendIgDmTextToIgsid(
        queueRow.commenterIgsid,
        `สวัสดีครับ ถึงคิวของคุณแล้ว (คิว ${queueRow.queueNumber}) รายการ [${
          queueRow.productCode || "สินค้า"
        }] สแกน QR ด้านบนแล้วส่งรูปสลิป + ชื่อ-ที่อยู่-รหัสไปรษณีย์-เบอร์โทร กลับมาในแชทนี้ได้เลยครับ 🙏`
      ).catch(() => {});
      dmRes = { ok: true };
      method = "direct_dm";
    } else {
      const directRes = await sendIgDmTextToIgsid(queueRow.commenterIgsid, dmText);
      if (directRes.ok) {
        dmRes = { ok: true };
        method = "direct_dm";
      } else {
        dmRes = { ok: false, error: directRes.error || imgDirect.error || dmRes.error };
      }
    }
  }

  if (dmRes.ok && queueRow.commenterIgsid && queueRow.productCode) {
    await upsertIgDmSession({
      senderIgsid: queueRow.commenterIgsid,
      igHandle: queueRow.commenterUsername || undefined,
      itemCodes: [queueRow.productCode],
      activePostIds: queueRow.igPostId ? [queueRow.igPostId] : [],
    }).catch(() => {});
  }

  await updateIgCommentQueue({
    id: queueRow.id,
    privateDmSent: dmRes.ok,
    privateDmError: dmRes.ok ? "" : dmRes.error || "ส่งแชทไม่สำเร็จ",
  }).catch(() => {});

  return { ok: dmRes.ok, method, error: dmRes.error };
}

// ==================== PART 1: IG DM SLIP + ADDRESS AUTO-SUMMARY BOT ====================

async function resolveIgUsernameFromGraph(senderIgsid: string): Promise<string | undefined> {
  const cfg = getIgGraphCfg();
  if (!cfg || !senderIgsid) return undefined;
  try {
    const res = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        senderIgsid
      )}?fields=username,name&access_token=${encodeURIComponent(cfg.token)}`,
      { cache: "no-store", signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return undefined;
    const json = (await res.json()) as { username?: string };
    return json.username?.replace(/^@/, "") || undefined;
  } catch {
    return undefined;
  }
}

async function scanRecentDmThreadCodes(senderIgsid: string): Promise<string[]> {
  const cfg = getIgGraphCfg();
  if (!cfg || !senderIgsid) return [];
  try {
    const convRes = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        cfg.igUserId
      )}/conversations?platform=instagram&user_id=${encodeURIComponent(
        senderIgsid
      )}&fields=id&limit=1&access_token=${encodeURIComponent(cfg.token)}`,
      { cache: "no-store", signal: AbortSignal.timeout(6000) }
    );
    if (!convRes.ok) return [];
    const convJson = (await convRes.json()) as { data?: Array<{ id?: string }> };
    const convId = convJson.data?.[0]?.id;
    if (!convId) return [];

    const msgRes = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        convId
      )}/messages?fields=id,message,created_time,shares&limit=15&access_token=${encodeURIComponent(
        cfg.token
      )}`,
      { cache: "no-store", signal: AbortSignal.timeout(6000) }
    );
    if (!msgRes.ok) return [];
    const msgJson = (await msgRes.json()) as {
      data?: Array<{
        message?: string;
        created_time?: string;
        shares?: { data?: Array<{ name?: string; description?: string; link?: string }> };
      }>;
    };

    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    const found = new Set<string>();
    for (const m of msgJson.data ?? []) {
      const ts = m.created_time ? new Date(m.created_time).getTime() : 0;
      if (ts > 0 && ts < cutoff) continue;
      if (m.message && /จัดส่งให้แล้ว/.test(m.message)) break; // stop at previous shipment!
      const texts = [
        m.message || "",
        ...(m.shares?.data ?? []).flatMap((s) => [s.name || "", s.description || "", s.link || ""]),
      ];
      for (const t of texts) {
        for (const c of extractCodesFromText(t)) found.add(c);
      }
    }
    return Array.from(found);
  } catch {
    return [];
  }
}

async function downloadImageBuffer(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    if (arr.byteLength < 500 || arr.byteLength > 12 * 1024 * 1024) return null;
    return Buffer.from(arr);
  } catch {
    return null;
  }
}

/**
 * PART 1: Real-Time IG DM Slip + Address Auto-Summary Bot
 * Triggers ONLY when a customer has sent BOTH:
 *  (A) a genuine Thai bank transfer slip photo (verified via Bank of Thailand Mini-QR + CRC)
 *  (B) a valid Thai shipping address + phone number
 * Then automatically:
 *  1) Runs sequential daily order number (`1., 2., 3., ...`)
 *  2) Sends the shop-style Order Summary directly back into the customer's IG DM
 *  3) Saves the order into Supabase `ig_pulled_orders` (visible immediately in `/admin` -> รอจัดส่ง) + `customers`
 *  4) Marks any open `F` comment queues for this customer as `paid`
 *  5) Sends the actual slip photo + `<pre>` order summary to the Admin Telegram group!
 */
export async function handleIgDmWebhookEvent(
  event: IgDmWebhookEvent,
  entryAccountId?: string
): Promise<{ handled: boolean; action: string }> {
  if (event.message?.is_echo) return { handled: false, action: "ignored_echo" };
  const senderId = event.sender?.id?.trim() || "";
  if (!senderId) return { handled: false, action: "no_sender" };

  const cfg = getIgGraphCfg(entryAccountId);
  if (cfg && senderId === cfg.igUserId) {
    return { handled: false, action: "ignored_self" };
  }

  const settings = await getIgBotSettings();
  if (!settings.enableDmAutoSummary) {
    return { handled: false, action: "disabled_in_settings" };
  }

  const text = event.message?.text?.trim() || "";
  const attachments = event.message?.attachments ?? [];
  if (!text && attachments.length === 0) {
    return { handled: false, action: "empty_message" };
  }

  const existingSession = await getIgDmSession(senderId);
  let igHandle = existingSession?.igHandle;
  if (!igHandle) {
    igHandle = await resolveIgUsernameFromGraph(senderId);
  }

  const discoveredCodes = new Set<string>(extractCodesFromText(text));
  const discoveredPostIds = new Set<string>();

  // Check shared IG posts / reels inside attachments for product codes
  for (const att of attachments) {
    if (att.payload?.title) {
      for (const c of extractCodesFromText(att.payload.title)) discoveredCodes.add(c);
    }
    if (att.payload?.url) {
      for (const c of extractCodesFromText(att.payload.url)) discoveredCodes.add(c);
    }
    const mediaId = att.payload?.ig_post_media_id || att.payload?.reel_video_id;
    if (mediaId) {
      discoveredPostIds.add(mediaId);
      const prod = await resolveProductByIgPostId(mediaId);
      if (prod?.code) discoveredCodes.add(prod.code);
    }
  }

  // Parse shipping address (supports single-message AND split 2-bubble address -> phone!)
  let parsedShipping = text ? parseThaiShippingFromDmText(text) : null;
  let partialAddressOnly: string | undefined;

  if (!parsedShipping && text) {
    const cleanDigitsPhone = normalizeThaiPhone(text.replace(/[^\d+]/g, ""));
    const isPhoneOnlyBubble = Boolean(cleanDigitsPhone) && text.length <= 45;

    if (
      isPhoneOnlyBubble &&
      existingSession?.shippingAddress &&
      !existingSession.shippingPhone
    ) {
      parsedShipping = parseThaiShippingFromDmText(
        `${existingSession.shippingAddress}\n${text}`
      );
    } else if (
      ADDRESS_PARTIAL_RE.test(text) &&
      text.length >= 16 &&
      text.length <= 600 &&
      !/(?:\+?66|0)[\s.\-]?[689]\d[\s.\-]?\d{3}[\s.\-]?\d{4}/.test(text)
    ) {
      // Customer sent address first and hasn't sent phone yet — hold draft address briefly!
      partialAddressOnly = text;
    }
  }

  // Inspect image attachments strictly for genuine Thai Bank e-Slips (BOT Mini-QR + CRC)
  let slipBufFromThisMsg: Buffer | null = null;
  let slipMeta: {
    url: string;
    transRef: string;
    bankName: string;
    amount: number | null;
    dateRaw?: string;
    recipientName?: string;
  } | null = null;

  for (const att of attachments) {
    if (att.type !== "image" || !att.payload?.url) continue;
    const buf = await downloadImageBuffer(att.payload.url);
    if (!buf) continue;
    const qrRes = await detectThaiBankSlipMiniQr(buf);
    if (!qrRes.isSlip || !qrRes.parsed?.transRef) {
      // Garment screenshot or normal photo -> safely ignored!
      continue;
    }

    slipBufFromThisMsg = buf;
    // Best-effort AI vision read for Baht amount, date/time, recipient (never blocks summary if unavailable!)
    const aiInfo = await extractSlipInfoWithAiVision(buf, 0).catch(() => null);
    slipMeta = {
      url: att.payload.url,
      transRef: qrRes.parsed.transRef,
      bankName:
        qrRes.parsed.sendingBankName ||
        aiInfo?.senderBank ||
        `ธนาคารรหัส ${qrRes.parsed.sendingBankCode || "-"}`,
      amount: aiInfo?.amountBaht ? Math.round(aiInfo.amountBaht) : null,
      dateRaw: aiInfo?.transferDateRaw || undefined,
      recipientName: aiInfo?.recipientName || undefined,
    };
    break;
  }

  // Only hit DB if we actually learned something relevant (code, address, or genuine slip)
  if (
    discoveredCodes.size === 0 &&
    discoveredPostIds.size === 0 &&
    !parsedShipping &&
    !partialAddressOnly &&
    !slipMeta
  ) {
    return { handled: false, action: "ignored_normal_chat" };
  }

  const nowIso = new Date().toISOString();
  const updatedSession = await upsertIgDmSession({
    senderIgsid: senderId,
    igHandle,
    itemCodes: Array.from(discoveredCodes),
    activePostIds: Array.from(discoveredPostIds),
    ...(parsedShipping
      ? {
          shippingName: parsedShipping.name,
          shippingPhone: parsedShipping.phone,
          shippingAddress: parsedShipping.address,
          shippingPostalCode: parsedShipping.postalCode || "",
          addressReceivedAt: nowIso,
        }
      : partialAddressOnly
      ? {
          shippingAddress: partialAddressOnly,
        }
      : {}),
    ...(slipMeta
      ? {
          slipUrl: slipMeta.url,
          slipTransRef: slipMeta.transRef,
          slipBankName: slipMeta.bankName,
          slipAmount: slipMeta.amount,
          slipDateRaw: slipMeta.dateRaw || "",
          slipReceivedAt: nowIso,
        }
      : {}),
  });

  if (!updatedSession) {
    return { handled: false, action: "session_save_failed" };
  }

  // Check if BOTH fresh Slip AND fresh Shipping Address are present (within 18 hours)
  // AND both arrived AFTER any previously summarized order (ensures repeat same-day orders also require slip + address!)
  const FRESH_WINDOW_MS = 18 * 60 * 60 * 1000;
  const nowMs = Date.now();
  const slipMs = updatedSession.slipReceivedAt ? Date.parse(updatedSession.slipReceivedAt) : 0;
  const addrMs = updatedSession.addressReceivedAt
    ? Date.parse(updatedSession.addressReceivedAt)
    : 0;
  const lastSumMs = updatedSession.lastSummarizedAt
    ? Date.parse(updatedSession.lastSummarizedAt)
    : 0;

  const hasFreshSlip =
    Boolean(updatedSession.slipTransRef) &&
    slipMs > 0 &&
    nowMs - slipMs <= FRESH_WINDOW_MS &&
    (!lastSumMs || slipMs > lastSumMs) &&
    updatedSession.slipTransRef !== updatedSession.lastSummarizedSlipRef;

  const hasFreshAddress =
    Boolean(
      updatedSession.shippingName &&
        updatedSession.shippingPhone &&
        updatedSession.shippingAddress
    ) &&
    addrMs > 0 &&
    nowMs - addrMs <= FRESH_WINDOW_MS &&
    (!lastSumMs || addrMs > lastSumMs);

  if (!hasFreshSlip || !hasFreshAddress) {
    return {
      handled: true,
      action: slipMeta
        ? "captured_slip_waiting_address"
        : parsedShipping
        ? "captured_address_waiting_slip"
        : "captured_item_codes",
    };
  }

  const inflightKey = `${senderId}:${updatedSession.slipTransRef}`;
  if (inFlightAutoSummaries.has(inflightKey)) {
    return { handled: false, action: "already_summarizing_inflight" };
  }
  inFlightAutoSummaries.add(inflightKey);

  try {
  // ===== BOTH SLIP + ADDRESS ARE COMPLETE -> TRIGGER AUTOMATIC ORDER SUMMARY! =====
  const codeSet = new Set<string>(updatedSession.itemCodes);

  // Enrich item codes from customer's active F-comment queues if any
  const activeQueues = await listIgCommentQueues({
    commenterIgsid: senderId,
    commenterUsername: igHandle,
    onlyActive: true,
    limit: 20,
  }).catch(() => []);
  for (const q of activeQueues) {
    if (q.productCode) codeSet.add(q.productCode.toUpperCase());
  }

  // If still no code, quickly scan last 15 messages of this IG thread for shared posts or codes
  if (codeSet.size === 0) {
    const threadCodes = await scanRecentDmThreadCodes(senderId);
    for (const c of threadCodes) codeSet.add(c);
  }

  const finalCodes = Array.from(codeSet);
  const { bkkDate, seq } = await nextDailyIgOrderSeq();

  const shipName = updatedSession.shippingName!;
  const shipPhone = updatedSession.shippingPhone!;
  const shipAddress = updatedSession.shippingAddress!;
  const shipPostal = updatedSession.shippingPostalCode || "";

  const addrLine =
    shipPostal && !shipAddress.includes(shipPostal)
      ? `${shipAddress} ${shipPostal}.`
      : `${shipAddress}.`;

  const codesDisplay = finalCodes.length > 0 ? finalCodes.join(", ") : "(รอแอดมินระบุรหัส)";

  const packingBlock = [
    `${seq}.`,
    `ที่อยู่จัดส่ง:`,
    shipName,
    `${addrLine}  ${shipPhone}`,
    ``,
    codesDisplay,
  ].join("\n");

  const customerDmSummary = [
    `ออเดอร์ที่ ${seq}.`,
    `ที่อยู่จัดส่ง:`,
    shipName,
    `${addrLine}  ${shipPhone}`,
    ``,
    codesDisplay,
    ``,
    `รับยอดเบื้องต้นเรียบร้อย ขอบคุณที่อุดหนุนกันครับ`,
    `รอแอดมินตรวจสอบยอดและจัดส่งแล้วจะแจ้งไปนะครับ 📩`,
    `_________________________`,
    `SAPAPSUPAP.STORE`,
    `สภาพสุภาพ.สโตร์`,
  ].join("\n");

  // 1. Send automatic Order Summary straight into the customer's IG DM
  const dmSendRes = await sendIgDmTextToIgsid(senderId, customerDmSummary, entryAccountId);

  // 2. Look up garment thumbnails from Supabase catalog for /admin -> รอจัดส่ง
  const itemImages: Record<string, string> = {};
  if (finalCodes.length > 0) {
    const catalog = await getCachedCatalogFromDb().catch(() => null);
    if (catalog?.products) {
      for (const code of finalCodes) {
        const hit = catalog.products.find(
          (p) => p.code.toUpperCase() === code.toUpperCase()
        );
        if (hit?.imageUrl) itemImages[code] = hit.imageUrl;
      }
    }
  }

  // 3. Save directly into Supabase ig_pulled_orders (shows up immediately in /admin -> รอจัดส่ง!)
  const stableOrderId = `ig_auto_${bkkDate}_${seq}_${updatedSession.slipTransRef!.slice(-8)}`;
  await upsertIgPulledOrders([
    {
      id: stableOrderId,
      customerName: shipName,
      phone: shipPhone,
      address: shipAddress,
      postalCode: shipPostal || undefined,
      igHandle,
      igScopedId: senderId,
      itemCodes: finalCodes,
      itemImages,
      packingBlock,
      confirmedAt: nowIso,
    },
  ]).catch((err) => console.warn("[IG Auto] upsertIgPulledOrders warn:", err));

  // 4. Upsert customer profile into Supabase customers DB
  await upsertCustomerProfile({
    phone: shipPhone,
    name: shipName,
    address: shipAddress,
    postalCode: shipPostal || undefined,
    igHandle,
    igScopedId: senderId,
    source: "ig_dm",
    incrementOrderCount: true,
    incrementItemCount: Math.max(1, finalCodes.length),
  }).catch(() => {});

  // 5. Mark customer's F-comment queues as PAID
  await markIgCommentQueuesPaid({
    commenterIgsid: senderId,
    commenterUsername: igHandle,
  }).catch(() => {});

  // 6. Lock this slipRef as summarized & reset codes for customer's next order
  await upsertIgDmSession({
    senderIgsid: senderId,
    igHandle,
    itemCodes: [],
    activePostIds: [],
    resetCodes: true,
    lastOrderSeq: seq,
    lastSummarizedAt: nowIso,
    lastSummarizedSlipRef: updatedSession.slipTransRef,
  }).catch(() => {});

  // 7. Send actual Slip Photo + Copyable Order Summary into Admin Telegram Group!
  let slipBufForTelegram = slipBufFromThisMsg;
  if (!slipBufForTelegram && updatedSession.slipUrl) {
    slipBufForTelegram = await downloadImageBuffer(updatedSession.slipUrl);
  }

  await sendTelegramIgDmAutoOrderAlert({
    orderSeq: seq,
    igHandle,
    customerName: shipName,
    phone: shipPhone,
    itemCodes: finalCodes,
    packingBlock,
    slipBankName: updatedSession.slipBankName,
    slipTransRef: updatedSession.slipTransRef,
    slipAmount: updatedSession.slipAmount,
    slipDateRaw: updatedSession.slipDateRaw,
    slipRecipientName: slipMeta?.recipientName,
    dmSentOk: dmSendRes.ok,
    dmError: dmSendRes.error,
    slipImageBuffer: slipBufForTelegram,
  }).catch(() => {});

  recordWebhookLog({
    at: nowIso,
    type: "dm_order",
    ref: `#${seq} ${finalCodes.join(",") || "IG"}`,
    senderId: igHandle || senderId,
    ok: dmSendRes.ok,
    detail: `สรุปออเดอร์ที่ #${seq} (${shipName} · ${codesDisplay}) ส่งแชทลูกค้า: ${
      dmSendRes.ok ? "สำเร็จ" : dmSendRes.error
    } + แจ้ง Telegram แล้ว`,
  });

  return { handled: true, action: `auto_summarized_order_${seq}` };
  } finally {
    inFlightAutoSummaries.delete(inflightKey);
  }
}
