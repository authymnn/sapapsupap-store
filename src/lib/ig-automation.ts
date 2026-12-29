import crypto from "node:crypto";
import { recordWebhookLog } from "./cart-orders";
import {
  fetchIgProfileDisplayName,
  sendIgDmTextToIgsid,
} from "./ig-customer-dm";
import {
  ADDRESS_SIGNAL_RE,
  isAddressOnlyText,
  parseThaiShippingFromDmText,
  resolveProductCodesFromIgUrls,
  THAI_PHONE_IN_TEXT_RE,
} from "./ig-dm-importer";
import { buildSignedIgQrCardUrl } from "./ig-qr-card";
import { extractProductCodesFromImages } from "./product-code-ocr";
import { extractSlipInfoWithAiVision } from "./slip-ai";
import { detectThaiBankSlipMiniQr } from "./slip-verifier";
import { visualSearchUnsoldProducts } from "./visual-search";
import {
  sendTelegramIg1HourReminderAlert,
  sendTelegramIg24hFinalWarningAlert,
  sendTelegramIgAddressUpdatedAlert,
  sendTelegramIgBundleConfirmedAlert,
  sendTelegramIgCommentQueueAlert,
  sendTelegramIgDeletedAndPromotedAlert,
  sendTelegramIgDmAutoOrderAlert,
  sendTelegramIgQueueBlockedAlert,
} from "./telegram";
import {
  cancelAndPromoteIgQueue,
  enqueueIgCommentF,
  findCustomerByIgHandle,
  findRecentInTransitDispatch,
  getCachedCatalogFromDb,
  getIgBotSettings,
  getIgCommenterCcStrikes,
  getIgDmSession,
  getWebStockLocksLive,
  listIgCommentQueues,
  listIgPostAllQueues,
  listIgPulledOrders,
  listIgQueuesNeedingFinalWarning,
  listIgQueuesNeedingReminder,
  listIgQueuesOverdueAfterFinalWarning,
  listShippingDispatches,
  listWebOrders,
  markDispatchDeliveryStatus,
  markIgCommentQueuesPaid,
  markIgQueuesFinalWarned,
  markIgQueuesReminded,
  nextDailyIgOrderSeq,
  normalizeThaiPhone,
  patchIgPulledOrder,
  saveCustomerIgDisplayName,
  updateIgCommentQueue,
  upsertCustomerProfile,
  upsertIgDmSession,
  upsertIgPulledOrders,
  upsertShippingDispatch,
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
  /[?？❓❔]|ไหม|มั้ย|ม้าย|เท่าไหร่|เท่าไร|กี่บาท|ราคา|ตำหนิ|รอบอก|อกเท่า|เอวเท่า|ยาวเท่า|ส่งฟรี|ขอดู|ขอรูป|สภาพ|ยังมี|ว่างอยู่|หลุด|สอบถาม|สอบถามเพิ่มเติม|ลดได้|ลดอีก|ตัวไหน|สีอะไร|ไซส์อะไร|ส่งวันไหน/i;

const PURE_TAG_ONLY_RE = /^(?:@[a-zA-Z0-9._]+[\s,]*)+$/i;

const CLAIM_F_COMMENT_RE =
  /^(?:f+1?|cf+1?|เอฟ1?|ขอรับ|รับ|รับตัวนี้|รับใบนี้|รับเลย|รับ1|จอง|จองตัวนี้|จองใบนี้|จอง1|เอา|เอาตัวนี้|เอาใบนี้|เอาเลย|เอา1|จัด|จัดเลย|ตัวนี้|ใบนี้)(?:[\s!.,\p{Extended_Pictographic}\p{Emoji_Modifier}\u200D\uFE0F]*(?:ครับ+|ค่ะ+|คับ+|ค่า+|ค้าบ+|คร้าบ+|ครับผม|คับผม|จ้า+|นะ+|นะครับ+|นะคะ+|นะคับ+|ตัวนี้|ใบนี้|ด้วย|เลย|1|q1|คิว\s*1)?)*[\s!.,\p{Extended_Pictographic}\p{Emoji_Modifier}\u200D\uFE0F]*$/iu;

const LIVE_CAPTION_SOLD_RE = /(?:❌\s*sold|sold\s*❌|\bsold\b|ขายแล้ว|ปิดการขาย)/i;
const SHOP_CLAIMED_REPLY_RE =
  /รับ\s*f|รับเอฟ|รับคับ|รับครับ|รับค่ะ|คิว\s*1|q\s*1|sold|ขายแล้ว|ติดจอง|ติดคิว|ทักแชทแล้ว/i;
const SHOP_LOWER_QUEUE_REPLY_RE = /(?:คิว|q)\s*[2-9]/i;

const CONFIRM_BUNDLE_REJECT_RE =
  /[?？]|ไหม|มั้ย|ม้าย|ดูเพิ่ม|ดูอีก|รอแป๊บ|รอแปป|ยังก่อน|ขอเลือก|ยังดูอยู่|เดี๋ยวดู|เพิ่มเติม/i;

const CONFIRM_BUNDLE_CMD_RE =
  /^(?:ยืนยัน|ยืนยันครับ|ยืนยันค่ะ|ยืนยันคับ|ยืนยันค่า|ยืนยันออเดอร์|ยืนยันเลย|ยืนยันแค่นี้|สรุปยอด|สรุปยอดเลย|สรุปยอดครับ|สรุปยอดค่ะ|สรุปเลย|สรุปได้เลย|แค่นี้|แค่นี้ครับ|แค่นี้ค่ะ|แค่นี้คับ|แค่นี้ค่า|พอแค่นี้|พอแล้ว|เอาแค่นี้|เอาเท่านี้|เท่านี้|เท่านี้ครับ|เท่านี้ค่ะ|จบแค่นี้|คิดเงิน|คิดเงินเลย|ขอ\s*qr|ขอคิวอาร์|ส่ง\s*qr|ส่งคิวอาร์|โอนเลย|confirm|ok\s*ยืนยัน)(?:[\s!.,🙏🤎🔥❤️🤍🖤👍✨]*(?:ครับ|ค่ะ|คับ|ค่า|ค้าบ|คร้าบ|จ้า|นะ|นะครับ|นะคะ|เลย|ด้วย|qr|คิวอาร์)?)*[\s!.,🙏🤎🔥❤️🤍🖤👍✨]*$/i;

const CODE_EXTRACT_RE = /\b(L\d{1,4}\.\d{1,3}|HAT\s*#?\d+)\b/gi;
const ADDRESS_PARTIAL_RE =
  /(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|กทม|กรุงเทพ|หมู่|ซอย|ซ\.|ถนน|ถ\.|บ้านเลขที่|เลขที่|คอนโด|หอพัก|\d+\/\d+)/;
const SAME_ADDRESS_RE =
  /ที่อยู่เดิม|ที่อยู่เก่า|ส่งที่เดิม|ส่งตามเดิม|ใช้ที่อยู่เดิม|เหมือนเดิม|อันเดิม|ส่งเดิม|ที่เดิมเลย|ส่งที่อยู่เดิม/i;
const NEW_ADDRESS_NOTE_RE =
  /ที่อยู่ใหม่|เปลี่ยนที่อยู่|แก้ที่อยู่|แก้ไขที่อยู่|ส่งที่อยู่นี้แทน|ใช้อันใหม่|เปลี่ยนเป็นอันนี้/i;
const PARCEL_RECEIVED_TEXT_RE =
  /ได้รับของแล้ว|ได้รับสินค้าแล้ว|ได้รับพัสดุแล้ว|ได้ของแล้ว|ได้เสื้อแล้ว|ได้กางเกงแล้ว|ได้กระเป๋าแล้ว|ได้หมวกแล้ว|ของถึงแล้ว|พัสดุถึงแล้ว|ถึงแล้วครับ|ถึงแล้วค่ะ|ถึงแล้วคับ|ถึงแล้วค่า|รับของแล้ว|รับสินค้าแล้ว|รับพัสดุแล้ว|สินค้าถึงแล้ว|ถูกใจมาก|สวยมากครับ|สวยมากค่ะ|ใส่สวยมาก|ใส่ได้พอดี/i;
const PARCEL_ISSUE_REJECT_RE =
  /ยังไม่ได้|ไม่ได้รับ|ยังไม่ถึง|หาย|ผิดตัว|ผิดสี|ผิดไซส์|ตำหนิ|ขาด|เปื้อน|เปลี่ยน|คืน|สอบถาม|กี่วัน|ถึงวันไหน|เช็คพัสดุ|เช็กพัสดุ|เลขพัสดุ|tracking|[?？]/i;

const REVIEW_FREE_SHIPPING_REPLY = `ขอบพระคุณมากเลยนะครับ 🤎
ฝากรีวิวแล้วแท็ก @sapapsupap.store รับสิทธิ์ ‘ส่งฟรี’ ในออเดอร์ครั้งถัดไปได้เลยนะครับ 🛋✨`;

const recentSoldReplyPosts = new Map<string, number>();
const inFlightAutoSummaries = new Set<string>();
const recentUserPrivateDmAt = new Map<string, number>();
let lastOpportunisticReminderRunMs = 0;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Human-Safe Mode random delay (3.5s - 7.5s) before posting public comment replies
 * so replies look natural and avoid Meta's zero-second robotic automation heuristic.
 */
async function humanSafeCommentDelay(): Promise<void> {
  const delay = 3500 + Math.floor(Math.random() * 4000);
  await sleepMs(delay);
}

/**
 * Natural varied Thai replies embedding the exact product code so no two comment replies
 * across posts are word-for-word identical (reduces Instagram duplicate-comment spam flags).
 */
function pickHumanSafeQueue1Reply(code: string): string {
  const c = code || "รายการนี้";
  const variants = [
    `คิว 1 รหัส ${c} รอแอดมินยืนยันครับ 📩 ทักแชทแจ้งรายละเอียดให้แล้วนะ`,
    `ได้สิทธิ์คิว 1 ตัว ${c} แล้วครับ 📩 ส่งรายละเอียดไว้ในแชทแล้วนะครับ`,
    `รับคิว 1 รายการ ${c} ครับ รอแอดมินยืนยัน — ทักแชทไปให้แล้วครับ 📩`,
    `คิว 1 ตัว ${c} นะครับ 📩 แจ้งรายละเอียดทางแชทไว้ให้เรียบร้อยแล้ว`,
    `จองคิว 1 รหัส ${c} แล้วครับ 📩 ส่งข้อมูลไว้ในแชทให้แล้วนะครับ`,
    `ได้รับสิทธิ์คิว 1 ตัว ${c} ครับ 📩 ทักแชทแจ้งวิธีสรุปยอดให้แล้วนะ`,
  ];
  return variants[Math.floor(Math.random() * variants.length)];
}

function pickHumanSafeQueueNReply(qNum: number, code: string): string {
  const c = code || "รายการนี้";
  const variants = [
    `คิว ${qNum} รหัส ${c} รอแอดมินยืนยันครับ ⏳`,
    `รับคิว ${qNum} ตัว ${c} ไว้ให้แล้วครับ รอคิว 1 สักครู่นะครับ ⏳`,
    `ได้คิว ${qNum} รายการ ${c} ครับ หากคิว 1 หลุดระบบจะแจ้งให้นะครับ ⏳`,
    `จองคิว ${qNum} ตัว ${c} ไว้ให้แล้วครับ รออัปเดตสักครู่นะครับ ⏳`,
  ];
  return variants[Math.floor(Math.random() * variants.length)];
}

const ADMIN_ECHO_BOILERPLATE_RE =
  /SAPAPSUPAP\.STORE|สภาพสุภาพ|สรุปยอดรายการทั้งหมด|ออเดอร์ที่|ได้รับสิทธิ์|จัดส่งให้แล้ว|ค่าส่งเหมา|🤖|https?:\/\//i;

const ADMIN_ECHO_CONFIRM_RE =
  /^(?:\/?(?:ยืนยัน|ยืนยันครับ|ยืนยันค่ะ|ยืนยันคับ|ยืนยันค่า|ยืนยันออเดอร์|ยืนยันยอด|สรุปยอด|สรุปยอดครับ|สรุปยอดค่ะ|สรุปยอดเลย|cf|confirm|ส่ง\s*qr|ส่งคิวอาร์))(?:[\s!.,🙏✅🤎]*(?:ครับ|ค่ะ|คับ|ค่า|เลย|นะครับ|นะคะ)?)*[\s!.,🙏✅🤎]*$/i;

/**
 * Strictly detects when the human admin (@sapapsupap.store) types a concise confirm command
 * inside a customer's IG DM ("ยืนยันครับ", "สรุปยอด", "/cf", "ส่ง qr") while NEVER
 * looping on our own bot messages or normal chat sentences.
 */
export function isAdminEchoConfirmTrigger(rawText: string): boolean {
  const text = String(rawText || "").trim();
  if (!text || text.length > 42) return false;
  if (ADMIN_ECHO_BOILERPLATE_RE.test(text)) return false;
  if (/[?？]|ไหม|มั้ย|ม้าย|รอลงหมด|ดูเพิ่ม/.test(text)) return false;
  return ADMIN_ECHO_CONFIRM_RE.test(text);
}

/**
 * Resolves a customer's Instagram Handle (`username`) + REAL Instagram Profile Display Name (`name`)
 * (prioritizing Meta Graph API `GET /{igsid}?fields=username,name` and cached `customers.igDisplayName`
 * — NOT the shipping full name — so UI & Telegram show `@ig_handle (ชื่อโปรไฟล์ IG)`).
 */
export async function resolveCustomerDisplayProfile(
  igsid?: string,
  knownUsername?: string
): Promise<{ username?: string; name?: string }> {
  let username = knownUsername?.trim().replace(/^@/, "") || undefined;
  let igDisplayName: string | undefined;

  // 1. Live Instagram Graph API profile (`name` = real IG Profile Display Name shown in IG DM!)
  if (igsid) {
    const live = await fetchIgProfileDisplayName(igsid).catch(() => ({
      username: undefined,
      displayName: undefined,
    }));
    if (!username && live.username) username = live.username;
    if (live.displayName) {
      igDisplayName = live.displayName;
      void saveCustomerIgDisplayName({
        igScopedId: igsid,
        igHandle: username,
        igDisplayName,
      });
    }
  }

  // 2. Fallback to cached `customers.igDisplayName` in Supabase (still IG Profile Name, NOT shipping name!)
  if (!igDisplayName && (username || igsid)) {
    const existing = await findCustomerByIgHandle(username, igsid).catch(() => null);
    if (existing?.igDisplayName?.trim()) {
      igDisplayName = existing.igDisplayName.trim();
    }
    if (!username && existing?.igHandle) {
      username = existing.igHandle.replace(/^@/, "").trim() || undefined;
    }
  }

  return { username, name: igDisplayName };
}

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
  if (PURE_TAG_ONLY_RE.test(text)) return false;

  // Allow explicit "F L240.48" or "รับ L240.48" style
  const withoutCode = text.replace(CODE_EXTRACT_RE, "").trim();
  if (!withoutCode) return false;
  return CLAIM_F_COMMENT_RE.test(withoutCode);
}

/**
 * Per shop caption rule ("ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF"),
 * returns true ONLY for pure questions/inquiries or pure @friend tags.
 * Every other earlier live customer comment (e.g. "F", "เอาครับ", ".", "1", "🔥") is treated
 * as a potential earlier claimant so Queue 2 can NEVER jump ahead of Commenter #1!
 */
export function isNonClaimQuestionOrTagOnly(rawText: string): boolean {
  const text = String(rawText || "").trim();
  if (!text) return true;
  if (QUESTION_OR_INQUIRY_RE.test(text)) return true;
  if (PURE_TAG_ONLY_RE.test(text)) return true;
  return false;
}

export interface LiveIgCommentReplyItem {
  id: string;
  text: string;
  timestamp: string;
  username: string;
  igsid: string;
}

export interface LiveIgCommentItem {
  id: string;
  text: string;
  timestamp: string;
  timestampMs: number;
  username: string;
  igsid: string;
  replies: LiveIgCommentReplyItem[];
}

export interface LiveIgEarlierClaimant {
  commentId: string;
  username: string;
  igsid: string;
  text: string;
  timestamp: string;
  timestampMs: number;
}

export interface LiveIgPostQueueEvaluation {
  liveCaptionSold: boolean;
  targetFoundById: boolean;
  targetConfirmedDeleted: boolean;
  hasMoreComments: boolean;
  earlierClaimants: LiveIgEarlierClaimant[];
  shopClaimedOther: {
    commentId: string;
    username: string;
    igsid: string;
    text: string;
    replyText: string;
    timestamp: string;
  } | null;
  shopMarkedTargetNotQueue1: { replyText: string } | null;
  alreadyPaidByOther: { username: string; igsid: string } | null;
  liveComments: LiveIgCommentItem[];
}

export type LiveIgPostQueueInspection =
  | ({ fetched: true } & LiveIgPostQueueEvaluation)
  | { fetched: false };

function normalizeIgIsoTimestamp(ts?: string): string {
  const raw = String(ts || "").trim();
  if (!raw) return "";
  return raw.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
}

function parseIgTimestampMs(ts?: string): number {
  const normalized = normalizeIgIsoTimestamp(ts);
  if (!normalized) return 0;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : 0;
}

function compareIgCommentIds(a: string, b: string): number {
  if (a === b) return 0;
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const ba = BigInt(a);
    const bb = BigInt(b);
    return ba < bb ? -1 : ba > bb ? 1 : 0;
  }
  return a < b ? -1 : 1;
}

function isSameIgUser(
  a: { igsid?: string; username?: string },
  b: { igsid?: string; username?: string }
): boolean {
  const idA = String(a.igsid || "").trim();
  const idB = String(b.igsid || "").trim();
  if (idA && idB && idA === idB) return true;
  const uA = String(a.username || "").trim().replace(/^@/, "").toLowerCase();
  const uB = String(b.username || "").trim().replace(/^@/, "").toLowerCase();
  return Boolean(uA && uB && uA === uB);
}

/**
 * Pure deterministic evaluator that compares a target customer comment against the
 * authoritative live Instagram comment timeline + @sapapsupap.store replies + DB cancellations.
 */
export function evaluateLiveIgPostQueueState(params: {
  caption: string;
  liveComments: LiveIgCommentItem[];
  hasMoreComments: boolean;
  ownerHandle?: string;
  ownerIgUserId?: string;
  targetCommentId: string;
  targetUsername: string;
  targetIgsid: string;
  allDbQueuesForPost: IgCommentQueueRecord[];
}): LiveIgPostQueueEvaluation {
  const ownerHandle = (params.ownerHandle || "sapapsupap.store").replace(/^@/, "").toLowerCase();
  const ownerIgUserId = String(params.ownerIgUserId || "17841464540746251").trim();

  const isOwner = (u: { igsid?: string; username?: string }) =>
    (Boolean(ownerIgUserId) && String(u.igsid || "").trim() === ownerIgUserId) ||
    (Boolean(ownerHandle) &&
      String(u.username || "").trim().replace(/^@/, "").toLowerCase() === ownerHandle);

  const liveCaptionSold = LIVE_CAPTION_SOLD_RE.test(params.caption || "");

  const cancelledRows = params.allDbQueuesForPost.filter((q) => q.status === "cancelled");
  const cancelledCommentIds = new Set(cancelledRows.map((q) => q.commentId).filter(Boolean));
  const isCancelledLiveComment = (c: LiveIgCommentItem): boolean => {
    if (cancelledCommentIds.has(c.id)) return true;
    return cancelledRows.some((cr) => {
      if (!isSameIgUser(c, { igsid: cr.commenterIgsid, username: cr.commenterUsername })) {
        return false;
      }
      const cancelledAtMs = Date.parse(cr.updatedAt || cr.createdAt);
      if (!Number.isFinite(cancelledAtMs) || c.timestampMs <= 0) return true;
      return c.timestampMs <= cancelledAtMs + 60_000;
    });
  };

  const targetUser = {
    igsid: params.targetIgsid.trim(),
    username: params.targetUsername.trim().replace(/^@/, ""),
  };

  // Already marked paid by ANOTHER user in Supabase for this exact post
  const otherPaidRow = params.allDbQueuesForPost.find(
    (q) =>
      q.status === "paid" &&
      !isSameIgUser(
        { igsid: q.commenterIgsid, username: q.commenterUsername },
        targetUser
      )
  );
  const alreadyPaidByOther = otherPaidRow
    ? { username: otherPaidRow.commenterUsername, igsid: otherPaidRow.commenterIgsid }
    : null;

  // Keep only customer comments and sort strictly oldest -> newest (authoritative IG timeline!)
  const customerComments = params.liveComments
    .filter((c) => !isOwner(c))
    .sort((a, b) => {
      if (a.timestampMs !== b.timestampMs) return a.timestampMs - b.timestampMs;
      return compareIgCommentIds(a.id, b.id);
    });

  const targetById = customerComments.find((c) => c.id === params.targetCommentId) || null;
  const targetComment =
    targetById ||
    customerComments.find((c) => !isCancelledLiveComment(c) && isSameIgUser(c, targetUser)) ||
    null;

  const targetFoundById = Boolean(targetById);
  const targetConfirmedDeleted = !params.hasMoreComments && !targetFoundById;

  let shopClaimedOther: LiveIgPostQueueEvaluation["shopClaimedOther"] = null;
  let shopMarkedTargetNotQueue1: LiveIgPostQueueEvaluation["shopMarkedTargetNotQueue1"] = null;

  for (const c of customerComments) {
    if (isCancelledLiveComment(c)) continue;
    const ownerReplies = (c.replies || []).filter((r) => isOwner(r));
    if (ownerReplies.length === 0) continue;

    if (isSameIgUser(c, targetUser)) {
      const lowerReply = ownerReplies.find(
        (r) => SHOP_LOWER_QUEUE_REPLY_RE.test(r.text) && !/คิว\s*1|q\s*1/i.test(r.text)
      );
      if (lowerReply && !shopMarkedTargetNotQueue1) {
        shopMarkedTargetNotQueue1 = { replyText: lowerReply.text };
      }
    } else if (!shopClaimedOther) {
      const claimReply = ownerReplies.find(
        (r) => SHOP_CLAIMED_REPLY_RE.test(r.text) && !SHOP_LOWER_QUEUE_REPLY_RE.test(r.text)
      );
      if (claimReply) {
        shopClaimedOther = {
          commentId: c.id,
          username: c.username,
          igsid: c.igsid,
          text: c.text,
          replyText: claimReply.text,
          timestamp: c.timestamp,
        };
      }
    }
  }

  const earlierClaimants: LiveIgEarlierClaimant[] = [];
  const seenEarlierUsers = new Set<string>();

  for (const c of customerComments) {
    if (isCancelledLiveComment(c)) continue;
    if (isSameIgUser(c, targetUser)) continue;

    if (targetComment) {
      const isStrictlyEarlier =
        c.timestampMs < targetComment.timestampMs ||
        (c.timestampMs === targetComment.timestampMs &&
          compareIgCommentIds(c.id, targetComment.id) < 0);
      if (!isStrictlyEarlier) continue;
    }

    const shopRepliedClaimToThis = (c.replies || []).some(
      (r) =>
        isOwner(r) &&
        SHOP_CLAIMED_REPLY_RE.test(r.text) &&
        !SHOP_LOWER_QUEUE_REPLY_RE.test(r.text)
    );
    if (!shopRepliedClaimToThis && isNonClaimQuestionOrTagOnly(c.text)) {
      continue;
    }

    const userKey = c.igsid || c.username.toLowerCase() || c.id;
    if (seenEarlierUsers.has(userKey)) continue;
    seenEarlierUsers.add(userKey);

    earlierClaimants.push({
      commentId: c.id,
      username: c.username,
      igsid: c.igsid,
      text: c.text,
      timestamp: c.timestamp,
      timestampMs: c.timestampMs,
    });
  }

  return {
    liveCaptionSold,
    targetFoundById,
    targetConfirmedDeleted,
    hasMoreComments: params.hasMoreComments,
    earlierClaimants,
    shopClaimedOther,
    shopMarkedTargetNotQueue1,
    alreadyPaidByOther,
    liveComments: customerComments,
  };
}

interface RawGraphCommentNode {
  id?: string;
  text?: string;
  timestamp?: string;
  username?: string;
  from?: { id?: string; username?: string };
  replies?: {
    data?: Array<{
      id?: string;
      text?: string;
      timestamp?: string;
      username?: string;
      from?: { id?: string; username?: string };
    }>;
  };
}

function mapRawGraphComment(raw: RawGraphCommentNode): LiveIgCommentItem | null {
  const id = String(raw.id || "").trim();
  if (!id) return null;
  const ts = String(raw.timestamp || "").trim();
  const username = String(raw.from?.username || raw.username || "")
    .trim()
    .replace(/^@/, "");
  const igsid = String(raw.from?.id || "").trim();
  const replies: LiveIgCommentReplyItem[] = (raw.replies?.data ?? [])
    .filter((r) => Boolean(r?.id))
    .map((r) => ({
      id: String(r.id || ""),
      text: String(r.text || "").trim(),
      timestamp: String(r.timestamp || "").trim(),
      username: String(r.from?.username || r.username || "")
        .trim()
        .replace(/^@/, ""),
      igsid: String(r.from?.id || "").trim(),
    }));
  return {
    id,
    text: String(raw.text || "").trim(),
    timestamp: ts,
    timestampMs: parseIgTimestampMs(ts),
    username,
    igsid,
    replies,
  };
}

interface LiveIgPostSnapshot {
  caption: string;
  comments: LiveIgCommentItem[];
  hasMoreComments: boolean;
}

async function fetchLiveIgPostSnapshot(
  igPostId: string,
  entryAccountId?: string
): Promise<LiveIgPostSnapshot | null> {
  if (!igPostId?.trim()) return null;
  const cfg = getIgGraphCfg(entryAccountId);
  if (!cfg) return null;

  try {
    const fields =
      "id,caption,comments.limit(100){id,text,timestamp,username,from{id,username},replies.limit(15){id,text,timestamp,username,from{id,username}}}";
    const url = `${cfg.baseHost}/${encodeURIComponent(
      igPostId.trim()
    )}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(cfg.token)}`;

    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;

    const json = (await res.json().catch(() => null)) as {
      caption?: string;
      comments?: {
        data?: RawGraphCommentNode[];
        paging?: { next?: string };
      };
    } | null;
    if (!json) return null;

    const collected: LiveIgCommentItem[] = [];
    for (const raw of json.comments?.data ?? []) {
      const mapped = mapRawGraphComment(raw);
      if (mapped) collected.push(mapped);
    }

    // Follow up to 2 extra pages (up to 300 comments) so we ALWAYS reach Comment #1 even on viral posts
    let nextUrl = json.comments?.paging?.next;
    let extraPages = 0;
    while (nextUrl && extraPages < 2) {
      extraPages++;
      const pageRes = await fetch(nextUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(5500),
      }).catch(() => null);
      if (!pageRes || !pageRes.ok) break;
      const pageJson = (await pageRes.json().catch(() => null)) as {
        data?: RawGraphCommentNode[];
        paging?: { next?: string };
      } | null;
      for (const raw of pageJson?.data ?? []) {
        const mapped = mapRawGraphComment(raw);
        if (mapped) collected.push(mapped);
      }
      nextUrl = pageJson?.paging?.next;
    }

    return {
      caption: String(json.caption || ""),
      comments: collected,
      hasMoreComments: Boolean(nextUrl),
    };
  } catch {
    return null;
  }
}

export async function inspectLiveIgPostQueueState(params: {
  igPostId: string;
  targetCommentId: string;
  targetUsername: string;
  targetIgsid: string;
  allDbQueuesForPost: IgCommentQueueRecord[];
  entryAccountId?: string;
  preFetchedSnapshot?: LiveIgPostSnapshot | null;
}): Promise<LiveIgPostQueueInspection> {
  const cfg = getIgGraphCfg(params.entryAccountId);
  if (!cfg) return { fetched: false };

  const snapshot =
    params.preFetchedSnapshot !== undefined
      ? params.preFetchedSnapshot
      : await fetchLiveIgPostSnapshot(params.igPostId, params.entryAccountId);
  if (!snapshot) return { fetched: false };

  const evaluation = evaluateLiveIgPostQueueState({
    caption: snapshot.caption,
    liveComments: snapshot.comments,
    hasMoreComments: snapshot.hasMoreComments,
    ownerHandle: cfg.ownerHandle,
    ownerIgUserId: cfg.igUserId,
    targetCommentId: params.targetCommentId,
    targetUsername: params.targetUsername,
    targetIgsid: params.targetIgsid,
    allDbQueuesForPost: params.allDbQueuesForPost,
  });

  return { fetched: true, ...evaluation };
}

/**
 * Silently records an earlier live IG commenter (whose webhook was missed or used non-F wording)
 * into Supabase `ig_comment_queues` as Queue 1 so /admin & future checks accurately lock slot 1.
 */
async function backfillEarlierIgClaimantIfMissing(params: {
  igPostId: string;
  productCode: string;
  productTitle: string;
  productPrice: number | null;
  claimant: {
    commentId: string;
    username: string;
    igsid: string;
    text: string;
    timestamp?: string;
  };
  allDbQueuesForPost: IgCommentQueueRecord[];
}): Promise<void> {
  const alreadyActive = params.allDbQueuesForPost.some(
    (q) =>
      q.status !== "cancelled" &&
      (q.commentId === params.claimant.commentId ||
        isSameIgUser(
          { igsid: q.commenterIgsid, username: q.commenterUsername },
          { igsid: params.claimant.igsid, username: params.claimant.username }
        ))
  );
  if (alreadyActive) return;

  const prof = await resolveCustomerDisplayProfile(
    params.claimant.igsid || undefined,
    params.claimant.username || undefined
  ).catch(() => ({ username: params.claimant.username, name: undefined }));

  const normalizedCreatedAt = normalizeIgIsoTimestamp(params.claimant.timestamp);
  await enqueueIgCommentF({
    commentId: params.claimant.commentId,
    igPostId: params.igPostId,
    productCode: params.productCode,
    productTitle: params.productTitle,
    productPrice: params.productPrice,
    commenterIgsid: params.claimant.igsid,
    commenterUsername: params.claimant.username || prof.username || "",
    commenterName: prof.name,
    commentText: params.claimant.text || "F",
    forceQueueNumber: 1,
    ...(normalizedCreatedAt ? { createdAt: normalizedCreatedAt } : {}),
  }).catch(() => {});
}

/**
 * Detects when a customer in IG DM replies "ยืนยัน" / "สรุปยอด" / "แค่นี้" / "ขอ QR"
 * to finalize all their active Queue 1 items and immediately receive the combined total + QR image!
 */
export function isCustomerConfirmBundleCommand(rawText: string): boolean {
  const text = String(rawText || "").trim();
  if (!text || text.length > 38) return false;
  if (CONFIRM_BUNDLE_REJECT_RE.test(text)) return false;
  return CONFIRM_BUNDLE_CMD_RE.test(text);
}

export function extractCodesFromText(text: string): string[] {
  const set = new Set<string>();
  for (const m of String(text || "").matchAll(CODE_EXTRACT_RE)) {
    set.add(m[1].toUpperCase().replace(/\s+/g, " "));
  }
  return Array.from(set);
}

/**
 * Checks live against Instagram Graph API whether a customer's comment still exists.
 * IMPORTANT: Fails OPEN ({ exists: true }) on transient network/5xx/rate-limit errors so
 * a real customer's queue is NEVER falsely cancelled — only returns confirmedDeleted: true
 * when Meta explicitly reports HTTP 400/404 Object does not exist (code 100 / subcode 33).
 */
export async function checkIgCommentExists(
  commentId: string
): Promise<{ exists: boolean; confirmedDeleted?: boolean }> {
  if (!commentId?.trim()) return { exists: true };
  const cfg = getIgGraphCfg();
  if (!cfg) return { exists: true };

  try {
    const res = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        commentId.trim()
      )}?fields=id&access_token=${encodeURIComponent(cfg.token)}`,
      { cache: "no-store", signal: AbortSignal.timeout(5500) }
    );
    if (res.ok) return { exists: true };

    const json = (await res.json().catch(() => null)) as {
      error?: { code?: number; error_subcode?: number; message?: string };
    } | null;
    const errCode = json?.error?.code;
    const errSubcode = json?.error?.error_subcode;
    const errMsg = (json?.error?.message || "").toLowerCase();

    const isConfirmedMissing =
      res.status === 404 ||
      (res.status === 400 &&
        (errCode === 100 ||
          errSubcode === 33 ||
          errMsg.includes("does not exist") ||
          errMsg.includes("not found") ||
          errMsg.includes("deleted")));

    if (isConfirmedMissing) {
      return { exists: false, confirmedDeleted: true };
    }
    return { exists: true };
  } catch {
    return { exists: true };
  }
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
 * Deletes a customer's comment on our own Instagram post (`DELETE /{comment_id}`).
 * Used when Admin explicitly cancels a queue item so the post stays clean.
 */
export async function deleteIgComment(
  commentId: string
): Promise<{ ok: boolean; alreadyDeleted?: boolean; error?: string }> {
  if (!commentId?.trim()) return { ok: false, error: "ไม่มีรหัสคอมเมนต์" };
  const cfg = getIgGraphCfg();
  if (!cfg) return { ok: false, error: "Missing IG_ACCESS_TOKEN" };

  try {
    const res = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        commentId.trim()
      )}?access_token=${encodeURIComponent(cfg.token)}`,
      {
        method: "DELETE",
        signal: AbortSignal.timeout(9000),
      }
    );
    if (res.ok) return { ok: true };

    const json = (await res.json().catch(() => null)) as {
      error?: { code?: number; error_subcode?: number; message?: string };
    } | null;
    const errCode = json?.error?.code;
    const errSubcode = json?.error?.error_subcode;
    const errMsg = (json?.error?.message || "").toLowerCase();

    if (
      res.status === 404 ||
      (res.status === 400 &&
        (errCode === 100 ||
          errSubcode === 33 ||
          errMsg.includes("does not exist") ||
          errMsg.includes("not found") ||
          errMsg.includes("deleted")))
    ) {
      return { ok: true, alreadyDeleted: true };
    }

    return {
      ok: false,
      error: json?.error?.message || `ลบคอมเมนต์ IG ไม่สำเร็จ (${res.status})`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ลบคอมเมนต์ IG ไม่สำเร็จ",
    };
  }
}

/**
 * Sends a clean plain-text Private Reply DM triggered by a specific `comment_id`
 * (works within 7 days even if the customer has NEVER messaged @sapapsupap.store before!).
 */
export async function sendIgPrivateReplyTextFromComment(
  commentId: string,
  text: string,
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
        recipient: { comment_id: commentId },
        message: { text: text.slice(0, 950) },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { ok: false, error: `Meta Private Reply ${res.status}: ${errText.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่ง Private Reply DM ไม่สำเร็จ",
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

export function buildQueue1HoldPrivateDmText(params: {
  latestQueue: IgCommentQueueRecord;
  allCustomerQueuedItems: IgCommentQueueRecord[];
  shippingFee: number;
  promotedFromQueue?: number | null;
}): string {
  const latest = params.latestQueue;
  const items =
    params.allCustomerQueuedItems.length > 0 ? params.allCustomerQueuedItems : [latest];
  const priceTag = latest.productPrice ? ` (฿${latest.productPrice.toLocaleString()})` : "";

  const firstLine =
    params.promotedFromQueue && params.promotedFromQueue > 1
      ? `🎉 คิว 1 ยกเลิก/หลุดคิว — เลื่อนคุณ (จากคิว ${params.promotedFromQueue}) ขึ้นเป็น คิว 1 รายการ [${latest.productCode}] ${latest.productTitle}${priceTag} แล้วครับ!`
      : `ได้รับสิทธิ์ คิว 1 รายการ [${latest.productCode}] ${latest.productTitle}${priceTag} แล้วครับ 🎉`;

  const lines: string[] = [firstLine, `สถานะ: รอแอดมินยืนยัน`];

  if (items.length > 1) {
    const listText = items
      .slice(0, 8)
      .map(
        (it, idx) =>
          `${idx + 1}. [${it.productCode}]${it.productPrice ? ` ฿${it.productPrice.toLocaleString()}` : ""}`
      )
      .join("\n");
    lines.push(``, `📦 รายการคิว 1 ที่คุณจองไว้ตอนนี้ (${items.length} ชิ้น):`, listText);
  }

  lines.push(
    ``,
    `✨ สามารถไปเม้นต์ F ตัวอื่นเพิ่ม แล้วรอแอดมินรวมยอดยืนยันทีเดียวได้เลยครับ (ค่าส่งเหมา ฿${params.shippingFee} ไม่จำกัดชิ้น)`,
    ``,
    `👉 หรือถ้าจะ F แค่นี้ พิมพ์คำว่า "ยืนยัน" ส่งมาในแชทนี้ได้เลยครับ บอทจะรวมยอดทั้งหมดพร้อมส่งรูป QR โอนเงินให้ทันที!`,
    `SAPAPSUPAP.STORE`
  );

  return lines.join("\n").slice(0, 950);
}

export function formatSavedAddressPreviewForCard(
  customer: {
    name?: string;
    phone?: string;
    address?: string;
    postalCode?: string;
  } | null
): string | undefined {
  if (!customer || !customer.address?.trim() || customer.address.trim().length < 8) {
    return undefined;
  }
  const name = (customer.name || "").trim();
  const phone = (customer.phone || "").trim();
  const addrClean = customer.address.replace(/\s*\/\s*$/, "").replace(/\s+/g, " ").trim();
  const postal = (customer.postalCode || "").trim();
  const addrWithPostal =
    postal && !addrClean.includes(postal) ? `${addrClean} ${postal}` : addrClean;
  const full = [name, addrWithPostal, phone].filter(Boolean).join(" · ");
  return full.length > 118 ? `${full.slice(0, 117).trim()}…` : full;
}

export function buildCustomerBundleSummaryText(params: {
  items: IgCommentQueueRecord[];
  shippingFee: number;
  qrImageUrl?: string;
  includeQrLink?: boolean;
  savedAddressPreview?: string;
}): {
  text: string;
  subtotal: number | null;
  grandTotal: number | null;
  codes: string[];
} {
  const codes = params.items.map((it) => it.productCode || "IG").filter(Boolean);
  const allPriced =
    params.items.length > 0 &&
    params.items.every((it) => typeof it.productPrice === "number" && it.productPrice > 0);
  const knownSubtotal = params.items.reduce((sum, it) => sum + (it.productPrice ?? 0), 0);
  const subtotal = allPriced ? knownSubtotal : knownSubtotal > 0 ? knownSubtotal : null;
  const grandTotal = allPriced && subtotal !== null ? subtotal + params.shippingFee : null;

  const itemLines = params.items
    .map((it, idx) => {
      const pStr = it.productPrice ? ` · ฿${it.productPrice.toLocaleString()}` : "";
      const cleanTitle = (it.productTitle || "").trim();
      const shortTitle =
        cleanTitle.length > 44 ? `${cleanTitle.slice(0, 44).trim()}…` : cleanTitle;
      const tStr = shortTitle ? ` ${shortTitle}` : "";
      return `${idx + 1}. [${it.productCode}]${tStr}${pStr}`;
    })
    .join("\n");

  const totalLine =
    grandTotal !== null
      ? `💰 สินค้า ฿${subtotal!.toLocaleString()} + ค่าส่ง ฿${params.shippingFee}\nยอดโอนสุทธิ ฿${grandTotal.toLocaleString()}`
      : subtotal !== null
      ? `💰 สินค้า ฿${subtotal.toLocaleString()} + ค่าส่ง ฿${params.shippingFee}`
      : `💰 ค่าส่งเหมา ฿${params.shippingFee}`;

  const lines: Array<string | null> = [
    `✅ สรุปยอด (${params.items.length} ชิ้น) · สภาพสุภาพ.สโตร์`,
    ``,
    itemLines,
    ``,
    totalLine,
    params.includeQrLink && params.qrImageUrl ? `` : null,
    params.includeQrLink && params.qrImageUrl ? `📲 เปิดรูป QR: ${params.qrImageUrl}` : null,
    ``,
    `📌 โอนแล้วส่งในแชทนี้:`,
    `1. รูปสลิปโอนเงิน`,
    params.savedAddressPreview
      ? `2. ที่อยู่จัดส่งเดิม: ${params.savedAddressPreview}`
      : `2. ชื่อ · ที่อยู่ · รหัสไปรษณีย์ · เบอร์โทร`,
    params.savedAddressPreview
      ? `(ถ้าต้องการเปลี่ยนที่อยู่ ทิ้งที่อยู่ใหม่หรือแจ้งแอดมินได้เลยครับ 🙏)`
      : null,
  ];

  return {
    text: lines.filter((l): l is string => l !== null).join("\n").slice(0, 950),
    subtotal,
    grandTotal,
    codes,
  };
}

export function buildQueue1PrivateDmText(params: {
  productCode: string;
  productTitle: string;
  productPrice: number | null;
  settings: IgBotSettings;
  queueNumber?: number;
  qrImageUrl?: string;
  savedAddressPreview?: string;
}): string {
  const qNum = params.queueNumber ?? 1;
  const ship = params.settings.shippingFee ?? 40;
  const cleanTitle = (params.productTitle || "").trim();
  const shortTitle = cleanTitle.length > 44 ? `${cleanTitle.slice(0, 44).trim()}…` : cleanTitle;
  const priceLine =
    params.productPrice && params.productPrice > 0
      ? `💰 ราคา ฿${params.productPrice.toLocaleString()} + ค่าส่ง ฿${ship}\nยอดโอนสุทธิ ฿${(
          params.productPrice + ship
        ).toLocaleString()}`
      : `💰 ค่าส่งเหมา ฿${ship}`;

  const lines: Array<string | null> = [
    qNum === 1
      ? `ได้สิทธิ์คิว 1 [${params.productCode}] ${shortTitle} 🎉`
      : `ถึงคิวของคุณแล้ว (คิว ${qNum}) [${params.productCode}] ${shortTitle} 🎉`,
    ``,
    priceLine,
    params.qrImageUrl ? `` : null,
    params.qrImageUrl ? `📲 เปิดรูป QR: ${params.qrImageUrl}` : null,
    ``,
    `📌 โอนแล้วส่งในแชทนี้:`,
    `1. รูปสลิปโอนเงิน`,
    params.savedAddressPreview
      ? `2. ที่อยู่จัดส่งเดิม: ${params.savedAddressPreview}`
      : `2. ชื่อ · ที่อยู่ · รหัสไปรษณีย์ · เบอร์โทร`,
    params.savedAddressPreview
      ? `(ถ้าต้องการเปลี่ยนที่อยู่ ทิ้งที่อยู่ใหม่หรือแจ้งแอดมินได้เลยครับ 🙏)`
      : null,
  ];

  return lines.filter((l): l is string => l !== null).join("\n").slice(0, 950);
}

/**
 * Comprehensive SOLD guard across ALL store channels before queuing OR promoting Queue 2 -> Queue 1:
 * Checks:
 *  1) Live IG post caption (`SOLD` / `❌SOLD❌` / `ขายแล้ว`)
 *  2) Supabase `ig_comment_queues` (`status = 'paid'` by anyone)
 *  3) Supabase `ig_pulled_orders` (already confirmed/paid order containing `productCode`)
 *  4) Supabase `web_stock_locks` (locked as `sold` — covers web checkout AND in-store sales!)
 *  5) Supabase `web_orders` (confirmed / paid order containing `productCode`)
 *  6) Supabase `catalog_products` (`status === 'sold'`)
 */
export async function isItemAlreadySoldAnywhere(params: {
  igPostId?: string;
  productCode?: string;
  entryAccountId?: string;
  preFetchedSnapshot?: LiveIgPostSnapshot | null;
}): Promise<{ sold: boolean; reason?: string }> {
  const cleanPostId = String(params.igPostId || "").trim();
  const cleanCode = String(params.productCode || "").trim().toUpperCase();

  const [snapshot, allPostQueues, pulledOrders, stockLocks, webOrders, catalog] =
    await Promise.all([
      params.preFetchedSnapshot !== undefined
        ? Promise.resolve(params.preFetchedSnapshot)
        : cleanPostId
        ? fetchLiveIgPostSnapshot(cleanPostId, params.entryAccountId).catch(() => null)
        : Promise.resolve(null),
      cleanPostId ? listIgPostAllQueues(cleanPostId).catch(() => []) : Promise.resolve([]),
      cleanCode
        ? listIgPulledOrders({ limit: 150, includeDismissed: false }).catch(() => [])
        : Promise.resolve([]),
      getWebStockLocksLive().catch(() => ({} as Record<string, { code?: string; status?: string }>)),
      cleanCode ? listWebOrders(100).catch(() => []) : Promise.resolve([]),
      getCachedCatalogFromDb().catch(() => null),
    ]);

  if (snapshot && LIVE_CAPTION_SOLD_RE.test(snapshot.caption || "")) {
    return { sold: true, reason: "แคปชั่นโพสต์ IG ระบุ SOLD แล้ว" };
  }

  const paidQueue = allPostQueues.find((q) => q.status === "paid");
  if (paidQueue) {
    return {
      sold: true,
      reason: `คิวของ @${paidQueue.commenterUsername || paidQueue.commenterIgsid} ชำระเงินแล้ว`,
    };
  }

  if (cleanCode) {
    const soldLock = Object.values(stockLocks).find(
      (l) =>
        l?.status === "sold" &&
        String(l.code || "").trim().toUpperCase() === cleanCode
    );
    if (soldLock) {
      return { sold: true, reason: `ตัดสต็อก SOLD บนเว็บ/หน้าร้านแล้ว (${cleanCode})` };
    }

    const pulledHit = pulledOrders.find((o) =>
      (o.itemCodes || []).some((c) => c.trim().toUpperCase() === cleanCode)
    );
    if (pulledHit) {
      return {
        sold: true,
        reason: `ขายแล้วให้ ${pulledHit.igHandle ? `@${pulledHit.igHandle}` : pulledHit.customerName}`,
      };
    }

    const webOrderHit = webOrders.find(
      (o) =>
        (o.status === "confirmed" || o.status === "paid_verified") &&
        (o.items || []).some((it) => it.code.trim().toUpperCase() === cleanCode)
    );
    if (webOrderHit) {
      return { sold: true, reason: `ขายแล้วผ่านหน้าเว็บ (#${webOrderHit.orderId})` };
    }
  }

  if (catalog?.products) {
    const prod = catalog.products.find(
      (p) =>
        (cleanPostId && (p.igPostId === cleanPostId || p.id === `prod_${cleanPostId}`)) ||
        (cleanCode && p.code.trim().toUpperCase() === cleanCode)
    );
    if (prod?.status === "sold") {
      return { sold: true, reason: `สถานะสินค้าในแคตตาล็อกเป็น SOLD แล้ว` };
    }
  }

  return { sold: false };
}

/**
 * Style B Auto-Promotion Engine:
 * Cancels a deleted/cancelled queue row, atomically promotes the next live waiting customer
 * (Queue 2 -> Queue 1, skipping any Queue 2 who ALSO deleted their comment!), publicly replies
 * to their IG comment, sends them the Queue 1 DM, pre-seeds their DM session, and notifies Telegram!
 * CRITICAL: If the item is ALREADY SOLD anywhere (IG caption, paid queue, ig_pulled_orders, web order,
 * in-store stock lock, or catalog), clears all remaining waiting queues SILENTLY without promoting!
 */
export async function cancelQueueAndAutoPromoteNext(params: {
  targetRow: IgCommentQueueRecord;
  cancelReason: "deleted_comment" | "admin_cancelled";
  replacedByNewCommenter?: string;
  entryAccountId?: string;
  skipTelegramAlert?: boolean;
  deleteOrReplyCancelOnIg?: boolean;
}): Promise<{
  ok: boolean;
  alreadySold?: boolean;
  soldReason?: string;
  cancelledRow: IgCommentQueueRecord | null;
  promotedRow: IgCommentQueueRecord | null;
  promotedDmSent: boolean;
  promotedDmError?: string;
  ccStrikes: number;
  igCommentAction?: "deleted" | "already_deleted" | "replied_cancel" | "failed" | "skipped";
  igCommentError?: string;
}> {
  const settings = await getIgBotSettings();

  // SOLD GUARD: NEVER promote or message Queue 2 when the item has already been sold!
  const soldCheck = await isItemAlreadySoldAnywhere({
    igPostId: params.targetRow.igPostId,
    productCode: params.targetRow.productCode,
    entryAccountId: params.entryAccountId,
  });

  if (soldCheck.sold) {
    // Silently cancel the target row AND any other waiting rows for this same sold post!
    const allPostRows = params.targetRow.igPostId
      ? await listIgPostAllQueues(params.targetRow.igPostId).catch(() => [params.targetRow])
      : [params.targetRow];
    const waitingIds = new Set<number>(
      allPostRows
        .filter((q) => q.status === "queued" || q.status === "confirmed")
        .map((q) => q.id)
    );
    waitingIds.add(params.targetRow.id);

    await Promise.all(
      Array.from(waitingIds).map((id) =>
        updateIgCommentQueue({ id, status: "cancelled" }).catch(() => null)
      )
    );

    recordWebhookLog({
      at: new Date().toISOString(),
      type: "comment",
      ref: params.targetRow.productCode || "SOLD",
      senderId: params.targetRow.commenterUsername || params.targetRow.commenterIgsid,
      ok: true,
      detail: `🛑 ยกเลิกคิว [${params.targetRow.productCode}] แบบไม่ดันคิวถัดไป (สินค้าขายแล้ว: ${soldCheck.reason})`,
    });

    return {
      ok: true,
      alreadySold: true,
      soldReason: soldCheck.reason,
      cancelledRow: { ...params.targetRow, status: "cancelled" },
      promotedRow: null,
      promotedDmSent: false,
      ccStrikes: 0,
      igCommentAction: "skipped",
    };
  }

  // When Admin explicitly cancels a queue, try deleting their IG comment first;
  // if Meta rejects deletion, fall back to replying "ยกเลิกคิว" under their comment!
  let igCommentAction:
    | "deleted"
    | "already_deleted"
    | "replied_cancel"
    | "failed"
    | "skipped" = "skipped";
  let igCommentError: string | undefined;

  if (
    params.cancelReason === "admin_cancelled" &&
    params.deleteOrReplyCancelOnIg !== false &&
    params.targetRow.commentId
  ) {
    const delRes = await deleteIgComment(params.targetRow.commentId);
    if (delRes.ok) {
      igCommentAction = delRes.alreadyDeleted ? "already_deleted" : "deleted";
    } else {
      const codeLabel = params.targetRow.productCode || "รายการนี้";
      const replyRes = await replyToIgComment(
        params.targetRow.commentId,
        `ยกเลิกคิวรายการ [${codeLabel}] แล้วครับ`
      );
      if (replyRes.ok) {
        igCommentAction = "replied_cancel";
      } else {
        igCommentAction = "failed";
        igCommentError = replyRes.error || delRes.error;
      }
    }
  }

  // AUTO-PROMOTION DISABLED per shop owner request:
  // Never automatically promote Queue 2 -> Queue 1, DM Queue 2, or reply to Queue 2 comments,
  // because the real next buyer may have messaged directly in DM rather than commenting!
  const updatedCancelled = await updateIgCommentQueue({
    id: params.targetRow.id,
    status: "cancelled",
  }).catch(() => null);
  const cancelledRow = updatedCancelled || {
    ...params.targetRow,
    status: "cancelled" as const,
  };
  const promotedRow: IgCommentQueueRecord | null = null;
  const promotedDmSent = false;
  const promotedDmError: string | undefined = undefined;
  const ccStrikes =
    params.cancelReason === "deleted_comment"
      ? await getIgCommenterCcStrikes({
          commenterIgsid: params.targetRow.commenterIgsid,
          commenterUsername: params.targetRow.commenterUsername,
        }).catch(() => 0)
      : 0;

  // Notify Telegram Admin group (skipped when Telegram webhook itself will reply directly)
  if (!params.skipTelegramAlert) {
    await sendTelegramIgDeletedAndPromotedAlert({
      reason: params.cancelReason,
      productCode: cancelledRow.productCode || params.targetRow.productCode,
      productTitle: cancelledRow.productTitle || params.targetRow.productTitle,
      cancelledUsername: cancelledRow.commenterUsername || cancelledRow.commenterIgsid,
      cancelledName: cancelledRow.commenterName || params.targetRow.commenterName,
      cancelledQueueNum: params.targetRow.queueNumber,
      ccStrikes,
      promotedUsername: undefined,
      promotedName: undefined,
      promotedFromQueue: undefined,
      promotedDmSent: false,
      promotedDmError: undefined,
      replacedByNewCommenter: undefined,
    }).catch(() => {});
  }

  recordWebhookLog({
    at: new Date().toISOString(),
    type: "comment",
    ref: cancelledRow.productCode || "QUEUE",
    senderId: cancelledRow.commenterUsername || cancelledRow.commenterIgsid,
    ok: true,
    detail: `${
      params.cancelReason === "deleted_comment"
        ? `ลบเม้นต์ F (สะสม ${ccStrikes} ครั้ง)`
        : "แอดมินยกเลิกคิว"
    } [${cancelledRow.productCode}] (ปิดการเลื่อนคิว 2 อัตโนมัติแล้ว)`,
  });

  return {
    ok: true,
    cancelledRow,
    promotedRow,
    promotedDmSent,
    promotedDmError,
    ccStrikes,
    igCommentAction,
    igCommentError,
  };
}

/**
 * Revalidates a list of active queue items against live IG comments in parallel.
 * Any deleted comment is immediately cancelled + triggers Style B auto-promotion of Queue 2 -> Queue 1!
 */
export async function revalidateQueueItemsAndAutoPromote(
  items: IgCommentQueueRecord[],
  entryAccountId?: string
): Promise<{
  checkedCount: number;
  aliveItems: IgCommentQueueRecord[];
  deletedItems: IgCommentQueueRecord[];
  promotedCount: number;
  promotedHandles: string[];
}> {
  const aliveItems: IgCommentQueueRecord[] = [];
  const deletedItems: IgCommentQueueRecord[] = [];
  let promotedCount = 0;
  const promotedHandles: string[] = [];

  // Check in batches of 8 for fast, rate-limit-safe parallel IG Graph lookups
  for (let i = 0; i < items.length; i += 8) {
    const batch = items.slice(i, i + 8);
    const checks = await Promise.all(
      batch.map(async (row) => {
        if (row.status !== "queued" && row.status !== "confirmed") {
          return { row, deleted: false };
        }
        const res = await checkIgCommentExists(row.commentId);
        return { row, deleted: Boolean(res.confirmedDeleted) };
      })
    );

    for (const { row, deleted } of checks) {
      if (!deleted) {
        aliveItems.push(row);
        continue;
      }
      deletedItems.push(row);
      const outcome = await cancelQueueAndAutoPromoteNext({
        targetRow: row,
        cancelReason: "deleted_comment",
        entryAccountId,
      });
      if (outcome.promotedRow) {
        promotedCount++;
        const h = outcome.promotedRow.commenterUsername || outcome.promotedRow.commenterIgsid;
        if (h) promotedHandles.push(h);
      }
    }
  }

  return {
    checkedCount: items.length,
    aliveItems,
    deletedItems,
    promotedCount,
    promotedHandles,
  };
}

/**
 * Admin Action: scans ALL recent active (queued/confirmed within 72h) F-comment queues
 * against live Instagram comments and auto-cancels deleted ones + auto-promotes Queue 2 -> Queue 1!
 */
export async function revalidateAllActiveCommentQueues(): Promise<{
  checkedCount: number;
  deletedCount: number;
  deletedCodes: string[];
  promotedCount: number;
  promotedHandles: string[];
}> {
  const allActive = await listIgCommentQueues({ limit: 120, onlyActive: true });
  const cutoffMs = Date.now() - 72 * 60 * 60 * 1000;
  const candidates = allActive.filter(
    (q) =>
      (q.status === "queued" || q.status === "confirmed") &&
      new Date(q.createdAt).getTime() >= cutoffMs
  );

  const res = await revalidateQueueItemsAndAutoPromote(candidates);
  return {
    checkedCount: res.checkedCount,
    deletedCount: res.deletedItems.length,
    deletedCodes: res.deletedItems.map((d) => `${d.productCode} (@${d.commenterUsername || d.commenterIgsid})`),
    promotedCount: res.promotedCount,
    promotedHandles: res.promotedHandles,
  };
}

/**
 * PART 2: Real-Time IG Comment `F` Queue Bot
 * - Trigger 1: Auto-checks existing queued comments on this post BEFORE assigning queue numbers!
 *   If previous Queue 1 deleted their comment, cancels them and promotes Queue 2 (or gives this new commenter Queue 1!).
 * - Queue 1: Public reply + Hold DM ("F เพิ่มได้ หรือพิมพ์ ยืนยัน เพื่อรับยอดรวม + รูป QR") + Telegram alert with CC strike warning.
 * - Queue 2+: Public reply + Telegram alert with CC strike warning.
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
    if (settings.enablePublicCommentReply) {
      const dedupKey = `${igPostId}:${fromId || fromUsername}`;
      const last = recentSoldReplyPosts.get(dedupKey) || 0;
      if (Date.now() - last > 300_000) {
        recentSoldReplyPosts.set(dedupKey, Date.now());
        await replyToIgComment(commentId, `รายการ [${product.code}] ขายแล้วครับ (SOLD) 🙏`);
      }
    }
    recordWebhookLog({
      at: new Date().toISOString(),
      type: "comment",
      ref: product.code,
      senderId: fromUsername || fromId,
      ok: true,
      detail: `@${fromUsername || fromId} เม้นต์ "${commentText}" บน [${product.code}] แต่สินค้าขายแล้ว (${
        settings.enablePublicCommentReply ? "แจ้ง SOLD ใต้เม้นต์แล้ว" : "โหมดไม่ตอบเม้นต์"
      })`,
    });
    return { handled: true, action: "replied_sold" };
  }

  // Wait briefly (1.2s) so simultaneous near-second comments are indexed by Instagram before checking live order!
  await sleepMs(1200);

  // TRIGGER 1 (AUTHORITATIVE LIVE IG CHECK): Fetch ALL DB queues (incl. cancelled) + LIVE Instagram post comments!
  const allPostQueues = await listIgPostAllQueues(igPostId).catch(() => []);
  const liveInspection = await inspectLiveIgPostQueueState({
    igPostId,
    targetCommentId: commentId,
    targetUsername: fromUsername,
    targetIgsid: fromId,
    allDbQueuesForPost: allPostQueues,
    entryAccountId,
  });

  // If live IG caption or ANY sales channel (web / in-store / IG DM paid) already shows SOLD, never assign Queue 1!
  const soldCheckLive = await isItemAlreadySoldAnywhere({
    igPostId,
    productCode: product.code,
    entryAccountId,
  });
  if (soldCheckLive.sold || (liveInspection.fetched && liveInspection.liveCaptionSold)) {
    recordWebhookLog({
      at: new Date().toISOString(),
      type: "comment",
      ref: product.code,
      senderId: fromUsername || fromId,
      ok: true,
      detail: `@${fromUsername || fromId} เม้นต์ "${commentText}" บน [${product.code}] แต่สินค้าขายแล้ว (${
        soldCheckLive.reason || "แคปชั่น IG ระบุ SOLD"
      }) — ข้ามการให้คิว`,
    });
    return { handled: true, action: "replied_sold" };
  }

  // Auto-cancel any active DB queued commenter whose comment was deleted on IG!
  const existingActiveQueues = allPostQueues.filter(
    (q) => q.status === "queued" || q.status === "confirmed"
  );
  if (existingActiveQueues.length > 0) {
    const liveIdSet = liveInspection.fetched
      ? new Set(liveInspection.liveComments.map((c) => c.id))
      : null;

    const toVerifyDeleted = existingActiveQueues.filter((row) =>
      liveInspection.fetched && liveIdSet && !liveInspection.hasMoreComments
        ? !liveIdSet.has(row.commentId)
        : true
    );
    if (toVerifyDeleted.length > 0) {
      const liveChecks = await Promise.all(
        toVerifyDeleted.map(async (row) => ({
          row,
          res: await checkIgCommentExists(row.commentId),
        }))
      );
      for (const { row, res: checkRes } of liveChecks) {
        if (checkRes.confirmedDeleted) {
          await cancelQueueAndAutoPromoteNext({
            targetRow: row,
            cancelReason: "deleted_comment",
            replacedByNewCommenter: fromUsername || fromId,
            entryAccountId,
          });
        }
      }
    }
  }

  // Enforce authoritative live IG chronological ordering BEFORE assigning Queue 1!
  let minQueueNumber = 1;
  let earlierIgCommenter: { username: string; text: string; note?: string } | undefined;

  if (liveInspection.fetched) {
    const firstEarlier = liveInspection.earlierClaimants[0] || liveInspection.shopClaimedOther;
    const isOutrankedLive =
      liveInspection.earlierClaimants.length > 0 ||
      Boolean(liveInspection.shopClaimedOther) ||
      Boolean(liveInspection.shopMarkedTargetNotQueue1) ||
      Boolean(liveInspection.alreadyPaidByOther);

    if (isOutrankedLive) {
      minQueueNumber = Math.max(2, liveInspection.earlierClaimants.length + 1);
      if (firstEarlier) {
        await backfillEarlierIgClaimantIfMissing({
          igPostId,
          productCode: product.code,
          productTitle: product.title,
          productPrice: product.price,
          claimant: firstEarlier,
          allDbQueuesForPost: allPostQueues,
        });
        earlierIgCommenter = {
          username: firstEarlier.username || firstEarlier.igsid || "ลูกค้าคิว 1",
          text: firstEarlier.text || "F",
          note: liveInspection.shopClaimedOther
            ? `ร้านตอบ "${liveInspection.shopClaimedOther.replyText.slice(0, 35)}" แล้ว`
            : "เม้นต์ก่อนหน้าบนโพสต์ IG",
        };
      } else if (liveInspection.shopMarkedTargetNotQueue1) {
        earlierIgCommenter = {
          username: "คิว 1 บนโพสต์ IG",
          text: liveInspection.shopMarkedTargetNotQueue1.replyText,
          note: "ร้านระบุคิวไว้ใต้โพสต์แล้ว",
        };
      } else if (liveInspection.alreadyPaidByOther) {
        earlierIgCommenter = {
          username:
            liveInspection.alreadyPaidByOther.username ||
            liveInspection.alreadyPaidByOther.igsid ||
            "ลูกค้าคิว 1",
          text: "โอนชำระแล้ว",
        };
      }
    }
  }

  // Fetch CC strike history + customer display name (`@handle (ชื่อ)`) in parallel!
  const [commenterCcStrikes, commenterProfile] = await Promise.all([
    getIgCommenterCcStrikes({
      commenterIgsid: fromId,
      commenterUsername: fromUsername,
    }).catch(() => 0),
    resolveCustomerDisplayProfile(fromId, fromUsername).catch(() => ({
      username: fromUsername,
      name: undefined,
    })),
  ]);
  const resolvedCommenterName = commenterProfile.name;

  // Atomically assign queue number in Supabase (pg_advisory_xact_lock prevents race conditions!)
  const enq = await enqueueIgCommentF({
    commentId,
    igPostId,
    productCode: product.code,
    productTitle: product.title,
    productPrice: product.price,
    commenterIgsid: fromId,
    commenterUsername: fromUsername,
    commenterName: resolvedCommenterName,
    commentText,
    ...(minQueueNumber > 1 ? { minQueueNumber } : {}),
  });

  // Race recovery: if Commenter #2's webhook finished first and silently backfilled Commenter #1 as Queue 1
  // (privateDmSent = false) within the last 2 minutes, let Commenter #1's own webhook send their Queue 1 DM!
  const isSilentBackfillRecovery =
    enq.duplicate &&
    enq.reason === "comment_id" &&
    Boolean(enq.row) &&
    enq.row!.queueNumber === 1 &&
    enq.row!.status === "queued" &&
    !enq.row!.privateDmSent &&
    !enq.row!.privateDmError &&
    Date.now() - Date.parse(enq.row!.createdAt) <= 120_000;

  if ((enq.duplicate && !isSilentBackfillRecovery) || !enq.row) {
    return { handled: false, action: enq.duplicate ? `duplicate_${enq.reason}` : "enqueue_failed" };
  }

  const qRow = enq.row;
  const qNum = qRow.queueNumber;

  if (qNum === 1) {
    // 1. Optional public comment reply (OFF by default to keep the IG account completely safe!)
    let pubRes: { ok: boolean; replyId?: string; error?: string } = { ok: false };
    if (settings.enablePublicCommentReply) {
      await humanSafeCommentDelay();
      const pubMsg = pickHumanSafeQueue1Reply(product.code);
      pubRes = await replyToIgComment(commentId, pubMsg);
    } else {
      // Gentle calm pacing (2.0s - 3.5s) before Private Reply DM
      await sleepMs(2000 + Math.floor(Math.random() * 1500));
    }

    // 2. Collect ALL active Queue 1 items this customer holds so multi-F orders show together!
    const activeForCustomer = await listIgCommentQueues({
      commenterIgsid: fromId || undefined,
      commenterUsername: fromUsername || undefined,
      onlyActive: true,
      limit: 30,
    }).catch(() => []);
    const customerQ1Items = activeForCustomer
      .filter((q) => q.status === "queued" && q.queueNumber === 1)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    if (!customerQ1Items.some((q) => q.commentId === qRow.commentId)) {
      customerQ1Items.push(qRow);
    }

    // 3. Per-user DM cooldown (45s): if customer F'd 2+ items within seconds, skip duplicate rapid DM ping!
    const userKey = fromId || fromUsername.toLowerCase();
    const lastDmAt = userKey ? recentUserPrivateDmAt.get(userKey) || 0 : 0;
    const withinRapidCooldown = Date.now() - lastDmAt < 45_000;

    let dmRes: { ok: boolean; error?: string } = { ok: true };
    if (!withinRapidCooldown) {
      if (settings.enablePublicCommentReply) await sleepMs(1500);
      const holdDmText = buildQueue1HoldPrivateDmText({
        latestQueue: qRow,
        allCustomerQueuedItems: customerQ1Items,
        shippingFee: settings.shippingFee,
      });
      dmRes = await sendIgPrivateReplyTextFromComment(commentId, holdDmText, entryAccountId);
      if (dmRes.ok && userKey) {
        recentUserPrivateDmAt.set(userKey, Date.now());
      }
    }

    // 4. Pre-seed DM session with ALL accumulated item codes!
    const allAccumCodes = Array.from(
      new Set(customerQ1Items.map((q) => q.productCode).filter(Boolean))
    );
    const allAccumPosts = Array.from(
      new Set(customerQ1Items.map((q) => q.igPostId).filter(Boolean))
    );
    if (fromId) {
      await upsertIgDmSession({
        senderIgsid: fromId,
        igHandle: fromUsername || undefined,
        itemCodes: allAccumCodes.length > 0 ? allAccumCodes : [product.code],
        activePostIds: allAccumPosts.length > 0 ? allAccumPosts : [igPostId],
      }).catch(() => {});
    }

    // 5. Persist reply/DM results
    await updateIgCommentQueue({
      commentId,
      ...(pubRes.replyId ? { publicReplyId: pubRes.replyId } : {}),
      privateDmSent: !withinRapidCooldown && dmRes.ok,
      privateDmError: !withinRapidCooldown && !dmRes.ok ? dmRes.error || "Private Reply failed" : "",
    }).catch(() => {});

    // 6. Notify Telegram Admin group (showing @handle (ชื่อ) + accumulated multi-F bundle!)
    const accAllPriced =
      customerQ1Items.length > 0 &&
      customerQ1Items.every((it) => typeof it.productPrice === "number" && it.productPrice > 0);
    const accSubtotal = accAllPriced
      ? customerQ1Items.reduce((sum, it) => sum + (it.productPrice ?? 0), 0)
      : null;

    await sendTelegramIgCommentQueueAlert({
      queueId: qRow.id,
      queueNumber: 1,
      productCode: product.code,
      productTitle: product.title,
      productPrice: product.price,
      shippingFee: settings.shippingFee,
      commenterUsername: fromUsername || fromId,
      commenterName: resolvedCommenterName,
      commentText,
      igPermalink: product.igPermalink,
      publicReplyPosted: settings.enablePublicCommentReply ? pubRes.ok : false,
      privateDmSent: dmRes.ok,
      privateDmError: dmRes.error,
      accumulatedCodes: allAccumCodes,
      accumulatedSubtotal: accSubtotal,
      ccStrikes: commenterCcStrikes,
    }).catch(() => {});

    recordWebhookLog({
      at: new Date().toISOString(),
      type: "comment",
      ref: product.code,
      senderId: fromUsername || fromId,
      ok: dmRes.ok || pubRes.ok,
      detail: `คิว 1 [${product.code}] @${fromUsername || fromId}${
        resolvedCommenterName ? ` (${resolvedCommenterName})` : ""
      } (สะสม ${customerQ1Items.length} ชิ้น) — เม้นต์ตอบ: ${
        settings.enablePublicCommentReply ? (pubRes.ok ? "สำเร็จ" : pubRes.error) : "ปิดไว้ (ปลอดภัย)"
      } · ทัก DM: ${withinRapidCooldown ? "เว้นจังหวะ (เพิ่งทักไป)" : dmRes.ok ? "แจ้งแล้ว" : dmRes.error}`,
    });

    return { handled: true, action: "queue_1_replied_and_hold_dmed" };
  }

  // Queue 2, 3, ...: Optional public reply (OFF by default!) + Telegram alert
  let pubRes: { ok: boolean; replyId?: string; error?: string } = { ok: false };
  if (settings.enablePublicCommentReply) {
    await humanSafeCommentDelay();
    const pubMsg = pickHumanSafeQueueNReply(qNum, product.code);
    pubRes = await replyToIgComment(commentId, pubMsg);
    if (pubRes.replyId) {
      await updateIgCommentQueue({
        commentId,
        publicReplyId: pubRes.replyId,
      }).catch(() => {});
    }
  }

  await sendTelegramIgCommentQueueAlert({
    queueId: qRow.id,
    queueNumber: qNum,
    productCode: product.code,
    productTitle: product.title,
    productPrice: product.price,
    shippingFee: settings.shippingFee,
    commenterUsername: fromUsername || fromId,
    commenterName: resolvedCommenterName,
    commentText,
    igPermalink: product.igPermalink,
    publicReplyPosted: settings.enablePublicCommentReply ? pubRes.ok : false,
    privateDmSent: false,
    ccStrikes: commenterCcStrikes,
    earlierIgCommenter,
  }).catch(() => {});

  recordWebhookLog({
    at: new Date().toISOString(),
    type: "comment",
    ref: product.code,
    senderId: fromUsername || fromId,
    ok: true,
    detail: `คิว ${qNum} [${product.code}] @${fromUsername || fromId}${
      earlierIgCommenter ? ` (พบคิว 1 ก่อนหน้าบน IG: @${earlierIgCommenter.username})` : ""
    } — เม้นต์ตอบ: ${
      settings.enablePublicCommentReply ? (pubRes.ok ? "สำเร็จ" : pubRes.error) : "ปิดไว้ (ปลอดภัย)"
    }`,
  });

  return { handled: true, action: `queue_${qNum}_queued` };
}

/**
 * Admin helper: promotes a Queue 2+ commenter by sending them the Tung Ngern Payment QR Card Image
 * via Meta Private Reply (using their original comment_id) or direct DM fallback!
 */
export async function sendPaymentDmToQueuedCommenter(
  queueRow: IgCommentQueueRecord
): Promise<{ ok: boolean; method: "private_reply" | "direct_dm" | "none"; error?: string }> {
  const [settings, savedCust] = await Promise.all([
    getIgBotSettings(),
    findCustomerByIgHandle(
      queueRow.commenterUsername || undefined,
      queueRow.commenterIgsid || undefined
    ).catch(() => null),
  ]);
  const savedAddressPreview = formatSavedAddressPreviewForCard(savedCust);
  const qrImageUrl = buildSignedIgQrCardUrl({
    code: queueRow.productCode || "ITEM",
    price: queueRow.productPrice,
    ship: settings.shippingFee,
    q: queueRow.queueNumber,
    title: queueRow.productTitle || queueRow.productCode || "",
    savedAddr: savedAddressPreview,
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
    savedAddressPreview,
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

/**
 * Combines ALL selected F-queue items for a single customer into 1 bundled total (single flat shipping fee!),
 * generates the multi-item Tung Ngern QR Card image, sends Summary + QR Image into their IG DM,
 * marks all selected queues as `confirmed`, and alerts Telegram!
 */
export async function confirmAndSendCustomerQueueBundle(params: {
  items: IgCommentQueueRecord[];
  triggeredBy: "customer" | "admin";
  overrideSenderIgsid?: string;
  overrideIgAccountId?: string;
  skipTelegramAlert?: boolean;
}): Promise<{
  ok: boolean;
  allDeleted?: boolean;
  blockedByEarlierQueue?: boolean;
  deletedCodes?: string[];
  outrankedItems?: Array<{ productCode: string; reasonText: string; firstHandle?: string }>;
  dmSent: boolean;
  qrSent: boolean;
  needsManualCopy?: boolean;
  summaryText: string;
  qrImageUrl: string;
  igHandle: string;
  customerName?: string;
  subtotal: number | null;
  grandTotal: number | null;
  itemCodes: string[];
  error?: string;
}> {
  const settings = await getIgBotSettings();
  const initialValid = params.items.filter((it) => it.status !== "cancelled");

  // TRIGGER 2A: Revalidate live IG comments before totaling & generating QR!
  // Any item whose comment was deleted is automatically excluded from the bill + triggers Queue 2 promotion!
  const reval = await revalidateQueueItemsAndAutoPromote(
    initialValid,
    params.overrideIgAccountId
  );
  const deletedCodes = reval.deletedItems.map((d) => d.productCode).filter(Boolean);

  const igHandle =
    initialValid.find((it) => it.commenterUsername)?.commenterUsername?.replace(/^@/, "") || "";
  const customerName =
    initialValid.find((it) => it.commenterName)?.commenterName || undefined;
  const igsid =
    params.overrideSenderIgsid?.trim() ||
    initialValid.find((it) => it.commenterIgsid)?.commenterIgsid?.trim() ||
    "";

  // Instant (~20ms) indexed Supabase lookup for returning customer's saved address
  const savedCustomerProfile =
    igHandle || igsid
      ? await findCustomerByIgHandle(igHandle || undefined, igsid || undefined).catch(() => null)
      : null;
  const savedAddressPreview = formatSavedAddressPreviewForCard(savedCustomerProfile);

  // TRIGGER 2B (DOUBLE-LOCK LIVE IG ORDER GUARD):
  // Before generating ANY QR payment card, verify against LIVE Instagram comments on each post that
  // NO other non-cancelled customer commented earlier, @sapapsupap.store didn't already give Queue 1 to
  // someone else, and (for customer self-confirm) the post isn't already marked SOLD!
  const validItems: IgCommentQueueRecord[] = [];
  const outrankedItems: Array<{ productCode: string; reasonText: string; firstHandle?: string }> = [];
  const postSnapshotCache = new Map<string, LiveIgPostSnapshot | null>();
  const postDbQueuesCache = new Map<string, IgCommentQueueRecord[]>();

  for (const item of reval.aliveItems) {
    if (!item.igPostId) {
      validItems.push(item);
      continue;
    }

    if (!postDbQueuesCache.has(item.igPostId)) {
      postDbQueuesCache.set(
        item.igPostId,
        await listIgPostAllQueues(item.igPostId).catch(() => [])
      );
    }
    if (!postSnapshotCache.has(item.igPostId)) {
      postSnapshotCache.set(
        item.igPostId,
        await fetchLiveIgPostSnapshot(item.igPostId, params.overrideIgAccountId)
      );
    }

    const allPostQueues = postDbQueuesCache.get(item.igPostId) ?? [];
    const liveInspection = await inspectLiveIgPostQueueState({
      igPostId: item.igPostId,
      targetCommentId: item.commentId,
      targetUsername: item.commenterUsername || igHandle,
      targetIgsid: item.commenterIgsid || igsid,
      allDbQueuesForPost: allPostQueues,
      entryAccountId: params.overrideIgAccountId,
      preFetchedSnapshot: postSnapshotCache.get(item.igPostId) ?? null,
    });

    if (!liveInspection.fetched) {
      validItems.push(item);
      continue;
    }

    const firstEarlier = liveInspection.earlierClaimants[0] || liveInspection.shopClaimedOther;
    const isSoldBlocked = params.triggeredBy === "customer" && liveInspection.liveCaptionSold;
    const isBlocked =
      liveInspection.earlierClaimants.length > 0 ||
      Boolean(liveInspection.shopClaimedOther) ||
      Boolean(liveInspection.shopMarkedTargetNotQueue1) ||
      Boolean(liveInspection.alreadyPaidByOther) ||
      isSoldBlocked;

    if (!isBlocked) {
      validItems.push(item);
      continue;
    }

    let reasonText = "มีลูกค้าท่านอื่นคอมเมนต์ก่อนหน้าบนโพสต์ IG แล้ว";
    let firstHandle: string | undefined;

    if (liveInspection.shopClaimedOther) {
      firstHandle = liveInspection.shopClaimedOther.username || liveInspection.shopClaimedOther.igsid;
      reasonText = `ร้านตอบรับสิทธิ์ให้ @${firstHandle} ("${liveInspection.shopClaimedOther.replyText.slice(
        0,
        35
      )}") บนโพสต์ IG แล้ว`;
    } else if (liveInspection.earlierClaimants.length > 0) {
      const e = liveInspection.earlierClaimants[0];
      firstHandle = e.username || e.igsid;
      reasonText = `พบ @${firstHandle} เม้นต์ก่อนหน้าบนโพสต์ IG ("${(e.text || "F").slice(0, 35)}")`;
    } else if (liveInspection.shopMarkedTargetNotQueue1) {
      reasonText = `ร้านตอบใต้โพสต์ระบุว่าเป็นคิวถัดไปแล้ว ("${liveInspection.shopMarkedTargetNotQueue1.replyText.slice(
        0,
        35
      )}")`;
    } else if (liveInspection.alreadyPaidByOther) {
      firstHandle =
        liveInspection.alreadyPaidByOther.username || liveInspection.alreadyPaidByOther.igsid;
      reasonText = `@${firstHandle} ชำระเงินรายการนี้ไปแล้ว`;
    } else if (isSoldBlocked) {
      reasonText = `โพสต์บน IG ระบุสถานะ SOLD แล้ว`;
    }

    // Demote this outranked row in Supabase so it NEVER triggers Queue 1 again + backfill true Commenter #1!
    const demotedQueueNum = Math.max(2, liveInspection.earlierClaimants.length + 1);
    await updateIgCommentQueue({
      id: item.id,
      queueNumber: demotedQueueNum,
      status: "queued",
      privateDmSent: false,
      privateDmError: `ระงับรวมยอด: ${reasonText}`,
    }).catch(() => {});

    if (firstEarlier) {
      await backfillEarlierIgClaimantIfMissing({
        igPostId: item.igPostId,
        productCode: item.productCode,
        productTitle: item.productTitle,
        productPrice: item.productPrice,
        claimant: firstEarlier,
        allDbQueuesForPost: allPostQueues,
      });
    }

    outrankedItems.push({
      productCode: item.productCode || "IG",
      reasonText,
      firstHandle,
    });
  }

  if (validItems.length === 0) {
    if (outrankedItems.length > 0) {
      const outrankedCodes = outrankedItems.map((o) => o.productCode).filter(Boolean);
      if (params.triggeredBy === "customer" && igsid) {
        await sendIgDmTextToIgsid(
          igsid,
          `ขออภัยครับ รายการ [${outrankedCodes.join(
            ", "
          )}] มีลูกค้าท่านอื่นคอมเมนต์ก่อนหน้าบนโพสต์ IG แล้ว (คุณอยู่คิวถัดไป) จึงยังไม่ได้ส่งยอดโอนให้นะครับ หากคิว 1 หลุดระบบจะแจ้งให้ทราบทันทีครับ 🙏`,
          params.overrideIgAccountId
        ).catch(() => {});
      }
      if (!params.skipTelegramAlert) {
        await sendTelegramIgQueueBlockedAlert({
          triggeredBy: params.triggeredBy,
          blockedHandle: igHandle || igsid,
          blockedName: customerName,
          blockedItems: outrankedItems.map((o) => ({
            productCode: o.productCode,
            reasonText: o.reasonText,
          })),
        }).catch(() => {});
      }
      recordWebhookLog({
        at: new Date().toISOString(),
        type: "dm_order",
        ref: outrankedCodes.join(",") || "BLOCKED",
        senderId: igHandle || igsid,
        ok: true,
        detail: `🛡️ ระงับการส่ง QR ให้ @${igHandle || igsid} — ${outrankedItems
          .map((o) => `[${o.productCode}] ${o.reasonText}`)
          .join(" ; ")}`,
      });
      return {
        ok: false,
        blockedByEarlierQueue: true,
        deletedCodes,
        outrankedItems,
        dmSent: false,
        qrSent: false,
        summaryText: "",
        qrImageUrl: "",
        igHandle,
        customerName,
        subtotal: null,
        grandTotal: null,
        itemCodes: [],
        error: `🛡️ ระงับการส่ง QR อัตโนมัติ เพราะตรวจพบคิวก่อนหน้าบนโพสต์ IG: ${outrankedItems
          .map((o) => `[${o.productCode}] ${o.reasonText}`)
          .join(" · ")}`,
      };
    }

    if (params.triggeredBy === "customer" && igsid) {
      await sendIgDmTextToIgsid(
        igsid,
        `ไม่พบรายการคิว 1 ที่ยังเปิดอยู่ครับ (คอมเมนต์ F อาจถูกลบออกไปแล้ว) หากสนใจตัวไหนสามารถไปเม้นต์ F ใหม่ใต้โพสต์ที่ยังว่างได้เลยครับ 🙏`,
        params.overrideIgAccountId
      ).catch(() => {});
    }
    return {
      ok: false,
      allDeleted: true,
      deletedCodes,
      outrankedItems,
      dmSent: false,
      qrSent: false,
      summaryText: "",
      qrImageUrl: "",
      igHandle,
      customerName,
      subtotal: null,
      grandTotal: null,
      itemCodes: [],
      error:
        deletedCodes.length > 0
          ? `ลูกค้าลบเม้นต์ F ไปแล้วทุกรายการ (${deletedCodes.join(", ")}) — ระบบตัดคิวและเลื่อนคิวถัดไปให้แล้วครับ`
          : "ไม่พบรายการคิวที่ยังเปิดอยู่",
    };
  }

  const sortedItems = [...validItems].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  const summaryBase = buildCustomerBundleSummaryText({
    items: sortedItems,
    shippingFee: settings.shippingFee,
    savedAddressPreview,
  });

  const extraNotes: string[] = [];
  if (deletedCodes.length > 0) {
    extraNotes.push(
      `(หมายเหตุ: ตัดรายการ ${deletedCodes.join(", ")} ออกเนื่องจากไม่พบคอมเมนต์ F บนโพสต์แล้ว)`
    );
  }
  if (outrankedItems.length > 0) {
    extraNotes.push(
      `(หมายเหตุ: ไม่รวมรายการ ${outrankedItems
        .map((o) => o.productCode)
        .join(", ")} เนื่องจากมีลูกค้าท่านอื่นคอมเมนต์ก่อนหน้าบนโพสต์ IG แล้ว)`
    );
  }
  const combinedNote = extraNotes.length > 0 ? `\n\n${extraNotes.join("\n")}` : "";
  const finalSummaryText = `${summaryBase.text}${combinedNote}`.slice(0, 950);

  const qrImageUrl = buildSignedIgQrCardUrl({
    code: summaryBase.codes.join(", ") || "ITEM",
    price: summaryBase.subtotal,
    ship: settings.shippingFee,
    q: sortedItems[0]?.queueNumber ?? 1,
    count: sortedItems.length,
    title: sortedItems.length === 1 ? sortedItems[0]?.productTitle : undefined,
    savedAddr: savedAddressPreview,
  });

  const summaryWithFallbackLink = buildCustomerBundleSummaryText({
    items: sortedItems,
    shippingFee: settings.shippingFee,
    qrImageUrl,
    includeQrLink: true,
    savedAddressPreview,
  });
  const finalFallbackSummaryText = `${summaryWithFallbackLink.text}${combinedNote}`.slice(0, 950);

  let dmSent = false;
  let qrSent = false;
  let dmError: string | undefined;

  // 1. Primary: Direct DM (always works when customer typed "ยืนยัน" or replied within 24h!)
  if (igsid) {
    const txtRes = await sendIgDmTextToIgsid(
      igsid,
      finalSummaryText,
      params.overrideIgAccountId
    );
    if (txtRes.ok) {
      dmSent = true;
      const imgRes = await sendIgImageToIgsid(igsid, qrImageUrl, params.overrideIgAccountId);
      if (imgRes.ok) {
        qrSent = true;
      } else {
        // Fallback: send clickable QR URL if image attachment failed
        await sendIgDmTextToIgsid(
          igsid,
          `📲 แตะเปิดรูป QR โอนเงิน: ${qrImageUrl}`,
          params.overrideIgAccountId
        ).catch(() => {});
      }
    } else {
      dmError = txtRes.outside24h
        ? "ลูกค้ายังไม่เคยพิมพ์ตอบในแชท (ติดกรอบ 24 ชม. ของ Meta)"
        : txtRes.error;
    }
  }

  // 2. Fallback (for Admin confirm): if Direct DM wasn't open yet, check if any item in the bundle
  //    hasn't used its 1 Meta Private Reply on `comment_id` (e.g. a promoted Queue 2!)
  if (!dmSent) {
    const unusedCommentRow = sortedItems.find((it) => !it.privateDmSent && it.commentId);
    if (unusedCommentRow) {
      const prRes = await sendIgPrivateReplyQrCardFromComment({
        commentId: unusedCommentRow.commentId,
        qrImageUrl,
        title: `รวมยอด ${sortedItems.length} ชิ้น${
          summaryBase.grandTotal ? ` · ฿${summaryBase.grandTotal.toLocaleString()}` : ""
        }`,
        subtitle: "สแกน QR โอนเงิน แล้วส่งสลิปพร้อมชื่อ-ที่อยู่-เบอร์โทรในแชทนี้ครับ",
        fallbackText: finalFallbackSummaryText,
        overrideIgAccountId: params.overrideIgAccountId,
      });
      if (prRes.ok) {
        dmSent = true;
        qrSent = prRes.deliveryMode === "image" || prRes.deliveryMode === "template";
        dmError = undefined;
      } else {
        dmError = prRes.error || dmError;
      }
    }
  }

  // 3. Persist confirmed status + sync ONLY alive combined item codes into ig_dm_order_sessions!
  await Promise.all(
    sortedItems.map((it) =>
      updateIgCommentQueue({
        id: it.id,
        status: "confirmed",
        ...(dmSent ? { privateDmSent: true, privateDmError: "" } : {}),
      }).catch(() => {})
    )
  );

  if (igsid && summaryBase.codes.length > 0) {
    await upsertIgDmSession({
      senderIgsid: igsid,
      igHandle: igHandle || undefined,
      itemCodes: summaryBase.codes,
      activePostIds: sortedItems.map((it) => it.igPostId).filter(Boolean),
      resetCodes: deletedCodes.length > 0 || outrankedItems.length > 0,
    }).catch(() => {});
  }

  // 4. Notify Telegram Admin Group (skipped when Telegram webhook replies directly!)
  if (!params.skipTelegramAlert) {
    await sendTelegramIgBundleConfirmedAlert({
      triggeredBy: params.triggeredBy,
      igHandle: igHandle || igsid,
      customerName,
      itemCodes: summaryBase.codes,
      subtotal: summaryBase.subtotal,
      shippingFee: settings.shippingFee,
      grandTotal: summaryBase.grandTotal,
      dmSent,
      qrSent,
      dmError,
      outrankedNotes: outrankedItems.map((o) => `[${o.productCode}] ${o.reasonText}`),
    }).catch(() => {});
  }

  recordWebhookLog({
    at: new Date().toISOString(),
    type: "dm_order",
    ref: summaryBase.codes.join(",") || "BUNDLE",
    senderId: igHandle || igsid,
    ok: dmSent,
    detail: `${
      params.triggeredBy === "customer" ? 'ลูกค้าพิมพ์ "ยืนยัน"' : "แอดมินกดยืนยันรวมยอด"
    } ${sortedItems.length} ชิ้น (${summaryBase.codes.join(", ")})${
      deletedCodes.length > 0 ? ` [ตัดตัวลบเม้นต์: ${deletedCodes.join(", ")}]` : ""
    }${
      outrankedItems.length > 0
        ? ` [ตัดคิวชนบน IG: ${outrankedItems.map((o) => o.productCode).join(", ")}]`
        : ""
    } — ส่งแชท+QR: ${
      dmSent ? (qrSent ? "สำเร็จครบ" : "ส่งข้อความแล้ว") : dmError || "ไม่สำเร็จ"
    }`,
  });

  return {
    ok: true,
    deletedCodes,
    outrankedItems,
    dmSent,
    qrSent,
    needsManualCopy: !dmSent,
    summaryText: finalFallbackSummaryText,
    qrImageUrl,
    igHandle,
    customerName,
    subtotal: summaryBase.subtotal,
    grandTotal: summaryBase.grandTotal,
    itemCodes: summaryBase.codes,
    error: dmSent ? undefined : dmError,
  };
}

/**
 * REQUEST 2: Admin Echo Confirmation inside Instagram DM!
 * When the human admin (@sapapsupap.store) replies "ยืนยัน" / "ยืนยันครับ" / "สรุปยอด" / "/cf" / "ส่ง qr"
 * inside a customer's IG DM chat, the bot automatically detects the echo, bundles ALL that customer's
 * active Queue 1 items, and sends the itemized total + multi-item Tung Ngern QR image into the chat!
 */
export async function handleAdminEchoDmWebhookEvent(
  event: IgDmWebhookEvent,
  entryAccountId?: string
): Promise<{ handled: boolean; action: string }> {
  if (!event.message?.is_echo) return { handled: false, action: "not_echo" };
  const text = event.message?.text?.trim() || "";
  const customerIgsid = event.recipient?.id?.trim() || "";
  if (!customerIgsid) return { handled: false, action: "no_recipient" };

  const cfg = getIgGraphCfg(entryAccountId);
  if (cfg && customerIgsid === cfg.igUserId) {
    return { handled: false, action: "ignored_self_recipient" };
  }

  // Auto-move orders to "4. จัดส่งแล้ว" whenever admin sends the shipped / LINE OPEN CHAT message directly in IG app!
  if (/จัดส่งให้แล้ว|โน้ต\s*LINE\s*OPEN\s*CHAT/i.test(text)) {
    const [profile, pulledOrders, dispatches] = await Promise.all([
      resolveCustomerDisplayProfile(customerIgsid).catch(() => ({
        username: undefined,
        name: undefined,
      })),
      listIgPulledOrders({ limit: 200, includeDismissed: false }).catch(() => []),
      listShippingDispatches(300).catch(() => []),
    ]);
    const handleLower = profile.username?.replace(/^@/, "").toLowerCase() || "";
    const shippedEntryIds = new Set(dispatches.map((d) => d.entryId));
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const isSameCustomer = (row: { igScopedId?: string; igHandle?: string }) =>
      Boolean(
        (row.igScopedId && row.igScopedId === customerIgsid) ||
          (handleLower && row.igHandle?.replace(/^@/, "").toLowerCase() === handleLower)
      );

    // Guard against Meta echoing back a shipped DM that our own web app just sent (within 3 minutes)
    const recentWebDispatch = dispatches.some((d) => {
      if (d.igDmStatus === "sent_in_ig_app") return false;
      if (!isSameCustomer(d)) return false;
      const dMs = Date.parse(d.shippedAt) || 0;
      return dMs > 0 && Math.abs(nowMs - dMs) <= 3 * 60 * 1000;
    });
    if (recentWebDispatch) {
      return { handled: false, action: "echo_from_recent_web_dispatch" };
    }

    // Track already-dispatched sorted item code sets for this customer to avoid duplicate dispatch rows
    const shippedCodeSets = new Set<string>();
    for (const d of dispatches) {
      if (!isSameCustomer(d)) continue;
      const codeKey = (d.itemCodes || [])
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean)
        .sort()
        .join(",");
      if (codeKey) shippedCodeSets.add(codeKey);
    }

    // If the shipped message names specific product code(s), only mark matching orders as shipped
    const echoedCodes = new Set(
      extractCodesFromText(text).map((c) => c.trim().toUpperCase())
    );

    const unshippedMatches = pulledOrders.filter((o) => {
      if (shippedEntryIds.has(o.id)) return false;
      if (!isSameCustomer(o)) return false;
      if (Date.parse(o.confirmedAt) > nowMs) return false;
      const normCodes = (o.itemCodes || [])
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      const codeKey = [...normCodes].sort().join(",");
      if (codeKey && shippedCodeSets.has(codeKey)) return false;
      if (echoedCodes.size > 0) {
        if (!normCodes.some((c) => echoedCodes.has(c))) return false;
      }
      return true;
    });

    if (unshippedMatches.length > 0) {
      await Promise.all(
        unshippedMatches.map((ord) =>
          upsertShippingDispatch({
            entryId: ord.id,
            source: "ig_dm",
            orderRef: ord.igHandle ? `@${ord.igHandle}` : "แชท IG",
            customerName: ord.customerName,
            phone: ord.phone,
            igHandle: ord.igHandle || profile.username,
            igDisplayName: ord.igDisplayName || profile.name,
            igScopedId: ord.igScopedId || customerIgsid,
            itemCodes: ord.itemCodes || [],
            igDmSent: true,
            igDmStatus: "sent_in_ig_app",
            messageText: text,
            deliveryStatus: "in_transit",
            shippedAt: nowIso,
          }).catch(() => {})
        )
      );
      return {
        handled: true,
        action: `auto_marked_shipped_${unshippedMatches.length}_orders`,
      };
    }
    return { handled: false, action: "echo_shipped_no_unshipped_order" };
  }

  if (!isAdminEchoConfirmTrigger(text)) {
    return { handled: false, action: "echo_not_confirm_cmd" };
  }

  const settings = await getIgBotSettings();
  if (!settings.enableAdminEchoConfirm) {
    return { handled: false, action: "echo_confirm_disabled" };
  }

  const profile = await resolveCustomerDisplayProfile(customerIgsid).catch(() => ({
    username: undefined,
    name: undefined,
  }));

  const activeQueues = await listIgCommentQueues({
    commenterIgsid: customerIgsid,
    commenterUsername: profile.username,
    onlyActive: true,
    limit: 30,
  }).catch(() => []);

  const targetItems = activeQueues.filter(
    (q) => q.status === "queued" && q.queueNumber === 1
  );
  if (targetItems.length === 0) {
    return { handled: false, action: "no_pending_q1_for_echo" };
  }

  await confirmAndSendCustomerQueueBundle({
    items: targetItems,
    triggeredBy: "admin",
    overrideSenderIgsid: customerIgsid,
    overrideIgAccountId: entryAccountId,
  });

  return { handled: true, action: `admin_echo_confirmed_${targetItems.length}_items` };
}

/**
 * REQUEST 3: 1-Hour Automatic Follow-Up Reminder for Unconfirmed Queue 1 CF Customers!
 * Checks Queue 1 customers whose LATEST F comment is >= 60 minutes old & still unconfirmed:
 *  1) First revalidates their IG comments live (cancels + promotes Queue 2 if deleted!).
 *  2) Sends ONE gentle polite DM asking if they'd like the shop to total up & send QR now.
 *  3) Marks `reminder_sent_at` so each customer is nudged AT MOST ONCE.
 *  4) Alerts Telegram with 1-tap Confirm / Cancel / Open Chat buttons!
 */
export async function runIdleQueue1HourReminders(): Promise<{
  ok: boolean;
  customersChecked: number;
  dmRemindedCount: number;
  telegramNotifiedCount: number;
  deletedCount: number;
}> {
  const settings = await getIgBotSettings();
  if (!settings.enable1hReminder) {
    return {
      ok: true,
      customersChecked: 0,
      dmRemindedCount: 0,
      telegramNotifiedCount: 0,
      deletedCount: 0,
    };
  }

  const dueRows = await listIgQueuesNeedingReminder().catch(() => []);
  if (dueRows.length === 0) {
    return {
      ok: true,
      customersChecked: 0,
      dmRemindedCount: 0,
      telegramNotifiedCount: 0,
      deletedCount: 0,
    };
  }

  // Group due Queue 1 items by customer
  const byCustomer = new Map<string, IgCommentQueueRecord[]>();
  for (const r of dueRows) {
    const key = r.commenterIgsid || r.commenterUsername.toLowerCase() || `q_${r.id}`;
    const arr = byCustomer.get(key) ?? [];
    arr.push(r);
    byCustomer.set(key, arr);
  }

  let dmRemindedCount = 0;
  let telegramNotifiedCount = 0;
  let deletedCount = 0;

  for (const [, custRows] of byCustomer.entries()) {
    // 1. Live comment check first — don't nudge people who deleted their F comment!
    const reval = await revalidateQueueItemsAndAutoPromote(custRows);
    deletedCount += reval.deletedItems.length;
    const alive = reval.aliveItems;
    if (alive.length === 0) continue;

    // 1.5 Double-check live IG DM & pulled orders BEFORE nudging — never nudge a customer who already paid!
    const payCheck = await recheckCustomerQueuePaymentLive(alive).catch(() => null);
    if (
      payCheck &&
      (payCheck.status === "paid_and_moved" ||
        payCheck.status === "already_in_shipping" ||
        payCheck.status === "slip_found_no_address")
    ) {
      continue;
    }

    // 2. Mark reminded immediately so concurrent calls never double-nudge
    await markIgQueuesReminded(alive.map((x) => x.id)).catch(() => {});

    const igsid = alive.find((x) => x.commenterIgsid)?.commenterIgsid || "";
    const handle = alive.find((x) => x.commenterUsername)?.commenterUsername?.replace(/^@/, "") || "";
    const displayName = alive.find((x) => x.commenterName)?.commenterName || undefined;
    const codes = alive.map((x) => x.productCode).filter(Boolean);
    const allPriced = alive.every((x) => typeof x.productPrice === "number" && x.productPrice > 0);
    const subtotal = allPriced ? alive.reduce((s, x) => s + (x.productPrice ?? 0), 0) : null;

    const nudgeMsg = [
      `สวัสดีครับ สอบถามรายการ [${codes.join(", ")}] ที่จองคิว 1 ไว้ครับ 😊`,
      `ไม่ทราบว่ามีดูตัวอื่นเพิ่มอีกไหมครับ หรือให้แอดมินสรุปยอดส่งรูป QR โอนเงินให้เลยไหมครับ`,
      ``,
      `👉 หากต้องการรับเท่านี้ พิมพ์คำว่า "ยืนยัน" ส่งมาในแชทนี้ได้เลย บอทจะรวมยอดพร้อมส่งรูป QR ให้ทันทีครับ 🙏`,
      `SAPAPSUPAP.STORE`,
    ].join("\n");

    let dmSent = false;
    let dmError: string | undefined;
    if (igsid) {
      await sleepMs(1500); // gentle pacing
      const dmRes = await sendIgDmTextToIgsid(igsid, nudgeMsg);
      dmSent = dmRes.ok;
      dmError = dmRes.ok ? undefined : dmRes.error;
      if (dmSent) dmRemindedCount++;
    }

    await sendTelegramIg1HourReminderAlert({
      queueId: alive[0].id,
      igHandle: handle || igsid,
      customerName: displayName,
      itemCodes: codes,
      subtotal,
      shippingFee: settings.shippingFee,
      dmSent,
      dmError,
    }).catch(() => {});
    telegramNotifiedCount++;
  }

  return {
    ok: true,
    customersChecked: byCustomer.size,
    dmRemindedCount,
    telegramNotifiedCount,
    deletedCount,
  };
}

/**
 * 24-Hour Final Warning & 1-Hour Auto-Cancel Engine:
 * - Step A: Auto-cancels any Queue 1 (`queued`) or unpaid (`confirmed`) item whose
 *   `final_warning_sent_at` is >= 60 minutes ago (deletes IG comment / replies cancel,
 *   promotes Queue 2 -> Queue 1, sends polite notice to cancelled user & Telegram alert).
 * - Step B: Sends ONE polite final warning DM to any customer who is >= 24 hours idle
 *   without confirming or without sending slip, warning that if there is no reply/slip
 *   within 1 hour the queue will be automatically cancelled.
 */
export async function run24hFinalWarningAndAutoCancel(): Promise<{
  ok: boolean;
  warnedCustomers: number;
  warnedDmSent: number;
  autoCancelledItems: number;
  promotedCount: number;
  deletedCount: number;
}> {
  let warnedCustomers = 0;
  let warnedDmSent = 0;
  let autoCancelledItems = 0;
  let promotedCount = 0;
  let deletedCount = 0;

  // Step A: Auto-cancel overdue items (>= 1 hour after final warning)
  const overdueRows = await listIgQueuesOverdueAfterFinalWarning().catch(() => []);
  if (overdueRows.length > 0) {
    const overdueByCustomer = new Map<string, IgCommentQueueRecord[]>();
    for (const r of overdueRows) {
      const k = r.commenterIgsid || r.commenterUsername.toLowerCase() || `q_${r.id}`;
      const arr = overdueByCustomer.get(k) ?? [];
      arr.push(r);
      overdueByCustomer.set(k, arr);
    }

    for (const [, rows] of overdueByCustomer.entries()) {
      // Double-check live IG DM & pulled orders BEFORE auto-cancelling — never cancel someone who already sent a slip!
      const payCheck = await recheckCustomerQueuePaymentLive(rows).catch(() => null);
      if (
        payCheck &&
        (payCheck.status === "paid_and_moved" ||
          payCheck.status === "already_in_shipping" ||
          payCheck.status === "slip_found_no_address")
      ) {
        continue;
      }

      const cancelledCodes: string[] = [];
      for (const row of rows) {
        const outcome = await cancelQueueAndAutoPromoteNext({
          targetRow: row,
          cancelReason: "admin_cancelled",
          deleteOrReplyCancelOnIg: true,
        });
        if (outcome.ok) {
          autoCancelledItems++;
          cancelledCodes.push(row.productCode || "IG");
          if (outcome.promotedRow) promotedCount++;
        }
      }

      const igsid = rows.find((x) => x.commenterIgsid)?.commenterIgsid || "";
      if (igsid && cancelledCodes.length > 0) {
        await sleepMs(1200);
        await sendIgDmTextToIgsid(
          igsid,
          [
            `ขออนุญาตแจ้งยกเลิกคิวรายการ [${cancelledCodes.join(", ")}] แล้วนะครับ เนื่องจากครบกำหนด 1 ชั่วโมงหลังแจ้งเตือนครั้งสุดท้ายแล้วยังไม่ได้รับการยืนยัน/สลิปโอนเงิน`,
            `หากยังสนใจสามารถไปเม้นต์ F ใหม่ใต้โพสต์ที่ยังว่างได้เลยครับ ขอบคุณครับ 🙏`,
            `SAPAPSUPAP.STORE`,
          ].join("\n")
        ).catch(() => {});
      }
    }
  }

  // Step B: Send 24-hour final warning DM
  const dueWarnRows = await listIgQueuesNeedingFinalWarning().catch(() => []);
  if (dueWarnRows.length > 0) {
    const byCustomer = new Map<string, IgCommentQueueRecord[]>();
    for (const r of dueWarnRows) {
      const k = r.commenterIgsid || r.commenterUsername.toLowerCase() || `q_${r.id}`;
      const arr = byCustomer.get(k) ?? [];
      arr.push(r);
      byCustomer.set(k, arr);
    }

    for (const [, custRows] of byCustomer.entries()) {
      const reval = await revalidateQueueItemsAndAutoPromote(custRows);
      deletedCount += reval.deletedItems.length;
      const alive = reval.aliveItems;
      if (alive.length === 0) continue;

      // Double-check live IG DM & pulled orders BEFORE sending 24h final warning!
      const payCheck = await recheckCustomerQueuePaymentLive(alive).catch(() => null);
      if (
        payCheck &&
        (payCheck.status === "paid_and_moved" ||
          payCheck.status === "already_in_shipping" ||
          payCheck.status === "slip_found_no_address")
      ) {
        continue;
      }

      await markIgQueuesFinalWarned(alive.map((x) => x.id)).catch(() => {});

      const igsid = alive.find((x) => x.commenterIgsid)?.commenterIgsid || "";
      const handle =
        alive.find((x) => x.commenterUsername)?.commenterUsername?.replace(/^@/, "") || "";
      const displayName = alive.find((x) => x.commenterName)?.commenterName || undefined;
      const codes = Array.from(new Set(alive.map((x) => x.productCode).filter(Boolean)));
      const hasConfirmed = alive.some((x) => x.status === "confirmed");

      const finalWarningMsg = hasConfirmed
        ? [
            `⚠️ แจ้งเตือนครั้งสุดท้ายครับ — รายการ [${codes.join(", ")}] (ครบ 24 ชม. แล้วยังไม่พบสลิปโอนเงิน)`,
            `ไม่ทราบว่ายังรับรายการนี้อยู่ไหมครับ 🙏`,
            `รบกวนโอนส่งสลิปหรือตอบกลับยืนยันภายใน 1 ชั่วโมงนะครับ หากเกิน 1 ชั่วโมงขออนุญาตยกเลิกคิวและให้สิทธิ์คิวถัดไปครับ`,
            `SAPAPSUPAP.STORE`,
          ].join("\n")
        : [
            `⚠️ แจ้งเตือนครั้งสุดท้ายครับ — รายการ [${codes.join(", ")}] (ครบ 24 ชม. แล้วยังไม่ได้กดยืนยัน)`,
            `ไม่ทราบว่ายังรับรายการนี้อยู่ไหมครับ 🙏`,
            `หากต้องการรับ พิมพ์ "ยืนยัน" หรือส่งสลิปภายใน 1 ชั่วโมงนะครับ หากเกิน 1 ชั่วโมงขออนุญาตยกเลิกคิวและให้สิทธิ์คิวถัดไปครับ`,
            `SAPAPSUPAP.STORE`,
          ].join("\n");

      let dmSent = false;
      let dmError: string | undefined;
      if (igsid) {
        await sleepMs(1500);
        const dmRes = await sendIgDmTextToIgsid(igsid, finalWarningMsg);
        dmSent = dmRes.ok;
        dmError = dmRes.ok ? undefined : dmRes.error;
        if (dmSent) warnedDmSent++;
      }

      await sendTelegramIg24hFinalWarningAlert({
        queueId: alive[0].id,
        igHandle: handle || igsid,
        customerName: displayName,
        itemCodes: codes,
        stage: hasConfirmed ? "awaiting_pay" : "f_pending",
        dmSent,
        dmError,
      }).catch(() => {});

      warnedCustomers++;
    }
  }

  return {
    ok: true,
    warnedCustomers,
    warnedDmSent,
    autoCancelledItems,
    promotedCount,
    deletedCount,
  };
}

/**
 * Throttled opportunistic runner (at most once every 10 minutes per warm instance)
 * so 1-hour idle Queue 1 reminders AND 24-hour final warnings / auto-cancels fire reliably!
 */
export async function maybeRunOpportunistic1hReminders(): Promise<void> {
  const now = Date.now();
  if (now - lastOpportunisticReminderRunMs < 10 * 60 * 1000) return;
  lastOpportunisticReminderRunMs = now;
  await runIdleQueue1HourReminders().catch((err) => {
    console.warn("[IG 1h Reminder] Opportunistic check warning:", err);
  });
  await run24hFinalWarningAndAutoCancel().catch((err) => {
    console.warn("[IG 24h Warning] Opportunistic check warning:", err);
  });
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

async function scanRecentDmThreadCodes(
  senderIgsid: string,
  igHandle?: string,
  options?: { excludeSlipUrl?: string; lookbackDays?: number }
): Promise<string[]> {
  const cfg = getIgGraphCfg();
  if (!cfg || (!senderIgsid && !igHandle)) return [];
  try {
    // List latest 35 IG conversations and match EXACT participant by IGSID or @username
    // (Avoids Meta's ?user_id= quirk that can return an unrelated conversation!)
    const convRes = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        cfg.igUserId
      )}/conversations?platform=instagram&fields=id,updated_time,participants&limit=35&access_token=${encodeURIComponent(
        cfg.token
      )}`,
      { cache: "no-store", signal: AbortSignal.timeout(6500) }
    );
    if (!convRes.ok) return [];
    const convJson = (await convRes.json()) as {
      data?: Array<{
        id?: string;
        participants?: { data?: Array<{ id?: string; username?: string }> };
      }>;
    };
    const targetHandleLower = igHandle?.trim().replace(/^@/, "").toLowerCase() || "";
    const matchedConv = (convJson.data ?? []).find((c) =>
      (c.participants?.data ?? []).some(
        (p) =>
          (senderIgsid && p.id === senderIgsid) ||
          (targetHandleLower &&
            p.username?.replace(/^@/, "").toLowerCase() === targetHandleLower)
      )
    );
    const convId = matchedConv?.id;
    if (!convId) return [];

    const lookbackMs = Math.max(1, Math.min(options?.lookbackDays ?? 7, 45)) * 24 * 60 * 60 * 1000;
    const msgLimit = (options?.lookbackDays ?? 7) > 10 ? 40 : 25;
    const msgRes = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        convId
      )}/messages?fields=id,message,created_time,from,shares,attachments&limit=${msgLimit}&access_token=${encodeURIComponent(
        cfg.token
      )}`,
      { cache: "no-store", signal: AbortSignal.timeout(8000) }
    );
    if (!msgRes.ok) return [];
    const msgJson = (await msgRes.json()) as {
      data?: Array<{
        message?: string;
        created_time?: string;
        from?: { id?: string; username?: string };
        shares?: { data?: Array<{ name?: string; description?: string; link?: string }> };
        attachments?: {
          data?: Array<{
            name?: string;
            mime_type?: string;
            file_url?: string;
            image_data?: { url?: string; width?: number; height?: number };
            generic_template?: { title?: string; subtitle?: string };
          }>;
        };
      }>;
    };

    const cutoff = Date.now() - lookbackMs;
    const found = new Set<string>();
    const igUrlTexts: string[] = [];
    const ownerImageUrls: string[] = [];
    const customerImageUrls: string[] = [];
    const seenImgUrls = new Set<string>();
    const excludeSlip = options?.excludeSlipUrl?.trim() || "";
    const excludeSlipAssetId = excludeSlip.match(/asset_id=(\d+)/)?.[1] || "";

    const isExcludedSlipUrl = (u: string) => {
      if (!excludeSlip) return false;
      if (u === excludeSlip) return true;
      if (excludeSlipAssetId) {
        const aid = u.match(/asset_id=(\d+)/)?.[1];
        if (aid && aid === excludeSlipAssetId) return true;
      }
      return false;
    };

    const ownerImages: Array<{ url: string; width?: number; height?: number }> = [];
    const customerImages: Array<{ url: string; width?: number; height?: number }> = [];

    for (const m of msgJson.data ?? []) {
      const ts = m.created_time ? new Date(m.created_time).getTime() : 0;
      if (ts > 0 && ts < cutoff) continue;
      if (
        m.message &&
        (/จัดส่งให้แล้ว/.test(m.message) ||
          /ได้รับยอดโอนเรียบร้อย/.test(m.message))
      ) {
        break; // stop at previous shipment OR previous auto-summarized order!
      }
      const isFromOwner = Boolean(
        (m.from?.id && m.from.id === cfg.igUserId) ||
          (m.from?.username && m.from.username.replace(/^@/, "").toLowerCase() === cfg.ownerHandle)
      );
      const texts = [
        m.message || "",
        ...(m.shares?.data ?? []).flatMap((s) => [s.name || "", s.description || "", s.link || ""]),
        ...(m.attachments?.data ?? []).flatMap((a) => [
          a.name || "",
          a.file_url || "",
          a.generic_template?.title || "",
          a.generic_template?.subtitle || "",
        ]),
      ];
      for (const t of texts) {
        for (const c of extractCodesFromText(t)) found.add(c);
        if (t.includes("instagram.com/")) igUrlTexts.push(t);
      }

      // Collect image attachments (IG post screenshots OR cropped product photos!)
      for (const a of m.attachments?.data ?? []) {
        const imgUrl = a.image_data?.url?.trim();
        if (!imgUrl || isExcludedSlipUrl(imgUrl) || seenImgUrls.has(imgUrl)) continue;
        seenImgUrls.add(imgUrl);
        const item = {
          url: imgUrl,
          width: a.image_data?.width,
          height: a.image_data?.height,
        };
        if (isFromOwner) ownerImages.push(item);
        else customerImages.push(item);
      }
    }

    // Resolve any shared IG post/share URLs (e.g. https://www.instagram.com/share/OqVn4V52O -> L241.4!)
    if (igUrlTexts.length > 0) {
      const resolvedUrlCodes = await resolveProductCodesFromIgUrls(igUrlTexts.join(" "));
      for (const c of resolvedUrlCodes) found.add(c);
    }

    // Fallback 1: OCR via Gemini Vision on IG post screenshots (e.g. sapapsupap.store L213.15 ...)
    // Fallback 2: If OCR still returns nothing (e.g. customer sent a cropped garment photo with NO text!),
    //             run high-confidence visual product matching (>= 88%) against catalog_products!
    if (found.size === 0) {
      const candidates = [
        ...customerImages.slice(0, 7),
        ...ownerImages.slice(0, 4),
      ].slice(0, 10);
      if (candidates.length > 0) {
        const downloaded: Array<{ buf: Buffer; width?: number; height?: number }> = [];
        const dlRes = await Promise.all(
          candidates.map(async (c) => ({
            buf: await downloadImageBuffer(c.url),
            width: c.width,
            height: c.height,
          }))
        );
        for (const d of dlRes) {
          if (d.buf) downloaded.push({ buf: d.buf, width: d.width, height: d.height });
        }

        if (downloaded.length > 0) {
          const ocrCodes = await extractProductCodesFromImages(downloaded.map((d) => d.buf)).catch(
            () => []
          );
          for (const c of ocrCodes) found.add(c);
        }

        // Visual matching fallback for cropped garment photos (e.g. 4:5 IG photos, never tall bank slips!)
        if (found.size === 0 && downloaded.length > 0) {
          const productPhotoCandidates = downloaded
            .filter((d) => {
              if (!d.width || !d.height) return true;
              const ratio = d.height / Math.max(1, d.width);
              return ratio >= 0.65 && ratio <= 1.55;
            })
            .slice(0, 2);

          if (productPhotoCandidates.length > 0) {
            const catalog = await getCachedCatalogFromDb().catch(() => null);
            if (catalog?.products?.length) {
              for (const cand of productPhotoCandidates) {
                const vs = await visualSearchUnsoldProducts({
                  photoBuffer: cand.buf,
                  catalogProducts: catalog.products,
                }).catch(() => null);
                const top = vs?.matches?.[0];
                if (top && top.stage === "vision_reranked" && top.confidence >= 88 && top.product?.code) {
                  found.add(top.product.code.toUpperCase());
                }
              }
            }
          }
        }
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

interface DetectedDmSlipMeta {
  url: string;
  transRef: string;
  bankName: string;
  amount: number | null;
  dateRaw?: string;
  recipientName?: string;
}

/**
 * Verifies whether an image buffer is a genuine Thai Bank transfer e-Slip.
 * Primary: Bank of Thailand Mini-QR + CRC verification.
 * Fallback (when `allowAiFallback` is true, e.g. customer has an active awaiting-payment order
 * or Admin clicks "ตรวจสอบอีกครั้ง"): Gemini AI Vision fallback for cropped/low-res slips.
 */
async function detectSlipFromImageBuffer(
  buf: Buffer,
  url: string,
  options?: { allowAiFallback?: boolean }
): Promise<DetectedDmSlipMeta | null> {
  const qrRes = await detectThaiBankSlipMiniQr(buf);
  if (qrRes.isSlip && qrRes.parsed?.transRef) {
    const aiInfo = await extractSlipInfoWithAiVision(buf, 0).catch(() => null);
    return {
      url,
      transRef: qrRes.parsed.transRef,
      bankName:
        qrRes.parsed.sendingBankName ||
        aiInfo?.senderBank ||
        `ธนาคารรหัส ${qrRes.parsed.sendingBankCode || "-"}`,
      amount: aiInfo?.amountBaht ? Math.round(aiInfo.amountBaht) : null,
      dateRaw: aiInfo?.transferDateRaw || undefined,
      recipientName: aiInfo?.recipientName || undefined,
    };
  }

  if (options?.allowAiFallback) {
    const aiInfo = await extractSlipInfoWithAiVision(buf, 0).catch(() => null);
    if (
      aiInfo &&
      aiInfo.isThaiBankSlip &&
      typeof aiInfo.amountBaht === "number" &&
      aiInfo.amountBaht > 0 &&
      aiInfo.confidence >= 65 &&
      !aiInfo.suspiciousEditSignals
    ) {
      const hashRef = `AI_${crypto.createHash("sha256").update(buf).digest("hex").slice(0, 14)}`;
      return {
        url,
        transRef: aiInfo.refCode?.trim() || hashRef,
        bankName: aiInfo.senderBank || "สลิปโอนเงินธนาคาร",
        amount: Math.round(aiInfo.amountBaht),
        dateRaw: aiInfo.transferDateRaw || undefined,
        recipientName: aiInfo.recipientName || undefined,
      };
    }
  }

  return null;
}

/**
 * Scans a specific customer's live IG DM conversation (last 25 messages) to find:
 * - any recent bank slip (even if customer sent other text/stickers before or after!)
 * - any recent Thai shipping address (even split across multiple bubbles!)
 * - product codes from messages / shared posts
 */
async function scanCustomerRecentDmThreadForPayment(params: {
  senderIgsid?: string;
  igHandle?: string;
  sinceMs?: number;
  lookbackDays?: number;
  limitMsgs?: number;
}): Promise<{
  foundConversation: boolean;
  codes: string[];
  latestSlip: (DetectedDmSlipMeta & { buffer: Buffer }) | null;
  latestAddress: {
    name: string;
    phone: string;
    address: string;
    postalCode?: string;
  } | null;
}> {
  const cfg = getIgGraphCfg();
  if (!cfg || (!params.senderIgsid && !params.igHandle)) {
    return { foundConversation: false, codes: [], latestSlip: null, latestAddress: null };
  }

  try {
    const convRes = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        cfg.igUserId
      )}/conversations?platform=instagram&fields=id,updated_time,participants&limit=40&access_token=${encodeURIComponent(
        cfg.token
      )}`,
      { cache: "no-store", signal: AbortSignal.timeout(7000) }
    );
    if (!convRes.ok) {
      return { foundConversation: false, codes: [], latestSlip: null, latestAddress: null };
    }
    const convJson = (await convRes.json()) as {
      data?: Array<{
        id?: string;
        participants?: { data?: Array<{ id?: string; username?: string }> };
      }>;
    };
    const targetHandleLower = params.igHandle?.trim().replace(/^@/, "").toLowerCase() || "";
    const matchedConv = (convJson.data ?? []).find((c) =>
      (c.participants?.data ?? []).some(
        (p) =>
          (params.senderIgsid && p.id === params.senderIgsid) ||
          (targetHandleLower &&
            p.username?.replace(/^@/, "").toLowerCase() === targetHandleLower)
      )
    );
    const convId = matchedConv?.id;
    if (!convId) {
      return { foundConversation: false, codes: [], latestSlip: null, latestAddress: null };
    }

    const msgLimit = Math.min(Math.max(params.limitMsgs ?? 25, 10), 40);
    const msgRes = await fetch(
      `${cfg.baseHost}/${encodeURIComponent(
        convId
      )}/messages?fields=id,message,created_time,from,attachments,shares&limit=${msgLimit}&access_token=${encodeURIComponent(
        cfg.token
      )}`,
      { cache: "no-store", signal: AbortSignal.timeout(8500) }
    );
    if (!msgRes.ok) {
      return { foundConversation: true, codes: [], latestSlip: null, latestAddress: null };
    }
    const msgJson = (await msgRes.json()) as {
      data?: Array<{
        id?: string;
        message?: string;
        created_time?: string;
        from?: { id?: string; username?: string };
        attachments?: {
          data?: Array<{
            mime_type?: string;
            image_data?: { url?: string };
            file_url?: string;
          }>;
        };
        shares?: { data?: Array<{ name?: string; description?: string; link?: string }> };
      }>;
    };

    const fallbackLookbackMs = Math.max(2, Math.min(params.lookbackDays ?? 2, 45)) * 24 * 60 * 60 * 1000;
    const cutoffMs = params.sinceMs
      ? Math.max(params.sinceMs - 20 * 60 * 1000, Date.now() - 72 * 60 * 60 * 1000)
      : Date.now() - fallbackLookbackMs;
    const maxImgsToCheck = (params.lookbackDays ?? 2) >= 14 ? 6 : 4;

    const codeSet = new Set<string>();
    const igUrlTexts: string[] = [];
    const customerTextBubbles: string[] = [];
    let latestAddress: {
      name: string;
      phone: string;
      address: string;
      postalCode?: string;
    } | null = null;
    let latestSlip: (DetectedDmSlipMeta & { buffer: Buffer }) | null = null;
    let checkedImageCount = 0;

    for (const m of msgJson.data ?? []) {
      const ts = m.created_time ? Date.parse(normalizeIgIsoTimestamp(m.created_time)) : 0;
      if (m.message && /จัดส่งให้แล้ว/.test(m.message)) break;

      const isFromOwner =
        m.from?.id === cfg.igUserId ||
        m.from?.username?.replace(/^@/, "").toLowerCase() === cfg.ownerHandle;

      const allTexts = [
        m.message || "",
        ...(m.shares?.data ?? []).flatMap((s) => [s.name || "", s.description || "", s.link || ""]),
      ];
      for (const t of allTexts) {
        if (!t) continue;
        for (const c of extractCodesFromText(t)) codeSet.add(c);
        if (t.includes("instagram.com/")) igUrlTexts.push(t);
      }

      if (!isFromOwner && m.message?.trim()) {
        const msgTxt = m.message.trim();
        customerTextBubbles.push(msgTxt);
        if (!latestAddress) {
          const parsed = parseThaiShippingFromDmText(msgTxt);
          if (parsed) latestAddress = parsed;
        }
      }

      // Check customer image attachments sent after cutoff for a genuine transfer slip
      if (!isFromOwner && !latestSlip && checkedImageCount < maxImgsToCheck && (ts === 0 || ts >= cutoffMs)) {
        for (const att of m.attachments?.data ?? []) {
          const imgUrl = att.image_data?.url || att.file_url;
          if (!imgUrl) continue;
          checkedImageCount++;
          const buf = await downloadImageBuffer(imgUrl);
          if (!buf) continue;
          const slip = await detectSlipFromImageBuffer(buf, imgUrl, { allowAiFallback: true });
          if (slip) {
            latestSlip = { ...slip, buffer: buf };
            break;
          }
          if (checkedImageCount >= maxImgsToCheck) break;
        }
      }
    }

    // If address was split across 2 separate customer bubbles (address bubble + phone bubble), try combining them
    if (!latestAddress && customerTextBubbles.length >= 2) {
      const combined = [...customerTextBubbles].reverse().slice(-8).join("\n");
      const parsed = parseThaiShippingFromDmText(combined);
      if (parsed) latestAddress = parsed;
    }

    if (igUrlTexts.length > 0) {
      const resolvedUrlCodes = await resolveProductCodesFromIgUrls(igUrlTexts.join(" "));
      for (const c of resolvedUrlCodes) codeSet.add(c);
    }

    return {
      foundConversation: true,
      codes: Array.from(codeSet),
      latestSlip,
      latestAddress,
    };
  } catch {
    return { foundConversation: false, codes: [], latestSlip: null, latestAddress: null };
  }
}

/**
 * Shared finalizer for a confirmed paid IG DM order:
 * 1) Allocates sequential daily order #seq
 * 2) Sends warm Thank-You + Order Summary into customer's IG DM
 * 3) Saves into Supabase `ig_pulled_orders` (appears immediately in `3. โอนแล้ว · รอจัดส่ง`)
 * 4) Upserts customer profile into `customers` (when phone + address exist)
 * 5) Marks customer's `ig_comment_queues` as `paid` (clears immediately from `2. รอโอน`)
 * 6) Optionally sends Slip Photo + copyable `<pre>` Order Summary to Telegram Admin group
 */
async function finalizeIgDmOrderSummary(params: {
  senderIgsid: string;
  igHandle?: string;
  finalCodes: string[];
  shipName: string;
  shipPhone: string;
  shipAddress: string;
  shipPostal?: string;
  usedSavedAddress: boolean;
  slipTransRef?: string;
  slipBankName?: string;
  slipAmount?: number | null;
  slipDateRaw?: string;
  slipRecipientName?: string;
  slipUrl?: string;
  slipImageBuffer?: Buffer | null;
  sendCustomerDm?: boolean;
  sendTelegram?: boolean;
  entryAccountId?: string;
}): Promise<{
  seq: number;
  orderId: string;
  packingBlock: string;
  dmSentOk: boolean;
  dmError?: string;
}> {
  const nowIso = new Date().toISOString();
  const { bkkDate, seq } = await nextDailyIgOrderSeq();

  const shipName = params.shipName.trim() || "ลูกค้า IG";
  const shipPhone = params.shipPhone.trim();
  const shipAddress = params.shipAddress.trim();
  const shipPostal = (params.shipPostal || "").trim();
  const hasRealAddress = Boolean(shipAddress && shipAddress !== "(รอแอดมินเพิ่มที่อยู่จากแชท)");

  const addrLine = hasRealAddress
    ? shipPostal && !shipAddress.includes(shipPostal)
      ? `${shipAddress} ${shipPostal}.`
      : `${shipAddress}.`
    : "(รอแอดมินเพิ่มที่อยู่จากแชท)";

  const codesDisplay =
    params.finalCodes.length > 0 ? params.finalCodes.join(", ") : "(รอแอดมินระบุรหัส)";

  const packingBlock = [
    `${seq}.`,
    `ที่อยู่จัดส่ง:`,
    shipName,
    shipPhone ? `${addrLine}  ${shipPhone}` : addrLine,
    ``,
    codesDisplay,
  ].join("\n");

  const customerDmSummary = hasRealAddress
    ? [
        `ได้รับยอดโอนเรียบร้อย ขอบคุณมากเลยนะครับ 🙏🤎`,
        ``,
        `ที่อยู่จัดส่ง:`,
        shipName,
        shipPhone ? `${addrLine}  ${shipPhone}` : addrLine,
        ``,
        codesDisplay,
        ...(params.usedSavedAddress
          ? [
              ``,
              `📍 (ใช้ที่อยู่เดิมจากประวัติให้แล้ว — หากต้องการเปลี่ยนที่อยู่จัดส่ง พิมพ์ที่อยู่ใหม่ส่งมาได้เลยครับ)`,
            ]
          : []),
        ``,
        `รอแอดมินตรวจสอบยอดและจัดส่งแล้วจะแจ้งให้ทราบนะครับ 📩`,
        `_________________________`,
        `SAPAPSUPAP.STORE`,
        `สภาพสุภาพ.สโตร์`,
      ].join("\n")
    : [
        `ได้รับยอดโอนเรียบร้อย ขอบคุณมากเลยนะครับ 🙏🤎`,
        `รายการ: ${codesDisplay}`,
        ``,
        `รบกวนพิมพ์ ชื่อ-นามสกุล + ที่อยู่จัดส่ง + รหัสไปรษณีย์ + เบอร์โทร ส่งมาในแชทนี้เพื่อให้แอดมินจัดส่งนะครับ 📩`,
        `_________________________`,
        `SAPAPSUPAP.STORE`,
      ].join("\n");

  // 1. Send warm Thank-You + Order Summary into customer's IG DM
  let dmSendRes: { ok: boolean; error?: string } = { ok: false, error: "ไม่ได้เปิดส่งแชท" };
  if (params.sendCustomerDm !== false && params.senderIgsid) {
    dmSendRes = await sendIgDmTextToIgsid(
      params.senderIgsid,
      customerDmSummary,
      params.entryAccountId
    );
  }

  // 2. Look up garment thumbnails from Supabase catalog for /admin -> รอจัดส่ง
  const itemImages: Record<string, string> = {};
  if (params.finalCodes.length > 0) {
    const catalog = await getCachedCatalogFromDb().catch(() => null);
    if (catalog?.products) {
      for (const code of params.finalCodes) {
        const hit = catalog.products.find(
          (p) => p.code.toUpperCase() === code.toUpperCase()
        );
        if (hit?.imageUrl) itemImages[code] = hit.imageUrl;
      }
    }
  }

  const igProfile = await resolveCustomerDisplayProfile(
    params.senderIgsid || undefined,
    params.igHandle
  ).catch(() => ({
    username: params.igHandle,
    name: undefined,
  }));
  const resolvedIgDisplayName = igProfile.name;

  // 3. Save directly into Supabase ig_pulled_orders (shows up immediately in /admin -> 3. โอนแล้ว · รอจัดส่ง!)
  const suffix = (params.slipTransRef || `man${Date.now()}`).replace(/[^a-zA-Z0-9]/g, "").slice(-8);
  const stableOrderId = `ig_auto_${bkkDate}_${seq}_${suffix}`;
  await upsertIgPulledOrders([
    {
      id: stableOrderId,
      customerName: shipName,
      phone: shipPhone,
      address: hasRealAddress ? shipAddress : "(รอแอดมินเพิ่มที่อยู่จากแชท)",
      postalCode: shipPostal || undefined,
      igHandle: params.igHandle,
      igDisplayName: resolvedIgDisplayName,
      igScopedId: params.senderIgsid || undefined,
      itemCodes: params.finalCodes,
      itemImages,
      packingBlock,
      confirmedAt: nowIso,
    },
  ]).catch((err) => console.warn("[IG Auto] upsertIgPulledOrders warn:", err));

  // 4. Upsert customer profile into Supabase customers DB (only when real phone + address present)
  if (shipPhone && hasRealAddress) {
    await upsertCustomerProfile({
      phone: shipPhone,
      name: shipName,
      address: shipAddress,
      postalCode: shipPostal || undefined,
      igHandle: params.igHandle,
      igScopedId: params.senderIgsid || undefined,
      source: "ig_dm",
      incrementOrderCount: true,
      incrementItemCount: Math.max(1, params.finalCodes.length),
    }).catch(() => {});
  }

  // 5. Mark customer's F-comment queues as PAID (removes immediately from 2. รอโอน!)
  await markIgCommentQueuesPaid({
    commenterIgsid: params.senderIgsid || undefined,
    commenterUsername: params.igHandle || undefined,
  }).catch(() => {});

  // 6. Lock this slipRef as summarized & reset codes for customer's next order
  if (params.senderIgsid) {
    await upsertIgDmSession({
      senderIgsid: params.senderIgsid,
      igHandle: params.igHandle,
      itemCodes: [],
      activePostIds: [],
      resetCodes: true,
      lastOrderSeq: seq,
      lastSummarizedAt: nowIso,
      ...(params.slipTransRef ? { lastSummarizedSlipRef: params.slipTransRef } : {}),
    }).catch(() => {});
  }

  // 7. Send actual Slip Photo + Copyable Order Summary into Admin Telegram Group!
  if (params.sendTelegram !== false) {
    let slipBufForTelegram = params.slipImageBuffer || null;
    if (!slipBufForTelegram && params.slipUrl) {
      slipBufForTelegram = await downloadImageBuffer(params.slipUrl);
    }

    await sendTelegramIgDmAutoOrderAlert({
      orderSeq: seq,
      igHandle: params.igHandle,
      igDisplayName: resolvedIgDisplayName,
      customerName: shipName,
      phone: shipPhone,
      itemCodes: params.finalCodes,
      packingBlock,
      slipBankName: params.slipBankName,
      slipTransRef: params.slipTransRef,
      slipAmount: params.slipAmount,
      slipDateRaw: params.slipDateRaw,
      slipRecipientName: params.slipRecipientName,
      dmSentOk: dmSendRes.ok,
      dmError: dmSendRes.error,
      usedSavedAddress: params.usedSavedAddress,
      slipImageBuffer: slipBufForTelegram,
    }).catch(() => {});
  }

  recordWebhookLog({
    at: nowIso,
    type: "dm_order",
    ref: `#${seq} ${params.finalCodes.join(",") || "IG"}`,
    senderId: params.igHandle || params.senderIgsid,
    ok: dmSendRes.ok,
    detail: `สรุปออเดอร์ที่ #${seq} (${shipName} · ${codesDisplay}) ส่งแชทลูกค้า: ${
      dmSendRes.ok ? "สำเร็จ" : dmSendRes.error
    } + ย้ายไปหน้ารอจัดส่งแล้ว`,
  });

  return {
    seq,
    orderId: stableOrderId,
    packingBlock,
    dmSentOk: dmSendRes.ok,
    dmError: dmSendRes.error,
  };
}

/**
 * PART 1: Real-Time IG DM Slip + Address Auto-Summary Bot
 * - Returning customers (already in Supabase `customers`): sending ONLY a bank slip immediately
 *   sends warm Thank-You + Order Summary DM, moves them straight to `3. โอนแล้ว · รอจัดส่ง`,
 *   clears `2. รอโอน`, and alerts Telegram!
 * - If they then send a NEW shipping address within 45 minutes, automatically updates their
 *   latest `ig_pulled_orders` & `customers` record and confirms the new address in DM!
 * - Brand-new customers sending ONLY a slip receive an immediate thank-you + polite address request;
 *   as soon as they send their address, the order auto-finalizes!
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

  // Pre-load customer's active queues once (helps resolve handle fallback + enables AI slip fallback when awaiting payment)
  const activeQueues = await listIgCommentQueues({
    commenterIgsid: senderId,
    commenterUsername: igHandle,
    onlyActive: true,
    limit: 30,
  }).catch(() => []);

  if (!igHandle) {
    igHandle = activeQueues.find((q) => q.commenterUsername)?.commenterUsername?.replace(/^@/, "");
  }

  // ===== CHECK SELF-CONFIRM COMMAND ("ยืนยัน" / "สรุปยอด" / "แค่นี้") =====
  if (text && attachments.length === 0 && isCustomerConfirmBundleCommand(text)) {
    const eligibleQueued = activeQueues.filter(
      (q) => q.status === "queued" && q.queueNumber === 1
    );
    const fallbackConfirmed =
      eligibleQueued.length === 0
        ? activeQueues.filter(
            (q) =>
              q.status === "confirmed" &&
              Date.now() - new Date(q.updatedAt).getTime() <= 24 * 60 * 60 * 1000
          )
        : [];
    const targetBundle = eligibleQueued.length > 0 ? eligibleQueued : fallbackConfirmed;

    if (targetBundle.length > 0) {
      await confirmAndSendCustomerQueueBundle({
        items: targetBundle,
        triggeredBy: "customer",
        overrideSenderIgsid: senderId,
        overrideIgAccountId: entryAccountId,
      });
      return {
        handled: true,
        action: `customer_confirmed_bundle_${targetBundle.length}_items`,
      };
    }
  }

  const discoveredCodes = new Set<string>(extractCodesFromText(text));
  const discoveredPostIds = new Set<string>();
  const urlCandidates: string[] = [];
  if (text.includes("instagram.com/")) urlCandidates.push(text);

  // Check shared IG posts / reels inside attachments for product codes
  for (const att of attachments) {
    if (att.payload?.title) {
      for (const c of extractCodesFromText(att.payload.title)) discoveredCodes.add(c);
    }
    if (att.payload?.url) {
      for (const c of extractCodesFromText(att.payload.url)) discoveredCodes.add(c);
      if (att.payload.url.includes("instagram.com/")) urlCandidates.push(att.payload.url);
    }
    const mediaId = att.payload?.ig_post_media_id || att.payload?.reel_video_id;
    if (mediaId) {
      discoveredPostIds.add(mediaId);
      const prod = await resolveProductByIgPostId(mediaId);
      if (prod?.code) discoveredCodes.add(prod.code);
    }
  }

  if (urlCandidates.length > 0) {
    const resolvedFromUrls = await resolveProductCodesFromIgUrls(urlCandidates.join(" "));
    for (const c of resolvedFromUrls) discoveredCodes.add(c);
  }

  // Parse shipping address (supports single-message, split 2-bubble address->phone,
  // address-only new address override, AND returning customers who send ONLY a slip or type "ที่อยู่เดิม"!)
  let parsedShipping = text ? parseThaiShippingFromDmText(text) : null;
  let addressOnlyParsed: ReturnType<typeof isAddressOnlyText> = null;
  let partialAddressOnly: string | undefined;
  let usedSavedAddressFromDb = false;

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
    } else {
      addressOnlyParsed = isAddressOnlyText(text);
      if (addressOnlyParsed) {
        partialAddressOnly = addressOnlyParsed.address;
      } else if (
        (ADDRESS_PARTIAL_RE.test(text) || ADDRESS_SIGNAL_RE.test(text)) &&
        text.length >= 16 &&
        text.length <= 600 &&
        !THAI_PHONE_IN_TEXT_RE.test(text)
      ) {
        partialAddressOnly = text;
      }
    }
  }

  const saidNewAddressAfterSummary = Boolean(
    text &&
      text.length <= 120 &&
      NEW_ADDRESS_NOTE_RE.test(text) &&
      existingSession?.shippingAddress &&
      existingSession?.lastSummarizedAt &&
      Date.now() - Date.parse(existingSession.lastSummarizedAt) <= 48 * 60 * 60 * 1000
  );

  // Inspect image attachments for genuine Thai Bank e-Slips (BOT Mini-QR + AI Vision fallback when awaiting payment)
  const hasActiveAwaitingOrder = activeQueues.some(
    (q) => q.status === "confirmed" || (q.status === "queued" && q.queueNumber === 1)
  );
  let slipBufFromThisMsg: Buffer | null = null;
  let slipMeta: DetectedDmSlipMeta | null = null;

  for (const att of attachments) {
    if (att.type !== "image" || !att.payload?.url) continue;
    const buf = await downloadImageBuffer(att.payload.url);
    if (!buf) continue;
    const detected = await detectSlipFromImageBuffer(buf, att.payload.url, {
      allowAiFallback: hasActiveAwaitingOrder,
    });
    if (!detected) continue;

    slipBufFromThisMsg = buf;
    slipMeta = detected;
    break;
  }

  // RETURNING CUSTOMER AUTO-ADDRESS:
  // If customer sent a verified bank slip alone (without retyping address) OR explicitly said "ที่อยู่เดิม",
  // automatically look up their saved shipping profile in Supabase by ig_scoped_id or ig_handle!
  const saidSameAddress = Boolean(text && text.length <= 120 && SAME_ADDRESS_RE.test(text));
  if (!parsedShipping && (slipMeta || saidSameAddress)) {
    const existingAddrFresh =
      Boolean(
        existingSession?.shippingName &&
          existingSession?.shippingPhone &&
          existingSession?.shippingAddress &&
          existingSession?.addressReceivedAt
      ) &&
      Date.now() - Date.parse(existingSession!.addressReceivedAt!) <= 18 * 60 * 60 * 1000 &&
      (!existingSession?.lastSummarizedAt ||
        Date.parse(existingSession!.addressReceivedAt!) >
          Date.parse(existingSession.lastSummarizedAt));

    if (!existingAddrFresh) {
      const savedCustomer = await findCustomerByIgHandle(igHandle, senderId).catch(() => null);
      if (
        savedCustomer &&
        savedCustomer.name?.trim() &&
        savedCustomer.phone?.trim() &&
        savedCustomer.address?.trim() &&
        savedCustomer.address.trim().length >= 8
      ) {
        parsedShipping = {
          name: savedCustomer.name.trim(),
          phone: savedCustomer.phone.trim(),
          address: savedCustomer.address.replace(/\s*\/\s*$/, "").trim(),
          postalCode: savedCustomer.postalCode?.trim() || undefined,
        };
        usedSavedAddressFromDb = true;
      }
    }
  }

  // Only hit DB if we actually learned something relevant (code, address, or genuine slip)
  // — OR check if this is a shipped customer confirming parcel receipt / sending an unboxing/product photo!
  if (
    discoveredCodes.size === 0 &&
    discoveredPostIds.size === 0 &&
    !parsedShipping &&
    !partialAddressOnly &&
    !saidNewAddressAfterSummary &&
    !slipMeta
  ) {
    const hasReceiptText = Boolean(
      text &&
        text.length <= 160 &&
        PARCEL_RECEIVED_TEXT_RE.test(text) &&
        !PARCEL_ISSUE_REJECT_RE.test(text)
    );
    const hasNonSlipMedia =
      attachments.some((a) => a.type === "image" || a.type === "video") &&
      !QUESTION_OR_INQUIRY_RE.test(text) &&
      !PARCEL_ISSUE_REJECT_RE.test(text);

    if (hasReceiptText || hasNonSlipMedia) {
      const openDispatch = await findRecentInTransitDispatch({
        igScopedId: senderId,
        igHandle,
      }).catch(() => null);

      if (openDispatch) {
        const igProf = await resolveCustomerDisplayProfile(senderId, igHandle).catch(() => ({
          username: igHandle,
          name: undefined,
        }));
        const note = hasReceiptText
          ? "ลูกค้าแจ้งรับสินค้าทางแชท IG"
          : "ลูกค้าส่งรูปสินค้าทางแชท IG";

        await markDispatchDeliveryStatus({
          entryId: openDispatch.entryId,
          deliveryStatus: "received",
          receivedNote: note,
          reviewReplySent: true,
          igDisplayName: igProf.name,
        }).catch(() => {});

        let repliedReview = false;
        if (!openDispatch.reviewReplySent) {
          await sleepMs(2200);
          const replyRes = await sendIgDmTextToIgsid(
            senderId,
            REVIEW_FREE_SHIPPING_REPLY,
            entryAccountId
          );
          repliedReview = replyRes.ok;
        }

        recordWebhookLog({
          at: new Date().toISOString(),
          type: "dm_order",
          ref: openDispatch.itemCodes.join(",") || openDispatch.orderRef,
          senderId: igHandle || senderId,
          ok: true,
          detail: `${note} → อัปเดตสถานะในเว็บเป็น "ลูกค้ารับสินค้าแล้ว"${
            repliedReview ? " + ตอบกลับชวนรีวิวรับสิทธิ์ส่งฟรีแล้ว" : ""
          }`,
        });

        return { handled: true, action: "parcel_received_updated" };
      }
    }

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

  // ===== NEW ADDRESS OVERRIDE AFTER AUTO-SUMMARY (WITHIN 48 HOURS, WHILE UNDISPATCHED) =====
  // Accepts:
  // 1) A full new shipping block (name + address + phone), OR
  // 2) An address-only message (reuses name & phone from recent order / session), OR
  // 3) Explicit "ที่อยู่ใหม่" confirming a partial address just sent!
  const NEW_ADDR_WINDOW_MS = 48 * 60 * 60 * 1000;
  const newAddrCandidate: {
    name?: string;
    phone?: string;
    address: string;
    postalCode?: string;
  } | null =
    !hasFreshSlip && lastSumMs > 0 && nowMs - lastSumMs <= NEW_ADDR_WINDOW_MS
      ? parsedShipping && !usedSavedAddressFromDb
        ? {
            name: parsedShipping.name,
            phone: parsedShipping.phone,
            address: parsedShipping.address,
            postalCode: parsedShipping.postalCode,
          }
        : addressOnlyParsed
        ? {
            name: undefined,
            phone: addressOnlyParsed.phone,
            address: addressOnlyParsed.address,
            postalCode: addressOnlyParsed.postalCode,
          }
        : saidNewAddressAfterSummary && existingSession?.shippingAddress
        ? (() => {
            const p = isAddressOnlyText(existingSession.shippingAddress);
            return p ? { name: undefined, ...p } : null;
          })()
        : null
      : null;

  if (newAddrCandidate) {
    const [recentOrders, recentDispatches] = await Promise.all([
      listIgPulledOrders({ limit: 120, includeDismissed: false }).catch(() => []),
      listShippingDispatches(150).catch(() => []),
    ]);

    const handleLower = igHandle?.replace(/^@/, "").toLowerCase() || "";
    const matchingOrders = recentOrders.filter((o) => {
      if (nowMs - Date.parse(o.confirmedAt) > NEW_ADDR_WINDOW_MS) return false;
      const sameUser =
        (o.igScopedId && o.igScopedId === senderId) ||
        (handleLower && o.igHandle?.replace(/^@/, "").toLowerCase() === handleLower);
      if (!sameUser) return false;

      // Skip orders that have already been dispatched with shipping tracking
      const alreadyDispatched = recentDispatches.some((d) => {
        if (d.entryId === o.id) return true;
        const sameDispatchUser =
          Boolean(handleLower) &&
          d.igHandle?.replace(/^@/, "").toLowerCase() === handleLower;
        const shippedAfterOrder =
          Date.parse(d.shippedAt) >= Date.parse(o.confirmedAt) - 5 * 60 * 1000;
        return sameDispatchUser && shippedAfterOrder;
      });
      return !alreadyDispatched;
    });

    if (matchingOrders.length > 0) {
      // Pick the latest order (and also update any paired duplicate ig_auto / ig_bmV3 row from the same order session)
      const primaryOrder = matchingOrders[0];
      const primaryMs = Date.parse(primaryOrder.confirmedAt);
      const siblingOrders = matchingOrders.filter(
        (o) => Math.abs(Date.parse(o.confirmedAt) - primaryMs) <= 10 * 60 * 1000
      );

      const finalName =
        (newAddrCandidate.name || "").trim() ||
        primaryOrder.customerName ||
        existingSession?.shippingName ||
        igHandle ||
        "ลูกค้า IG";
      const finalPhone =
        (newAddrCandidate.phone || "").trim() ||
        primaryOrder.phone ||
        existingSession?.shippingPhone ||
        "";
      const finalAddress = newAddrCandidate.address.trim();
      const finalPostal = (newAddrCandidate.postalCode || "").trim();

      // Avoid sending a duplicate summary when customer sends "ที่อยู่ใหม่ครับ" right after the address bubble
      const prevAddrNorm = (primaryOrder.address || "").replace(/\s*\/\s*$/, "").replace(/\s+/g, " ").trim();
      const newAddrNorm = finalAddress.replace(/\s+/g, " ").trim();
      if (prevAddrNorm === newAddrNorm && !newAddrCandidate.name) {
        return { handled: true, action: "new_address_already_applied" };
      }

      const seq = updatedSession.lastOrderSeq || 1;
      const addrLine =
        finalPostal && !finalAddress.includes(finalPostal)
          ? `${finalAddress} ${finalPostal}.`
          : `${finalAddress}.`;
      const mergedCodes = Array.from(
        new Set(siblingOrders.flatMap((o) => o.itemCodes || []))
      );
      const codesDisplay =
        mergedCodes.length > 0 ? mergedCodes.join(", ") : "(รอแอดมินระบุรหัส)";
      const newPackingBlock = [
        `${seq}.`,
        `ที่อยู่จัดส่ง:`,
        finalName,
        finalPhone ? `${addrLine}  ${finalPhone}` : addrLine,
        ``,
        codesDisplay,
      ].join("\n");

      await Promise.all(
        siblingOrders.map((ord) =>
          patchIgPulledOrder(ord.id, {
            customerName: finalName,
            phone: finalPhone,
            address: finalAddress,
            postalCode: finalPostal,
            packingBlock: newPackingBlock,
          }).catch(() => {})
        )
      );

      if (finalPhone) {
        await upsertCustomerProfile({
          phone: finalPhone,
          name: finalName,
          address: finalAddress,
          postalCode: finalPostal || undefined,
          igHandle,
          igScopedId: senderId,
          source: "ig_dm",
        }).catch(() => {});
      }

      await upsertIgDmSession({
        senderIgsid: senderId,
        igHandle,
        shippingName: finalName,
        shippingPhone: finalPhone,
        shippingAddress: finalAddress,
        shippingPostalCode: finalPostal,
        lastSummarizedAt: nowIso,
      }).catch(() => {});

      await sendIgDmTextToIgsid(
        senderId,
        [
          `อัปเดตที่อยู่จัดส่งใหม่เรียบร้อยแล้วครับ 🙏🤎`,
          ``,
          `ที่อยู่จัดส่ง (ใหม่):`,
          finalName,
          finalPhone ? `${addrLine}  ${finalPhone}` : addrLine,
          ``,
          codesDisplay,
          ``,
          `รอแอดมินตรวจสอบยอดและจัดส่งแล้วจะแจ้งให้ทราบนะครับ 📩`,
          `_________________________`,
          `SAPAPSUPAP.STORE`,
          `สภาพสุภาพ.สโตร์`,
        ].join("\n"),
        entryAccountId
      ).catch(() => {});

      const igProf = await resolveCustomerDisplayProfile(senderId, igHandle).catch(() => ({
        username: igHandle,
        name: undefined,
      }));
      await sendTelegramIgAddressUpdatedAlert({
        orderSeq: seq,
        igHandle,
        igDisplayName: igProf.name,
        customerName: finalName,
        itemCodes: mergedCodes,
        packingBlock: newPackingBlock,
      }).catch(() => {});

      return { handled: true, action: `updated_recent_order_address_${seq}` };
    }
  }

  if (!hasFreshSlip || !hasFreshAddress) {
    // HELD-BAG ("ฝากถุง") RECOVERY:
    // If a customer just sent a complete shipping address (no slip in the 18h session yet),
    // check their unshipped IG DM thread back up to 30 days (stopping at previous "จัดส่งให้แล้ว")
    // for an earlier bank slip (e.g. paid & deposited days ago, now ready to ship!).
    if (!hasFreshSlip && hasFreshAddress && parsedShipping && !usedSavedAddressFromDb) {
      const heldThread = await scanCustomerRecentDmThreadForPayment({
        senderIgsid: senderId,
        igHandle,
        lookbackDays: 30,
        limitMsgs: 40,
      }).catch(() => null);

      const heldSlip = heldThread?.latestSlip;
      if (heldSlip && heldSlip.transRef && heldSlip.transRef !== updatedSession.lastSummarizedSlipRef) {
        const heldSuffix = heldSlip.transRef.replace(/[^a-zA-Z0-9]/g, "").slice(-8);
        const existingOrders = await listIgPulledOrders({
          limit: 120,
          includeDismissed: false,
        }).catch(() => []);
        const alreadyRecorded = existingOrders.some(
          (o) => heldSuffix.length >= 6 && o.id.endsWith(`_${heldSuffix}`)
        );

        const inflightHeldKey = `${senderId}:${heldSlip.transRef}`;
        if (!alreadyRecorded && !inFlightAutoSummaries.has(inflightHeldKey)) {
          inFlightAutoSummaries.add(inflightHeldKey);
          try {
            const heldCodes = new Set<string>([
              ...(updatedSession.itemCodes || []),
              ...(heldThread?.codes || []),
            ]);
            const qCutoffHeld = Date.now() - 30 * 24 * 60 * 60 * 1000;
            for (const q of activeQueues) {
              if (
                q.productCode &&
                (q.status === "confirmed" || (q.status === "queued" && q.queueNumber === 1)) &&
                new Date(q.createdAt).getTime() >= qCutoffHeld
              ) {
                heldCodes.add(q.productCode.toUpperCase());
              }
            }
            if (heldCodes.size === 0) {
              const ocrCodes = await scanRecentDmThreadCodes(senderId, igHandle, {
                excludeSlipUrl: heldSlip.url,
                lookbackDays: 30,
              });
              for (const c of ocrCodes) heldCodes.add(c);
            }

            const heldRes = await finalizeIgDmOrderSummary({
              senderIgsid: senderId,
              igHandle,
              finalCodes: Array.from(heldCodes),
              shipName: updatedSession.shippingName!,
              shipPhone: updatedSession.shippingPhone!,
              shipAddress: updatedSession.shippingAddress!,
              shipPostal: updatedSession.shippingPostalCode || "",
              usedSavedAddress: false,
              slipTransRef: heldSlip.transRef,
              slipBankName: heldSlip.bankName,
              slipAmount: heldSlip.amount,
              slipDateRaw: heldSlip.dateRaw,
              slipRecipientName: heldSlip.recipientName,
              slipUrl: heldSlip.url,
              slipImageBuffer: heldSlip.buffer,
              sendCustomerDm: true,
              sendTelegram: true,
              entryAccountId,
            });
            return { handled: true, action: `auto_summarized_held_order_${heldRes.seq}` };
          } finally {
            inFlightAutoSummaries.delete(inflightHeldKey);
          }
        }
      }
    }

    // Brand-new customer sent a verified slip alone (no saved address in DB yet) -> thank them & politely ask for address!
    if (slipMeta && !hasFreshAddress) {
      await sendIgDmTextToIgsid(
        senderId,
        [
          `ได้รับสลิปโอนเงินเรียบร้อย ขอบคุณมากเลยนะครับ 🙏🤎`,
          `รบกวนพิมพ์ ชื่อ-นามสกุล + ที่อยู่จัดส่ง + รหัสไปรษณีย์ + เบอร์โทร ส่งมาในแชทนี้เพื่อให้ระบบสรุปออเดอร์และจัดส่งได้เลยครับ 📩`,
        ].join("\n"),
        entryAccountId
      ).catch(() => {});
    }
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
    const qCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    for (const q of activeQueues) {
      if (
        q.productCode &&
        (q.status === "confirmed" || (q.status === "queued" && q.queueNumber === 1)) &&
        new Date(q.createdAt).getTime() >= qCutoff
      ) {
        codeSet.add(q.productCode.toUpperCase());
      }
    }

    // Resolve any shared IG post media IDs stored on the session (even if code wasn't directly in message text!)
    for (const postId of updatedSession.activePostIds || []) {
      const prod = await resolveProductByIgPostId(postId).catch(() => null);
      if (prod?.code) codeSet.add(prod.code.toUpperCase());
    }

    if (codeSet.size === 0) {
      const threadCodes = await scanRecentDmThreadCodes(senderId, igHandle, {
        excludeSlipUrl: updatedSession.slipUrl,
      });
      for (const c of threadCodes) codeSet.add(c);
    }

    const res = await finalizeIgDmOrderSummary({
      senderIgsid: senderId,
      igHandle,
      finalCodes: Array.from(codeSet),
      shipName: updatedSession.shippingName!,
      shipPhone: updatedSession.shippingPhone!,
      shipAddress: updatedSession.shippingAddress!,
      shipPostal: updatedSession.shippingPostalCode || "",
      usedSavedAddress: usedSavedAddressFromDb,
      slipTransRef: updatedSession.slipTransRef,
      slipBankName: updatedSession.slipBankName,
      slipAmount: updatedSession.slipAmount,
      slipDateRaw: updatedSession.slipDateRaw,
      slipRecipientName: slipMeta?.recipientName,
      slipUrl: updatedSession.slipUrl,
      slipImageBuffer: slipBufFromThisMsg,
      sendCustomerDm: true,
      sendTelegram: true,
      entryAccountId,
    });

    return { handled: true, action: `auto_summarized_order_${res.seq}` };
  } finally {
    inFlightAutoSummaries.delete(inflightKey);
  }
}

/**
 * Automatically reconciles any `confirmed` ig_comment_queues rows that ALREADY have a matching
 * active order in `ig_pulled_orders` (e.g. pulled via IG sync or manually confirmed in DM)
 * so customers never remain stuck in `2. รอโอน` after moving to `3. โอนแล้ว · รอจัดส่ง`!
 */
export async function reconcilePaidQueuesAgainstPulledOrders(
  queues: IgCommentQueueRecord[]
): Promise<IgCommentQueueRecord[]> {
  const confirmedRows = queues.filter((q) => q.status === "confirmed");
  if (confirmedRows.length === 0) return queues;

  const pulledOrders = await listIgPulledOrders({ limit: 120, includeDismissed: false }).catch(
    () => []
  );
  if (pulledOrders.length === 0) return queues;

  const reconciledIds = new Set<number>();

  for (const q of confirmedRows) {
    const qHandle = q.commenterUsername.replace(/^@/, "").toLowerCase();
    const qCode = q.productCode.trim().toUpperCase();
    const qCreatedMs = Date.parse(q.createdAt) || 0;

    const matchedOrder = pulledOrders.find((o) => {
      const sameUser =
        (Boolean(q.commenterIgsid) && o.igScopedId === q.commenterIgsid) ||
        (Boolean(qHandle) && o.igHandle?.replace(/^@/, "").toLowerCase() === qHandle);
      if (!sameUser) return false;

      const hasCode =
        Boolean(qCode) &&
        (o.itemCodes || []).some((c) => c.trim().toUpperCase() === qCode);
      const confirmedAfterQueue = Date.parse(o.confirmedAt) >= qCreatedMs - 10 * 60 * 1000;
      return hasCode || confirmedAfterQueue;
    });

    if (matchedOrder) {
      reconciledIds.add(q.id);
    }
  }

  if (reconciledIds.size === 0) return queues;

  await Promise.all(
    Array.from(reconciledIds).map((id) =>
      updateIgCommentQueue({ id, status: "paid" }).catch(() => {})
    )
  );

  return queues.map((q) => (reconciledIds.has(q.id) ? { ...q, status: "paid" } : q));
}

/**
 * Admin Button "ตรวจสอบอีกครั้ง" on `2. รอโอน`:
 * 1) Checks if customer is ALREADY in `ig_pulled_orders` -> clears stuck queue immediately.
 * 2) Checks `ig_dm_order_sessions` + LIVE IG DM conversation (last 25 msgs) for ANY bank slip
 *    (BOT Mini-QR + AI Vision fallback) and ANY address (chat OR saved Supabase `customers`).
 * 3) If slip + address found -> sends thank-you + order summary, moves to `3. โอนแล้ว · รอจัดส่ง`, clears `2. รอโอน`!
 * 4) If slip found without address -> returns slip details so Admin can enter address or mark paid in 1 tap!
 */
export async function recheckCustomerQueuePaymentLive(items: IgCommentQueueRecord[]): Promise<{
  ok: boolean;
  status: "already_in_shipping" | "paid_and_moved" | "slip_found_no_address" | "no_slip_found";
  message: string;
  orderSeq?: number;
  dmSent?: boolean;
  slipAmount?: number | null;
  slipBankName?: string;
  slipDateRaw?: string;
}> {
  const active = items.filter((it) => it.status !== "cancelled");
  if (active.length === 0) {
    return { ok: false, status: "no_slip_found", message: "ไม่พบรายการคิวที่รอโอน" };
  }

  const igsid = active.find((it) => it.commenterIgsid)?.commenterIgsid || "";
  const igHandle = active.find((it) => it.commenterUsername)?.commenterUsername?.replace(/^@/, "") || "";
  const codes = Array.from(new Set(active.map((it) => it.productCode.toUpperCase()).filter(Boolean)));
  const earliestMs = Math.min(...active.map((it) => Date.parse(it.createdAt) || Date.now()));

  // 1. Check if ALREADY in ig_pulled_orders
  const pulledOrders = await listIgPulledOrders({ limit: 120, includeDismissed: false }).catch(
    () => []
  );
  const existingPulled = pulledOrders.find((o) => {
    const sameUser =
      (Boolean(igsid) && o.igScopedId === igsid) ||
      (Boolean(igHandle) && o.igHandle?.replace(/^@/, "").toLowerCase() === igHandle.toLowerCase());
    if (!sameUser) return false;
    const overlapsCode = codes.some((c) =>
      (o.itemCodes || []).some((oc) => oc.trim().toUpperCase() === c)
    );
    return overlapsCode || Date.parse(o.confirmedAt) >= earliestMs - 10 * 60 * 1000;
  });

  if (existingPulled) {
    await Promise.all(
      active.map((it) => updateIgCommentQueue({ id: it.id, status: "paid" }).catch(() => {}))
    );
    return {
      ok: true,
      status: "already_in_shipping",
      message: `พบออเดอร์ของ @${igHandle || igsid} อยู่ในหน้า "3. โอนแล้ว · รอจัดส่ง" เรียบร้อยแล้ว — ย้ายออกจากหน้ารอโอนให้แล้วครับ`,
    };
  }

  // 2. Check existing DM session + scan LIVE IG DM conversation + saved customer DB in parallel
  const [session, liveThread, savedCustomer] = await Promise.all([
    igsid ? getIgDmSession(igsid).catch(() => null) : Promise.resolve(null),
    scanCustomerRecentDmThreadForPayment({
      senderIgsid: igsid || undefined,
      igHandle: igHandle || undefined,
      sinceMs: earliestMs,
    }),
    findCustomerByIgHandle(igHandle || undefined, igsid || undefined).catch(() => null),
  ]);

  // Determine slip (prefer live thread slip, else unsummarized session slip within 72h)
  const sessionSlipValid =
    Boolean(session?.slipTransRef) &&
    session?.slipTransRef !== session?.lastSummarizedSlipRef &&
    Boolean(session?.slipReceivedAt) &&
    Date.now() - Date.parse(session!.slipReceivedAt!) <= 72 * 60 * 60 * 1000;

  const slip = liveThread.latestSlip
    ? {
        url: liveThread.latestSlip.url,
        transRef: liveThread.latestSlip.transRef,
        bankName: liveThread.latestSlip.bankName,
        amount: liveThread.latestSlip.amount,
        dateRaw: liveThread.latestSlip.dateRaw,
        recipientName: liveThread.latestSlip.recipientName,
        buffer: liveThread.latestSlip.buffer,
      }
    : sessionSlipValid && session
    ? {
        url: session.slipUrl || "",
        transRef: session.slipTransRef!,
        bankName: session.slipBankName || "สลิปโอนเงิน",
        amount: session.slipAmount ?? null,
        dateRaw: session.slipDateRaw,
        recipientName: undefined,
        buffer: null as Buffer | null,
      }
    : null;

  if (!slip) {
    return {
      ok: true,
      status: "no_slip_found",
      message: liveThread.foundConversation
        ? `ตรวจสอบแชท IG ล่าสุดของ @${igHandle || igsid} แล้ว ยังไม่พบสลิปโอนเงินครับ (หากลูกค้าโอนแล้วสามารถกดปุ่ม "โอนแล้ว" เพื่อย้ายแบบแมนนวลได้เลย)`
        : `ไม่พบห้องแชทล่าสุดของ @${igHandle || igsid} ใน 40 แชทล่าสุด (หากลูกค้าโอนแล้วสามารถกดปุ่ม "โอนแล้ว" ได้เลย)`,
    };
  }

  // Determine address: live chat address -> session address -> saved DB customer address!
  let usedSavedAddress = false;
  let resolvedAddr = liveThread.latestAddress;

  if (
    !resolvedAddr &&
    session?.shippingName &&
    session?.shippingPhone &&
    session?.shippingAddress
  ) {
    resolvedAddr = {
      name: session.shippingName,
      phone: session.shippingPhone,
      address: session.shippingAddress,
      postalCode: session.shippingPostalCode,
    };
  }

  if (
    !resolvedAddr &&
    savedCustomer &&
    savedCustomer.name?.trim() &&
    savedCustomer.phone?.trim() &&
    savedCustomer.address?.trim() &&
    savedCustomer.address.trim().length >= 8
  ) {
    resolvedAddr = {
      name: savedCustomer.name.trim(),
      phone: savedCustomer.phone.trim(),
      address: savedCustomer.address.replace(/\s*\/\s*$/, "").trim(),
      postalCode: savedCustomer.postalCode?.trim() || undefined,
    };
    usedSavedAddress = true;
  }

  if (!resolvedAddr) {
    // Save detected slip to session so as soon as customer/admin provides address, it's ready
    if (igsid) {
      await upsertIgDmSession({
        senderIgsid: igsid,
        igHandle: igHandle || undefined,
        itemCodes: codes,
        slipUrl: slip.url,
        slipTransRef: slip.transRef,
        slipBankName: slip.bankName,
        slipAmount: slip.amount,
        slipDateRaw: slip.dateRaw || "",
        slipReceivedAt: new Date().toISOString(),
      }).catch(() => {});
    }
    return {
      ok: true,
      status: "slip_found_no_address",
      slipAmount: slip.amount,
      slipBankName: slip.bankName,
      slipDateRaw: slip.dateRaw,
      message: `พบสลิปโอน${slip.amount ? ` ฿${slip.amount.toLocaleString()}` : ""} (${
        slip.bankName
      }) แล้ว แต่ยังไม่พบที่อยู่ในแชทหรือฐานข้อมูล — ใส่ที่อยู่หรือกดยืนยัน "โอนแล้ว" ได้เลยครับ`,
    };
  }

  const finalCodes = Array.from(new Set([...codes, ...liveThread.codes]));
  const res = await finalizeIgDmOrderSummary({
    senderIgsid: igsid,
    igHandle: igHandle || undefined,
    finalCodes,
    shipName: resolvedAddr.name,
    shipPhone: resolvedAddr.phone,
    shipAddress: resolvedAddr.address,
    shipPostal: resolvedAddr.postalCode || "",
    usedSavedAddress,
    slipTransRef: slip.transRef,
    slipBankName: slip.bankName,
    slipAmount: slip.amount,
    slipDateRaw: slip.dateRaw,
    slipRecipientName: slip.recipientName,
    slipUrl: slip.url,
    slipImageBuffer: slip.buffer,
    sendCustomerDm: true,
    sendTelegram: true,
  });

  return {
    ok: true,
    status: "paid_and_moved",
    orderSeq: res.seq,
    dmSent: res.dmSentOk,
    slipAmount: slip.amount,
    slipBankName: slip.bankName,
    message: `ตรวจพบสลิป${slip.amount ? ` ฿${slip.amount.toLocaleString()}` : ""} (${
      slip.bankName
    }) ${
      usedSavedAddress ? "+ ดึงที่อยู่เดิมจากประวัติ" : "+ พบที่อยู่ในแชท"
    } → ย้ายเข้ารอจัดส่ง (#${res.seq}) แล้ว${
      res.dmSentOk ? " + ส่งแชทขอบคุณลูกค้าแล้ว" : ""
    }`,
  };
}

/**
 * Admin Button "โอนแล้ว" (Manual Mark Paid) on `2. รอโอน`:
 * Moves the customer's items directly to `3. โอนแล้ว · รอจัดส่ง` using either Admin-provided
 * address fields, saved Supabase customer address, or recent IG DM address, and optionally
 * sends the warm Thank-You + Order Summary DM!
 */
export async function markCustomerQueueManualPaid(params: {
  items: IgCommentQueueRecord[];
  customerName?: string;
  phone?: string;
  address?: string;
  postalCode?: string;
  sendThankYouDm?: boolean;
}): Promise<{
  ok: boolean;
  alreadyInShipping?: boolean;
  orderSeq?: number;
  dmSent: boolean;
  dmError?: string;
  usedSavedAddress: boolean;
  message: string;
}> {
  const active = params.items.filter((it) => it.status !== "cancelled");
  if (active.length === 0) {
    return {
      ok: false,
      dmSent: false,
      usedSavedAddress: false,
      message: "ไม่พบรายการคิวที่จะทำเครื่องหมายโอนแล้ว",
    };
  }

  const igsid = active.find((it) => it.commenterIgsid)?.commenterIgsid || "";
  const igHandle =
    active.find((it) => it.commenterUsername)?.commenterUsername?.replace(/^@/, "") || "";
  const igDisplayName = active.find((it) => it.commenterName)?.commenterName || "";
  const codes = Array.from(
    new Set(active.map((it) => it.productCode.toUpperCase()).filter(Boolean))
  );
  const earliestMs = Math.min(...active.map((it) => Date.parse(it.createdAt) || Date.now()));

  // Avoid creating a duplicate in `ig_pulled_orders` if already pulled!
  const pulledOrders = await listIgPulledOrders({ limit: 120, includeDismissed: false }).catch(
    () => []
  );
  const existingPulled = pulledOrders.find((o) => {
    const sameUser =
      (Boolean(igsid) && o.igScopedId === igsid) ||
      (Boolean(igHandle) && o.igHandle?.replace(/^@/, "").toLowerCase() === igHandle.toLowerCase());
    if (!sameUser) return false;
    const overlapsCode = codes.some((c) =>
      (o.itemCodes || []).some((oc) => oc.trim().toUpperCase() === c)
    );
    return overlapsCode || Date.parse(o.confirmedAt) >= earliestMs - 10 * 60 * 1000;
  });

  if (existingPulled) {
    await Promise.all(
      active.map((it) => updateIgCommentQueue({ id: it.id, status: "paid" }).catch(() => {}))
    );
    return {
      ok: true,
      alreadyInShipping: true,
      dmSent: false,
      usedSavedAddress: false,
      message: `ยืนยันโอนแล้ว — พบออเดอร์ของ @${igHandle || igsid} อยู่ในหน้ารอจัดส่งเรียบร้อยแล้ว`,
    };
  }

  // Resolve shipping info: Admin input -> saved DB customer -> session -> fallback placeholder
  const [savedCustomer, session] = await Promise.all([
    findCustomerByIgHandle(igHandle || undefined, igsid || undefined).catch(() => null),
    igsid ? getIgDmSession(igsid).catch(() => null) : Promise.resolve(null),
  ]);

  const adminName = params.customerName?.trim() || "";
  const adminPhone = params.phone?.trim() || "";
  const adminAddress = params.address?.trim() || "";
  const adminPostal = params.postalCode?.trim() || "";

  let usedSavedAddress = false;
  let shipName = adminName;
  let shipPhone = adminPhone;
  let shipAddress = adminAddress;
  let shipPostal = adminPostal;

  if (!shipAddress) {
    if (session?.shippingAddress && session?.shippingPhone && session?.shippingName) {
      shipName = shipName || session.shippingName;
      shipPhone = shipPhone || session.shippingPhone;
      shipAddress = session.shippingAddress;
      shipPostal = shipPostal || session.shippingPostalCode || "";
    } else if (savedCustomer && savedCustomer.address?.trim()) {
      shipName = shipName || savedCustomer.name?.trim() || igDisplayName || igHandle || "ลูกค้า IG";
      shipPhone = shipPhone || savedCustomer.phone?.trim() || "";
      shipAddress = savedCustomer.address.replace(/\s*\/\s*$/, "").trim();
      shipPostal = shipPostal || savedCustomer.postalCode?.trim() || "";
      usedSavedAddress = true;
    }
  } else if (savedCustomer && savedCustomer.address?.replace(/\s*\/\s*$/, "").trim() === shipAddress) {
    usedSavedAddress = true;
  }

  shipName = shipName || igDisplayName || (igHandle ? `@${igHandle}` : "ลูกค้า IG");

  const res = await finalizeIgDmOrderSummary({
    senderIgsid: igsid,
    igHandle: igHandle || undefined,
    finalCodes: codes,
    shipName,
    shipPhone,
    shipAddress: shipAddress || "(รอแอดมินเพิ่มที่อยู่จากแชท)",
    shipPostal,
    usedSavedAddress,
    slipTransRef: session?.slipTransRef || `MANUAL_${Date.now()}`,
    slipBankName: session?.slipBankName || "แอดมินยืนยันยอดโอนแล้ว",
    slipAmount: session?.slipAmount ?? null,
    slipDateRaw: session?.slipDateRaw,
    slipUrl: session?.slipUrl,
    sendCustomerDm: params.sendThankYouDm !== false,
    sendTelegram: false, // Admin manually clicked in /admin — no need to ping Telegram again
  });

  return {
    ok: true,
    orderSeq: res.seq,
    dmSent: res.dmSentOk,
    dmError: res.dmError,
    usedSavedAddress,
    message: `ยืนยันโอนแล้ว → ย้าย @${igHandle || igsid} (${codes.join(
      ", "
    )}) ไปหน้า "3. โอนแล้ว · รอจัดส่ง" (#${res.seq}) เรียบร้อย${
      params.sendThankYouDm !== false
        ? res.dmSentOk
          ? " + ส่งข้อความขอบคุณเข้าแชท IG แล้ว"
          : ` (ส่งแชทไม่สำเร็จ: ${res.dmError || "ติดกรอบ 24 ชม. Meta"})`
        : ""
    }`,
  };
}
