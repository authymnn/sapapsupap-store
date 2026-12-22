import crypto from "node:crypto";
import { after, NextResponse } from "next/server";
import {
  cancelQueueAndAutoPromoteNext,
  confirmAndSendCustomerQueueBundle,
  revalidateAllActiveCommentQueues,
  run24hFinalWarningAndAutoCancel,
  runIdleQueue1HourReminders,
  sendPaymentDmToQueuedCommenter,
} from "@/lib/ig-automation";
import {
  batchResolveIgDisplayNames,
  sendShippedNotificationToCustomerIgDm,
} from "@/lib/ig-customer-dm";
import { scanConfirmedIgDmOrdersForBatch } from "@/lib/ig-dm-importer";
import { generatePackingPhotoSheets, type PackingPhotoOrderInput } from "@/lib/packing-sheet";
import {
  answerTelegramCallbackQuery,
  downloadTelegramFileBuffer,
  editTelegramMessageReplyMarkup,
  formatHandleWithName,
  getTelegramWebhookSecret,
  replyTelegramHtmlMessage,
  replyTelegramPhotoBuffer,
  sendTelegramPackingPhotoSheets,
} from "@/lib/telegram";
import { extractWaybillsFromImageBuffer } from "@/lib/tracking-waybill-ai";
import {
  formatShopPackingLabel,
  getCachedCatalogFromDb,
  getIgBotSettings,
  listIgCommentQueues,
  listIgPulledOrders,
  listShippingDispatches,
  listWebOrders,
  normalizeThaiPhone,
  upsertIgPulledOrders,
  upsertShippingDispatch,
  type IgCommentQueueRecord,
  type ShippingDispatchRecord,
} from "@/lib/web-orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface TgMessage {
  message_id: number;
  text?: string;
  caption?: string;
  photo?: Array<{ file_id: string; width: number; height: number; file_size?: number }>;
  document?: { file_id: string; mime_type?: string; file_name?: string };
  chat?: { id?: number | string; type?: string };
  from?: { id?: number; is_bot?: boolean; username?: string; first_name?: string };
  reply_to_message?: {
    message_id?: number;
    text?: string;
    caption?: string;
  };
}

interface TgCallbackQuery {
  id: string;
  data?: string;
  from?: { id?: number; username?: string; first_name?: string };
  message?: TgMessage;
}

interface TgUpdate {
  update_id?: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function verifyTelegramSecret(headerVal: string | null): boolean {
  const expected = getTelegramWebhookSecret();
  if (!headerVal || headerVal.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(headerVal, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}

function extractHandleFromText(text: string): string | null {
  const matches = Array.from(text.matchAll(/@([a-zA-Z0-9._]{2,35})/g));
  for (const m of matches) {
    const h = m[1].toLowerCase();
    // Ignore our own bot/shop handles
    if (h === "sapapsupap_bot" || h === "authymnn_bot" || h === "sapapsupap.store") continue;
    return m[1];
  }
  return null;
}

function extractCodeFromText(text: string): string | null {
  const m = text.match(/\b(L\d{1,4}\.\d{1,3}|HAT\s*#?\d+)\b/i);
  return m ? m[1].toUpperCase().replace(/\s+/g, " ") : null;
}

function parseTelegramAdminCommand(rawText: string): {
  cmd:
    | "confirm"
    | "cancel"
    | "list_queues"
    | "check_deleted"
    | "pending_shipping"
    | "remind_idle"
    | null;
  argHandle?: string;
  argCode?: string;
  argHours?: number;
} {
  const cleaned = String(rawText || "")
    .trim()
    .replace(/@sapapsupap_bot\b/gi, "")
    .trim();
  if (!cleaned) return { cmd: null };

  const tokens = cleaned.split(/\s+/);
  const first = tokens[0].toLowerCase();
  const rest = tokens.slice(1).join(" ").trim();

  if (
    /^(?:\/?(?:ยืนยัน|cf|confirm|ok|คอนเฟิร์ม|ส่งqr|ส่งคิวอาร์))$/.test(first) ||
    /^\/?ยืนยัน\s*(?:ครับ|ค่ะ|เลย)?$/i.test(cleaned)
  ) {
    return {
      cmd: "confirm",
      argHandle: extractHandleFromText(rest) || undefined,
      argCode: extractCodeFromText(rest) || undefined,
    };
  }

  if (/^(?:\/?(?:ยกเลิก|cc|cancel|ตัดคิว))$/.test(first)) {
    return {
      cmd: "cancel",
      argHandle: extractHandleFromText(rest) || undefined,
      argCode: extractCodeFromText(rest) || undefined,
    };
  }

  if (/^\/(?:คิว|queues|q)$/i.test(first)) {
    return { cmd: "list_queues" };
  }

  if (/^\/(?:เช็กเม้นต์|เช็คเม้นต์|check|revalidate)$/i.test(first)) {
    return { cmd: "check_deleted" };
  }

  if (/^\/(?:remind|จี้คิว|ทวงคิว|จี้ถาม)$/i.test(first)) {
    return { cmd: "remind_idle" };
  }

  if (/^\/(?:pending|รอส่ง|รอจัดส่ง|โอนแล้ว|ออเดอร์|orders|shipping|ship)$/i.test(first)) {
    const hrsMatch = rest.match(/(\d{1,3})/);
    const hrs = hrsMatch ? Math.max(6, Math.min(Number(hrsMatch[1]), 168)) : undefined;
    return { cmd: "pending_shipping", argHours: hrs };
  }

  return { cmd: null };
}

interface PendingOrderItem {
  id: string;
  source: "web" | "ig_dm";
  orderRef: string;
  customerName: string;
  phone: string;
  igHandle?: string;
  igDisplayName?: string;
  igScopedId?: string;
  itemCodes: string[];
  itemImages: Record<string, string>;
  packingBlock: string;
  confirmedAt: string;
}

async function loadPendingPaidOrders(options?: {
  syncIgHours?: number;
}): Promise<PendingOrderItem[]> {
  const supaCatalog = await getCachedCatalogFromDb().catch(() => null);
  const catalogImageByCode = new Map<string, string>();
  for (const p of supaCatalog?.products ?? []) {
    const k = p.code.trim().toUpperCase().replace(/\s+/g, " ");
    if (!catalogImageByCode.has(k) && p.imageUrl) {
      catalogImageByCode.set(k, p.imageUrl);
    }
  }

  if (options?.syncIgHours && options.syncIgHours > 0) {
    const liveIgOrders = await scanConfirmedIgDmOrdersForBatch(options.syncIgHours).catch(() => []);
    if (liveIgOrders.length > 0) {
      await upsertIgPulledOrders(
        liveIgOrders.map((ig) => {
          const codes = ig.itemCodes.map((c) => c.toUpperCase());
          const imgs: Record<string, string> = {};
          for (const c of codes) {
            const url = catalogImageByCode.get(c);
            if (url) imgs[c] = url;
          }
          return {
            id: ig.id,
            customerName: ig.customerName,
            phone: ig.phone,
            address: ig.address,
            postalCode: ig.postalCode,
            igHandle: ig.igHandle,
            igScopedId: ig.igScopedId,
            itemCodes: codes,
            itemImages: imgs,
            packingBlock: ig.packingBlock,
            confirmedAt: ig.confirmedAt,
          };
        })
      ).catch(() => {});
    }
  }

  const [webOrders, savedIgOrders, dispatches] = await Promise.all([
    listWebOrders(150),
    listIgPulledOrders({ limit: 300, includeDismissed: false }),
    listShippingDispatches(300).catch(() => [] as ShippingDispatchRecord[]),
  ]);

  const shippedIds = new Set(dispatches.map((d) => d.entryId));
  const seenKeys = new Set<string>();
  const pending: PendingOrderItem[] = [];

  // 1. Confirmed Web Checkout orders not yet dispatched
  for (const o of webOrders) {
    if (o.status !== "confirmed") continue;
    const entryId = `web_${o.orderId}`;
    if (shippedIds.has(entryId)) continue;

    const codes = o.items.map((it) => it.code.toUpperCase());
    const itemImages: Record<string, string> = {};
    for (const it of o.items) {
      const k = it.code.toUpperCase();
      const url = it.imageUrl || catalogImageByCode.get(k);
      if (url) itemImages[k] = url;
    }

    const dedupKey = `${o.customer.phone}:${[...codes].sort().join(",")}`;
    seenKeys.add(dedupKey);
    for (const c of codes) seenKeys.add(`${o.customer.phone}:${c}`);

    pending.push({
      id: entryId,
      source: "web",
      orderRef: `#${o.orderId}`,
      customerName: o.customer.name,
      phone: o.customer.phone,
      igHandle: o.customer.igHandle?.replace(/^@/, "") || o.slip?.igDmConfirmedHandle,
      itemCodes: codes,
      itemImages,
      packingBlock: formatShopPackingLabel(o),
      confirmedAt: o.updatedAt || o.createdAt,
    });
  }

  // 2. Saved IG DM confirmed/auto-summarized orders not yet dispatched (deduplicated!)
  for (const ig of savedIgOrders) {
    if (shippedIds.has(ig.id)) continue;
    const codes = (ig.itemCodes || []).map((c) => c.toUpperCase());
    const exactKey = `${ig.phone}:${[...codes].sort().join(",")}`;
    const overlapsExisting =
      seenKeys.has(exactKey) ||
      (codes.length > 0 && codes.every((c) => seenKeys.has(`${ig.phone}:${c}`)));
    if (overlapsExisting) continue;

    if (ig.phone) {
      seenKeys.add(exactKey);
      for (const c of codes) seenKeys.add(`${ig.phone}:${c}`);
    }

    const itemImages: Record<string, string> = { ...(ig.itemImages || {}) };
    for (const c of codes) {
      const freshUrl = catalogImageByCode.get(c);
      if (freshUrl) itemImages[c] = freshUrl;
    }

    pending.push({
      id: ig.id,
      source: "ig_dm",
      orderRef: ig.igHandle ? `@${ig.igHandle}` : "แชท IG",
      customerName: ig.customerName,
      phone: ig.phone,
      igHandle: ig.igHandle,
      igDisplayName: ig.igDisplayName,
      igScopedId: ig.igScopedId,
      itemCodes: codes,
      itemImages,
      packingBlock: ig.packingBlock,
      confirmedAt: ig.confirmedAt,
    });
  }

  // Chronological order (oldest confirmed = #1, newest = #N — natural packing order!)
  pending.sort(
    (a, b) => new Date(a.confirmedAt).getTime() - new Date(b.confirmedAt).getTime()
  );

  // Enrich real IG Profile Display Names so Telegram /pending shows @handle (IG Display Name)!
  const nameMap = await batchResolveIgDisplayNames(pending).catch(() => new Map<string, string>());
  for (const p of pending) {
    if (!p.igDisplayName && p.igScopedId && nameMap.has(p.igScopedId)) {
      p.igDisplayName = nameMap.get(p.igScopedId);
    }
  }
  return pending;
}

async function sendPendingShippingSummaryToTelegram(params: {
  chatId: string | number;
  replyToMessageId?: number;
  syncIgHours?: number;
}): Promise<void> {
  const orders = await loadPendingPaidOrders({ syncIgHours: params.syncIgHours });

  if (orders.length === 0) {
    await replyTelegramHtmlMessage({
      chatId: params.chatId,
      replyToMessageId: params.replyToMessageId,
      text: `✨ ตอนนี้ไม่มีออเดอร์โอนแล้วค้างรอจัดส่งครับ`,
      replyMarkup: {
        inline_keyboard: [
          [{ text: "🔄 ดึงแชท IG ล่าสุด (24 ชม.)", callback_data: "ship_sync:24" }],
        ],
      },
    });
    return;
  }

  // Build numbered packing blocks (cleanly stripping any stale leading number so numbering is 1..N!)
  const numberedBlocks = orders.map((o, idx) => {
    const num = idx + 1;
    const cleanBlk = String(o.packingBlock || "")
      .replace(/^\d+\.\s*\r?\n?/, "")
      .replace(/^ที่อยู่จัดส่ง\s*[:：]?\s*\r?\n?/, "")
      .trim();
    const headerNote =
      o.source === "web"
        ? o.igHandle
          ? ` (${o.orderRef} · ${formatHandleWithName(o.igHandle, o.igDisplayName)})`
          : ` (${o.orderRef})`
        : o.igHandle
        ? ` (${formatHandleWithName(o.igHandle, o.igDisplayName)})`
        : "";
    return `${num}.${headerNote}\nที่อยู่จัดส่ง:\n${cleanBlk}`;
  });

  // Chunk safely so every message stays cleanly under Telegram's 4,096-char limit
  const chunks: string[] = [];
  let current = "";
  for (const blk of numberedBlocks) {
    const candidate = current ? `${current}\n\n${blk}` : blk;
    if (candidate.length > 3300 && current) {
      chunks.push(current);
      current = blk;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);

  const buttonsMarkup = {
    inline_keyboard: [
      [
        {
          text: `🖼️ ส่งรูปเสื้อแพ็คของ (${orders.length} ออเดอร์)`,
          callback_data: "ship_photos:all",
        },
      ],
      [
        { text: "🔄 ดึงแชท IG ล่าสุด (24 ชม.)", callback_data: "ship_sync:24" },
        { text: "🌐 เปิดหน้า /admin", url: "https://sapapsupap-store.vercel.app/admin" },
      ],
    ],
  };

  for (let i = 0; i < chunks.length; i++) {
    const isFirst = i === 0;
    const isLast = i === chunks.length - 1;
    const titleLine = isFirst
      ? `📦 <b>รายการลูกค้าโอนแล้ว · รอจัดส่ง (${orders.length} ออเดอร์)</b>${
          params.syncIgHours ? ` <i>(ซิงก์แชท IG ${params.syncIgHours} ชม. ล่าสุดแล้ว)</i>` : ""
        }\n<i>แตะในกล่องสีฟ้า 1 ครั้งเพื่อก๊อปทั้งหมด</i>\n\n`
      : `📦 <b>รายการรอจัดส่ง (ต่อ ${i + 1}/${chunks.length})</b>\n\n`;

    await replyTelegramHtmlMessage({
      chatId: params.chatId,
      replyToMessageId: isFirst ? params.replyToMessageId : undefined,
      replyMarkup: isLast ? buttonsMarkup : undefined,
      text: `${titleLine}<pre>${escapeHtml(chunks[i])}</pre>`,
    });
  }
}

async function sendConfirmOutcomeReply(params: {
  chatId: string | number;
  replyToMessageId?: number;
  outcome: Awaited<ReturnType<typeof confirmAndSendCustomerQueueBundle>>;
  shippingFee: number;
}): Promise<void> {
  const { outcome, chatId, replyToMessageId, shippingFee } = params;
  const handle = outcome.igHandle.replace(/^@/, "");
  const customerDisplay = formatHandleWithName(handle, outcome.customerName);
  const validHandle = /^[a-zA-Z0-9._]{2,35}$/.test(handle) ? handle : "";

  if (!outcome.ok) {
    await replyTelegramHtmlMessage({
      chatId,
      replyToMessageId,
      text: `⚠️ <b>ไม่สามารถยืนยันรายการได้:</b>\n${escapeHtml(
        outcome.error || "ไม่พบรายการคิวที่ยังเปิดอยู่"
      )}`,
    });
    return;
  }

  const deletedNote =
    outcome.deletedCodes && outcome.deletedCodes.length > 0
      ? `\n⚠️ <i>ตัดรายการที่ลูกค้าลบเม้นต์ออกอัตโนมัติ: ${escapeHtml(
          outcome.deletedCodes.join(", ")
        )}</i>`
      : "";

  const outrankedNote =
    outcome.outrankedItems && outcome.outrankedItems.length > 0
      ? `\n🛡️ <i>ตัดรายการที่มีคนเม้นต์ก่อนหน้าบน IG ออกอัตโนมัติ: ${escapeHtml(
          outcome.outrankedItems.map((o) => `[${o.productCode}] ${o.reasonText}`).join(" · ")
        )}</i>`
      : "";
  const extraNotes = `${deletedNote}${outrankedNote}`;

  const totalLine =
    outcome.grandTotal !== null
      ? `• ยอดโอนสุทธิ: <b>฿${outcome.grandTotal.toLocaleString()}</b> (สินค้า ฿${(
          outcome.subtotal ?? 0
        ).toLocaleString()} + ส่ง ฿${shippingFee})`
      : `• ค่าส่งเหมา ฿${shippingFee}`;

  if (outcome.dmSent) {
    await replyTelegramHtmlMessage({
      chatId,
      replyToMessageId,
      text: [
        `✅ <b>ยืนยันรวมยอด ${outcome.itemCodes.length} ชิ้นเรียบร้อย!</b>`,
        `• ลูกค้า: <b>${escapeHtml(customerDisplay)}</b>`,
        `• รายการ: <code>${escapeHtml(outcome.itemCodes.join(", "))}</code>`,
        totalLine,
        outcome.qrSent
          ? `• แชท IG: 📲 <b>ส่งข้อความสรุปยอด + รูป QR ถุงเงินเข้าแชทลูกค้าเรียบร้อยแล้ว!</b> (รอลูกค้าโอนส่งสลิป + ที่อยู่ครับ)`
          : `• แชท IG: 📲 ส่งข้อความสรุปยอดพร้อมลิงก์รูป QR เข้าแชทลูกค้าแล้วครับ`,
      ].join("\n") + extraNotes,
    });
    return;
  }

  // Meta 24h window fallback: send the ACTUAL QR PNG photo + copyable summary right into Telegram!
  let qrBuf: Buffer | null = null;
  if (outcome.qrImageUrl) {
    try {
      const r = await fetch(outcome.qrImageUrl, { signal: AbortSignal.timeout(12000) });
      if (r.ok) qrBuf = Buffer.from(await r.arrayBuffer());
    } catch {
      qrBuf = null;
    }
  }

  const fallbackReplyMarkup = validHandle
    ? {
        inline_keyboard: [
          [{ text: `💬 เปิดแชท IG @${validHandle}`, url: `https://ig.me/m/${validHandle}` }],
        ],
      }
    : undefined;

  if (qrBuf && qrBuf.length > 1000) {
    await replyTelegramPhotoBuffer({
      chatId,
      replyToMessageId,
      photoBuffer: qrBuf,
      filename: `qr-${outcome.itemCodes.join("-") || "order"}.png`,
      caption: [
        `✅ <b>บันทึกยืนยันรวม ${outcome.itemCodes.length} ชิ้นให้ ${escapeHtml(
          customerDisplay
        )} แล้ว</b>`,
        `⚠️ ส่งแชท IG อัตโนมัติไม่สำเร็จ (${escapeHtml(
          outcome.error || "ลูกค้ายังไม่เคยตอบกลับในแชท ติดกรอบ 24 ชม. ของ Meta"
        )})`,
        `👉 แอดมินบันทึกรูป QR ด้านบน + แตะก๊อปข้อความด้านล่างส่งในแชทลูกค้าได้เลยครับ`,
      ].join("\n"),
    });
  }

  await replyTelegramHtmlMessage({
    chatId,
    replyToMessageId,
    replyMarkup: fallbackReplyMarkup,
    text:
      [
        `📋 <b>ข้อความสรุปยอดให้ ${escapeHtml(customerDisplay)} (แตะเพื่อก๊อป):</b>`,
        `<pre>${escapeHtml(outcome.summaryText)}</pre>`,
      ].join("\n") + extraNotes,
  });
}

async function resolveBundleItemsForConfirm(params: {
  allQueues: IgCommentQueueRecord[];
  queueId?: number;
  handle?: string;
  code?: string;
}): Promise<{ items: IgCommentQueueRecord[]; alreadyConfirmedCodes: string[] }> {
  const { allQueues, queueId, handle, code } = params;

  let targetIgsid = "";
  let targetHandle = handle?.replace(/^@/, "").toLowerCase() || "";
  let anchorRow: IgCommentQueueRecord | undefined;

  if (queueId) {
    anchorRow = allQueues.find((q) => q.id === queueId);
    if (anchorRow) {
      targetIgsid = anchorRow.commenterIgsid;
      targetHandle = anchorRow.commenterUsername.replace(/^@/, "").toLowerCase();
    }
  }

  // If no handle yet, locate customer by code (e.g. "/cf L241.11")
  if (!targetIgsid && !targetHandle && code) {
    anchorRow = allQueues.find(
      (q) =>
        q.productCode.toUpperCase() === code.toUpperCase() &&
        (q.status === "queued" || q.status === "confirmed")
    );
    if (anchorRow) {
      targetIgsid = anchorRow.commenterIgsid;
      targetHandle = anchorRow.commenterUsername.replace(/^@/, "").toLowerCase();
    }
  }

  const matchesCustomer = (q: IgCommentQueueRecord) =>
    (targetIgsid !== "" && q.commenterIgsid === targetIgsid) ||
    (targetHandle !== "" && q.commenterUsername.replace(/^@/, "").toLowerCase() === targetHandle);

  // Gather ALL pending Queue 1 items for this customer so multi-F orders bundle together!
  let bundle = allQueues.filter(
    (q) => matchesCustomer(q) && q.status === "queued" && q.queueNumber === 1
  );

  // Fallback: if Admin explicitly replied to a Queue 2 alert for this customer + code, include that row!
  if (bundle.length === 0 && anchorRow && anchorRow.status === "queued") {
    bundle = [anchorRow];
  } else if (bundle.length === 0 && code && (targetIgsid || targetHandle)) {
    const exactQ = allQueues.find(
      (q) =>
        matchesCustomer(q) &&
        q.status === "queued" &&
        q.productCode.toUpperCase() === code.toUpperCase()
    );
    if (exactQ) bundle = [exactQ];
  }

  const alreadyConfirmedCodes =
    bundle.length === 0
      ? allQueues
          .filter(
            (q) =>
              matchesCustomer(q) &&
              (q.status === "confirmed" || q.status === "paid") &&
              Date.now() - new Date(q.updatedAt).getTime() <= 24 * 60 * 60 * 1000
          )
          .map((q) => q.productCode)
          .filter(Boolean)
      : [];

  return { items: bundle, alreadyConfirmedCodes };
}

async function processTelegramUpdate(update: TgUpdate): Promise<void> {
  const allowedChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!allowedChatId) return;

  // ==================== 1. INLINE KEYBOARD BUTTON TAP ====================
  if (update.callback_query) {
    const cb = update.callback_query;
    const chatId = cb.message?.chat?.id;
    const msgId = cb.message?.message_id;
    const data = cb.data || "";

    if (!chatId || String(chatId) !== allowedChatId) {
      await answerTelegramCallbackQuery(cb.id, "ใช้ได้เฉพาะในกลุ่มแอดมินร้านครับ");
      return;
    }

    const [prefix, idStr] = data.split(":");

    // Packing Photo Sheet & Live IG Sync buttons from /pending
    if (prefix === "ship_photos") {
      await answerTelegramCallbackQuery(cb.id, "🖼️ กำลังสร้างรูปเสื้อแพ็คของ...");
      const orders = await loadPendingPaidOrders();
      if (orders.length === 0) {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msgId,
          text: `✨ ไม่มีออเดอร์รอจัดส่งที่จะสร้างรูปครับ`,
        });
        return;
      }
      const photoInputs: PackingPhotoOrderInput[] = orders.map((o, idx) => ({
        orderNumber: idx + 1,
        customerName: o.customerName,
        orderRef: o.orderRef,
        itemCodes: o.itemCodes,
        itemImages: o.itemImages,
      }));
      const { sheets, resolvedItems } = await generatePackingPhotoSheets(
        photoInputs,
        "รายการโอนแล้ว รอจัดส่ง"
      );
      if (sheets.length === 0) {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msgId,
          text: `⚠️ ยังไม่มีรหัสสินค้าสำหรับสร้างรูปเสื้อครับ`,
        });
        return;
      }
      const res = await sendTelegramPackingPhotoSheets(sheets);
      if (!res.ok) {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msgId,
          text: `⚠️ ส่งรูปเสื้อไม่สำเร็จ: ${escapeHtml(res.error || "ไม่ทราบสาเหตุ")}`,
        });
      } else if (resolvedItems.filter((r) => !r.found).length > 0) {
        const missing = resolvedItems
          .filter((r) => !r.found)
          .map((r) => `#${r.orderNumber} ${r.code}`)
          .join(", ");
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msgId,
          text: `ℹ️ ส่งรูปเสื้อครบ ${res.sentCount} แผ่นแล้ว (รายการที่ยังไม่พบรูป: ${escapeHtml(
            missing
          )})`,
        });
      }
      return;
    }

    if (prefix === "ship_sync") {
      const hrs = Math.max(6, Math.min(Number(idStr) || 24, 168));
      await answerTelegramCallbackQuery(cb.id, `🔄 กำลังดึงแชท IG ล่าสุด ${hrs} ชม....`);
      await sendPendingShippingSummaryToTelegram({
        chatId,
        replyToMessageId: msgId,
        syncIgHours: hrs,
      });
      return;
    }

    const queueId = Number(idStr);
    if (!Number.isFinite(queueId) || queueId <= 0) {
      await answerTelegramCallbackQuery(cb.id, "ไม่พบรหัสคิว");
      return;
    }

    if (prefix === "cf_q") {
      await answerTelegramCallbackQuery(cb.id, "⏳ กำลังตรวจเม้นต์จริง + รวมยอดส่งรูป QR...");
      const [allQueues, settings] = await Promise.all([
        listIgCommentQueues({ limit: 150 }),
        getIgBotSettings(),
      ]);
      const { items, alreadyConfirmedCodes } = await resolveBundleItemsForConfirm({
        allQueues,
        queueId,
      });

      if (items.length === 0) {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msgId,
          text:
            alreadyConfirmedCodes.length > 0
              ? `ℹ️ รายการ <code>${escapeHtml(
                  alreadyConfirmedCodes.join(", ")
                )}</code> ยืนยันส่งยอดไปแล้วครับ`
              : `ℹ️ ไม่พบคิวที่รอยืนยันสำหรับรายการนี้แล้ว (อาจยกเลิกหรือลบเม้นต์ไปแล้วครับ)`,
        });
        return;
      }

      const outcome = await confirmAndSendCustomerQueueBundle({
        items,
        triggeredBy: "admin",
        skipTelegramAlert: true,
      });

      if (msgId && outcome.ok) {
        await editTelegramMessageReplyMarkup({
          chatId,
          messageId: msgId,
          replyMarkup: {
            inline_keyboard: [
              [
                {
                  text: outcome.dmSent
                    ? `✅ ยืนยันส่งยอด + QR แล้ว (${outcome.itemCodes.length} ชิ้น)`
                    : `✅ บันทึกยืนยันแล้ว (${outcome.itemCodes.length} ชิ้น)`,
                  callback_data: "noop:0",
                },
              ],
            ],
          },
        });
      }

      await sendConfirmOutcomeReply({
        chatId,
        replyToMessageId: msgId,
        outcome,
        shippingFee: settings.shippingFee,
      });
      return;
    }

    if (prefix === "cc_q") {
      await answerTelegramCallbackQuery(cb.id, "⏳ กำลังยกเลิกคิวและเช็กคิวถัดไป...");
      const allQueues = await listIgCommentQueues({ limit: 150 });
      const target = allQueues.find((q) => q.id === queueId);
      if (!target || target.status === "cancelled") {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msgId,
          text: `ℹ️ คิวนี้ถูกยกเลิกไปแล้วครับ`,
        });
        return;
      }

      const outcome = await cancelQueueAndAutoPromoteNext({
        targetRow: target,
        cancelReason: "admin_cancelled",
        skipTelegramAlert: true,
      });

      if (msgId) {
        await editTelegramMessageReplyMarkup({
          chatId,
          messageId: msgId,
          replyMarkup: {
            inline_keyboard: [[{ text: "❌ ยกเลิกคิวนี้แล้ว", callback_data: "noop:0" }]],
          },
        });
      }

      const targetDisplay = formatHandleWithName(target.commenterUsername, target.commenterName);
      const promHandle =
        outcome.promotedRow?.commenterUsername || outcome.promotedRow?.commenterIgsid || "";
      const promDisplay = promHandle
        ? formatHandleWithName(promHandle, outcome.promotedRow?.commenterName)
        : "";
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msgId,
        text: [
          `❌ <b>ยกเลิกคิว [${escapeHtml(target.productCode)}] ของ ${escapeHtml(
            targetDisplay
          )} แล้ว</b>`,
          outcome.alreadySold
            ? `🛑 <i>สินค้านี้ขายไปแล้ว (${escapeHtml(
                outcome.soldReason || "SOLD"
              )}) — เคลียร์คิวที่ค้างทั้งหมดให้เรียบร้อย และไม่ได้ดันคิวถัดไปครับ</i>`
            : promHandle
            ? `⚡ <b>เลื่อนคิวอัตโนมัติ:</b> เลื่อน <b>${escapeHtml(
                promDisplay
              )}</b> ขึ้นเป็น <b>คิว 1</b>${
                outcome.promotedDmSent ? " + ตอบใต้เม้นต์และทักแชทแล้ว!" : " แล้ว!"
              }`
            : `• ไม่มีคิว 2 รออยู่ — โพสต์นี้พร้อมรับลูกค้า F ใหม่ครับ`,
        ].join("\n"),
      });
      return;
    }

    if (prefix === "pr_q") {
      await answerTelegramCallbackQuery(cb.id, "⏳ กำลังส่งรูป QR ให้คิวนี้...");
      const allQueues = await listIgCommentQueues({ limit: 150 });
      const target = allQueues.find((q) => q.id === queueId);
      if (!target) {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msgId,
          text: `ℹ️ ไม่พบคิวนี้ในระบบแล้วครับ`,
        });
        return;
      }
      const res = await sendPaymentDmToQueuedCommenter(target);
      const targetDisplay = formatHandleWithName(target.commenterUsername, target.commenterName);
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msgId,
        text: res.ok
          ? `✅ ส่งรูป QR ถุงเงินให้ <b>${escapeHtml(targetDisplay)}</b> (คิว ${
              target.queueNumber
            } · <code>${escapeHtml(target.productCode)}</code>) ในแชท IG เรียบร้อยแล้ว!`
          : `⚠️ ส่งรูป QR ให้ ${escapeHtml(targetDisplay)} ไม่สำเร็จ (${escapeHtml(
              res.error || "Meta ปฏิเสธ"
            )})`,
      });
      return;
    }

    await answerTelegramCallbackQuery(cb.id);
    return;
  }

  // ==================== 2. PHOTO WAYBILL / TRACKING AUTO-MATCHER ====================
  const msg = update.message;
  if (!msg || msg.from?.is_bot) return;
  const chatId = msg.chat?.id;
  if (!chatId || String(chatId) !== allowedChatId) return;

  const photoFileId =
    msg.photo && msg.photo.length > 0
      ? msg.photo[msg.photo.length - 1].file_id
      : msg.document?.mime_type?.startsWith("image/")
      ? msg.document.file_id
      : null;

  if (photoFileId) {
    const captionText = (msg.caption || "").trim();
    const imgBuf = await downloadTelegramFileBuffer(photoFileId);
    if (!imgBuf) {
      if (/track|พัสดุ|เลข|ส่งของ|waybill/i.test(captionText)) {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msg.message_id,
          text: `⚠️ ดาวน์โหลดรูปจาก Telegram ไม่สำเร็จครับ กรุณาลองส่งใหม่อีกครั้ง`,
        });
      }
      return;
    }

    const extracted = await extractWaybillsFromImageBuffer(imgBuf);
    if (!extracted.ok) {
      if (/track|พัสดุ|เลข|ส่งของ|waybill/i.test(captionText)) {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msg.message_id,
          text: `⚠️ อ่านรูปใบ Tracking ไม่สำเร็จ: ${escapeHtml(extracted.error || "ไม่ทราบสาเหตุ")}`,
        });
      }
      return;
    }

    if (!extracted.isWaybillImage || extracted.entries.length === 0) {
      if (/track|พัสดุ|เลข|ส่งของ|waybill/i.test(captionText)) {
        await replyTelegramHtmlMessage({
          chatId,
          replyToMessageId: msg.message_id,
          text: `ℹ️ ไม่พบรายการเลข Tracking ในรูปนี้ครับ (กรุณาเช็กว่ารูปชัดเจนและเห็นเลข Waybill + เบอร์โทรผู้รับ)`,
        });
      }
      return;
    }

    // Match against pending ready-to-ship orders AND recent dispatches missing tracking numbers!
    const [pendingOrders, recentDispatches] = await Promise.all([
      loadPendingPaidOrders(),
      listShippingDispatches(120).catch(() => [] as ShippingDispatchRecord[]),
    ]);

    const cleanThaiName = (raw: string) =>
      String(raw || "")
        .replace(/^(?:คุณ|นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.)\s*/g, "")
        .replace(/\(.*?\)/g, "")
        .replace(/\s+/g, "")
        .toLowerCase();

    interface CandidateTarget {
      kind: "pending" | "dispatch";
      entryId: string;
      source: "web" | "ig_dm";
      orderRef: string;
      customerName: string;
      phone: string;
      igHandle?: string;
      igDisplayName?: string;
      igScopedId?: string;
      itemCodes: string[];
    }

    const candidates: CandidateTarget[] = [
      ...pendingOrders.map((p) => ({
        kind: "pending" as const,
        entryId: p.id,
        source: p.source,
        orderRef: p.orderRef,
        customerName: p.customerName,
        phone: normalizeThaiPhone(p.phone) || p.phone.replace(/\D/g, ""),
        igHandle: p.igHandle,
        igDisplayName: p.igDisplayName,
        igScopedId: p.igScopedId,
        itemCodes: p.itemCodes,
      })),
      ...recentDispatches
        .filter((d) => !d.trackingNumber && Date.now() - Date.parse(d.shippedAt) <= 14 * 24 * 60 * 60 * 1000)
        .map((d) => ({
          kind: "dispatch" as const,
          entryId: d.entryId,
          source: d.source,
          orderRef: d.orderRef,
          customerName: d.customerName,
          phone: normalizeThaiPhone(d.phone) || d.phone.replace(/\D/g, ""),
          igHandle: d.igHandle,
          igDisplayName: d.igDisplayName,
          igScopedId: d.igScopedId,
          itemCodes: d.itemCodes,
        })),
    ];

    const usedEntryIds = new Set<string>();
    const sentRows: string[] = [];
    const failedDmRows: Array<{ label: string; tracking: string; igHandle?: string; reason: string; text: string }> = [];
    const unmatchedRows: string[] = [];

    for (const entry of extracted.entries) {
      const targetPhone = normalizeThaiPhone(entry.phone) || entry.phone.replace(/\D/g, "");
      const targetNameClean = cleanThaiName(entry.recipientName);

      // 1. Primary match: exact normalized Thai phone (prefer undispatched pending orders first!)
      let match = targetPhone
        ? candidates.find((c) => !usedEntryIds.has(c.entryId) && c.phone && c.phone === targetPhone)
        : undefined;

      // 2. Fallback match: exact cleaned recipient name
      if (!match && targetNameClean.length >= 3) {
        match = candidates.find((c) => {
          if (usedEntryIds.has(c.entryId)) return false;
          const cn = cleanThaiName(c.customerName);
          return cn.length >= 3 && (cn === targetNameClean || cn.includes(targetNameClean) || targetNameClean.includes(cn));
        });
      }

      if (!match) {
        unmatchedRows.push(
          `• <code>${escapeHtml(entry.waybillNumber)}</code> · ${escapeHtml(
            entry.recipientName || "-"
          )} · ${escapeHtml(entry.phone || "-")}`
        );
        continue;
      }

      usedEntryIds.add(match.entryId);

      const dmRes = await sendShippedNotificationToCustomerIgDm({
        phone: match.phone,
        igHandle: match.igHandle,
        igScopedId: match.igScopedId,
        orderRef: match.orderRef,
        itemCodes: match.itemCodes,
        trackingNumber: entry.waybillNumber,
        carrier: entry.carrier || undefined,
      });

      const resolvedHandle = dmRes.resolvedIgHandle || match.igHandle;
      await upsertShippingDispatch({
        entryId: match.entryId,
        source: match.source,
        orderRef: match.orderRef,
        customerName: match.customerName,
        phone: match.phone,
        igHandle: resolvedHandle,
        igDisplayName: match.igDisplayName,
        igScopedId: dmRes.resolvedIgsid || match.igScopedId,
        itemCodes: match.itemCodes,
        trackingNumber: entry.waybillNumber,
        carrier: entry.carrier || undefined,
        igDmSent: dmRes.sent,
        igDmStatus: dmRes.reason,
        igDmError: dmRes.error,
        messageText: dmRes.messageText,
      }).catch(() => {});

      const dispLabel = formatHandleWithName(resolvedHandle, match.igDisplayName || match.customerName);
      if (dmRes.sent) {
        sentRows.push(
          `✅ <b>${escapeHtml(dispLabel)}</b> · <code>${escapeHtml(entry.waybillNumber)}</code>${
            match.itemCodes.length > 0 ? ` (${escapeHtml(match.itemCodes.join(", "))})` : ""
          }`
        );
      } else {
        failedDmRows.push({
          label: dispLabel,
          tracking: entry.waybillNumber,
          igHandle: resolvedHandle,
          reason:
            dmRes.reason === "outside_24h"
              ? "ติดกรอบ 24 ชม. Meta"
              : dmRes.reason === "no_igsid"
              ? "ยังไม่ผูก IGSID"
              : dmRes.error || "ส่ง DM ไม่สำเร็จ",
          text: dmRes.messageText,
        });
      }
    }

    const summaryLines = [
      `📦 <b>อ่านใบ Tracking สำเร็จ ${extracted.entries.length} รายการ</b>${
        extracted.entries[0]?.carrier ? ` (${escapeHtml(extracted.entries[0].carrier)})` : ""
      }`,
      ``,
      ...(sentRows.length > 0
        ? [`<b>ส่งเลข Tracking เข้าแชท IG สำเร็จ (${sentRows.length}):</b>`, ...sentRows, ``]
        : []),
      ...(failedDmRows.length > 0
        ? [
            `<b>บันทึกเลขแล้ว แต่ส่ง DM ไม่ได้ (${failedDmRows.length}):</b>`,
            ...failedDmRows.map(
              (f) =>
                `⚠️ <b>${escapeHtml(f.label)}</b> · <code>${escapeHtml(
                  f.tracking
                )}</code> (${escapeHtml(f.reason)})${
                  f.igHandle ? ` — https://ig.me/m/${encodeURIComponent(f.igHandle)}` : ""
                }`
            ),
            ``,
          ]
        : []),
      ...(unmatchedRows.length > 0
        ? [`<b>ยังไม่พบออเดอร์รอส่งที่ตรงเบอร์ (${unmatchedRows.length}):</b>`, ...unmatchedRows]
        : []),
    ].filter((l, idx, arr) => !(l === "" && arr[idx - 1] === ""));

    await replyTelegramHtmlMessage({
      chatId,
      replyToMessageId: msg.message_id,
      text: summaryLines.join("\n").slice(0, 3950),
    });
    return;
  }

  // ==================== 3. TEXT MESSAGE / REPLY COMMAND ====================
  const text = (msg.text || msg.caption || "").trim();
  if (!text) return;

  const parsed = parseTelegramAdminCommand(text);
  if (!parsed.cmd) return;

  // Command: /pending, /รอส่ง, /รอจัดส่ง, /โอนแล้ว
  if (parsed.cmd === "pending_shipping") {
    await sendPendingShippingSummaryToTelegram({
      chatId,
      replyToMessageId: msg.message_id,
      syncIgHours: parsed.argHours,
    });
    return;
  }

  // Command: /คิว or /queues
  if (parsed.cmd === "list_queues") {
    const [allQueues, settings] = await Promise.all([
      listIgCommentQueues({ limit: 120, onlyActive: true }),
      getIgBotSettings(),
    ]);
    const pending = allQueues.filter(
      (q) => q.status === "queued" && (q.queueNumber === 1 || q.privateDmSent)
    );
    if (pending.length === 0) {
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msg.message_id,
        text: `✨ ตอนนี้ไม่มีคิว F ค้างรอยืนยันครับ`,
      });
      return;
    }

    const byCustomer = new Map<string, IgCommentQueueRecord[]>();
    for (const q of pending) {
      const k = q.commenterUsername.replace(/^@/, "") || q.commenterIgsid;
      const arr = byCustomer.get(k) ?? [];
      arr.push(q);
      byCustomer.set(k, arr);
    }

    const lines: string[] = [`📋 <b>คิว F รอยืนยันรวมยอด (${byCustomer.size} คน)</b>`, ``];
    let i = 1;
    for (const [handle, items] of byCustomer.entries()) {
      const codes = items.map((x) => x.productCode).join(", ");
      const custName = items.find((x) => x.commenterName)?.commenterName;
      const display = formatHandleWithName(handle, custName);
      const sub = items.reduce((s, x) => s + (x.productPrice ?? 0), 0);
      const allPriced = items.every((x) => typeof x.productPrice === "number" && x.productPrice > 0);
      const totalStr = allPriced
        ? ` · รวมส่ง ฿${(sub + settings.shippingFee).toLocaleString()}`
        : "";
      lines.push(
        `${i}. <b>${escapeHtml(display)}</b> (${items.length} ชิ้น): <code>${escapeHtml(
          codes
        )}</code>${totalStr}`
      );
      i++;
    }
    lines.push(``, `💡 พิมพ์ <code>/cf @ชื่อลูกค้า</code> เพื่อยืนยันรวมยอด + ส่งรูป QR ได้เลยครับ`);
    await replyTelegramHtmlMessage({
      chatId,
      replyToMessageId: msg.message_id,
      text: lines.join("\n"),
    });
    return;
  }

  // Command: /remind or /จี้คิว
  if (parsed.cmd === "remind_idle") {
    const [res, res24] = await Promise.all([
      runIdleQueue1HourReminders(),
      run24hFinalWarningAndAutoCancel(),
    ]);
    await replyTelegramHtmlMessage({
      chatId,
      replyToMessageId: msg.message_id,
      text:
        res.telegramNotifiedCount > 0 ||
        res.dmRemindedCount > 0 ||
        res24.warnedCustomers > 0 ||
        res24.autoCancelledItems > 0
          ? [
              `⏰ <b>ตรวจคิวค้างเรียบร้อยแล้ว</b>`,
              `• จี้ถามรอบ 1 ชม.: ทักแชท ${res.dmRemindedCount} คน / แจ้งกลุ่ม ${res.telegramNotifiedCount} รายการ`,
              `• เตือนครั้งสุดท้าย 24 ชม.: ทักแชท ${res24.warnedDmSent}/${res24.warnedCustomers} คน`,
              ...(res24.autoCancelledItems > 0
                ? [`• ยกเลิกอัตโนมัติ (ครบ 1 ชม. หลังเตือน): ${res24.autoCancelledItems} รายการ (เลื่อนคิว 2: ${res24.promotedCount} คน)`]
                : []),
              ...(res.deletedCount + res24.deletedCount > 0
                ? [`• พบคนลบเม้นต์ตัดคิวอัตโนมัติ: ${res.deletedCount + res24.deletedCount} รายการ`]
                : []),
            ].join("\n")
          : `✅ ยังไม่มีลูกค้าค้างที่ต้องจี้ถาม (1 ชม. / 24 ชม.) หรือยกเลิกอัตโนมัติในตอนนี้ครับ`,
    });
    return;
  }

  // Command: /เช็กเม้นต์ or /check
  if (parsed.cmd === "check_deleted") {
    const res = await revalidateAllActiveCommentQueues();
    await replyTelegramHtmlMessage({
      chatId,
      replyToMessageId: msg.message_id,
      text:
        res.deletedCount > 0
          ? `🛡️ <b>ตรวจเม้นต์จริงแล้ว ${res.checkedCount} คิว</b>\n• พบคนลบเม้นต์ ${
              res.deletedCount
            } รายการ: ${escapeHtml(res.deletedCodes.join(", "))}\n• เลื่อนคิว 2 อัตโนมัติแล้ว ${
              res.promotedCount
            } คน`
          : `✅ <b>ตรวจเม้นต์จริงครบ ${res.checkedCount} คิวแล้ว</b> — ทุกคอมเมนต์ยังอยู่ครบครับ`,
    });
    return;
  }

  const repliedText = msg.reply_to_message?.text || msg.reply_to_message?.caption || "";
  const targetHandle = parsed.argHandle || extractHandleFromText(repliedText) || undefined;
  const targetCode = parsed.argCode || extractCodeFromText(repliedText) || undefined;

  // Command: /ยืนยัน or cf (either reply to alert OR "/cf @username" / "/cf L241.11")
  if (parsed.cmd === "confirm") {
    if (!targetHandle && !targetCode) {
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msg.message_id,
        text: `💡 กรุณา <b>ตอบกลับ (Reply)</b> ที่ข้อความแจ้งเตือนคิว F แล้วพิมพ์ <code>/ยืนยัน</code> หรือ <code>cf</code>\nหรือพิมพ์ระบุชื่อลูกค้า เช่น <code>/cf @gemsmewood8</code> ครับ`,
      });
      return;
    }

    const [allQueues, settings] = await Promise.all([
      listIgCommentQueues({ limit: 150 }),
      getIgBotSettings(),
    ]);
    const { items, alreadyConfirmedCodes } = await resolveBundleItemsForConfirm({
      allQueues,
      handle: targetHandle,
      code: targetCode,
    });

    if (items.length === 0) {
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msg.message_id,
        text:
          alreadyConfirmedCodes.length > 0
            ? `ℹ️ รายการของ <b>@${escapeHtml(targetHandle || "")}</b> (<code>${escapeHtml(
                alreadyConfirmedCodes.join(", ")
              )}</code>) ยืนยันส่งยอด + QR ไปแล้วครับ`
            : `ℹ️ ไม่พบคิว F ที่รอยืนยันสำหรับ ${escapeHtml(
                targetHandle ? `@${targetHandle}` : targetCode || "รายการนี้"
              )} (อาจยืนยันไปแล้ว หรือลูกค้าลบเม้นต์ไปแล้วครับ)`,
      });
      return;
    }

    const outcome = await confirmAndSendCustomerQueueBundle({
      items,
      triggeredBy: "admin",
      skipTelegramAlert: true,
    });

    await sendConfirmOutcomeReply({
      chatId,
      replyToMessageId: msg.message_id,
      outcome,
      shippingFee: settings.shippingFee,
    });
    return;
  }

  // Command: /ยกเลิก or cc (reply to alert or "/cc L241.11")
  if (parsed.cmd === "cancel") {
    if (!targetHandle && !targetCode) {
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msg.message_id,
        text: `💡 กรุณาตอบกลับข้อความแจ้งเตือนคิว F แล้วพิมพ์ <code>/ยกเลิก</code> หรือ <code>cc</code> ครับ`,
      });
      return;
    }

    const allQueues = await listIgCommentQueues({ limit: 150 });
    const target = allQueues.find((q) => {
      if (q.status !== "queued" && q.status !== "confirmed") return false;
      const codeOk =
        !targetCode || q.productCode.toUpperCase() === targetCode.toUpperCase();
      const handleOk =
        !targetHandle ||
        q.commenterUsername.replace(/^@/, "").toLowerCase() === targetHandle.toLowerCase();
      return codeOk && handleOk;
    });

    if (!target) {
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msg.message_id,
        text: `ℹ️ ไม่พบคิวที่เปิดอยู่สำหรับ ${escapeHtml(
          targetCode || (targetHandle ? `@${targetHandle}` : "รายการนี้")
        )} ครับ`,
      });
      return;
    }

    const outcome = await cancelQueueAndAutoPromoteNext({
      targetRow: target,
      cancelReason: "admin_cancelled",
      skipTelegramAlert: true,
    });
    const targetDisplay = formatHandleWithName(target.commenterUsername, target.commenterName);
    const promHandle =
      outcome.promotedRow?.commenterUsername || outcome.promotedRow?.commenterIgsid || "";
    const promDisplay = promHandle
      ? formatHandleWithName(promHandle, outcome.promotedRow?.commenterName)
      : "";

    await replyTelegramHtmlMessage({
      chatId,
      replyToMessageId: msg.message_id,
      text: [
        `❌ <b>ยกเลิกคิว [${escapeHtml(target.productCode)}] ของ ${escapeHtml(
          targetDisplay
        )} แล้ว</b>`,
        outcome.alreadySold
          ? `🛑 <i>สินค้านี้ขายไปแล้ว (${escapeHtml(
              outcome.soldReason || "SOLD"
            )}) — เคลียร์คิวที่ค้างทั้งหมดให้เรียบร้อย และไม่ได้ดันคิวถัดไปครับ</i>`
          : promHandle
          ? `⚡ <b>เลื่อนคิวอัตโนมัติ:</b> เลื่อน <b>${escapeHtml(
              promDisplay
            )}</b> ขึ้นเป็น <b>คิว 1</b>${
              outcome.promotedDmSent ? " + ตอบใต้เม้นต์และทักแชทแล้ว!" : " แล้ว!"
            }`
          : `• ไม่มีคิว 2 รออยู่ — โพสต์นี้พร้อมรับลูกค้า F ใหม่ครับ`,
      ].join("\n"),
    });
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "sapapsupap Telegram Bot Webhook (@sapapsupap_bot)",
  });
}

export async function POST(req: Request) {
  const secretHeader = req.headers.get("x-telegram-bot-api-secret-token");
  if (!verifyTelegramSecret(secretHeader)) {
    return NextResponse.json({ error: "Invalid Telegram webhook secret" }, { status: 403 });
  }

  let update: TgUpdate;
  try {
    update = (await req.json()) as TgUpdate;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  after(async () => {
    await processTelegramUpdate(update).catch((err) => {
      console.error("[Telegram Webhook] Processing error:", err);
    });
  });

  return NextResponse.json({ ok: true });
}
