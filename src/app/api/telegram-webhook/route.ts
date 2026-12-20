import crypto from "node:crypto";
import { after, NextResponse } from "next/server";
import {
  cancelQueueAndAutoPromoteNext,
  confirmAndSendCustomerQueueBundle,
  revalidateAllActiveCommentQueues,
  sendPaymentDmToQueuedCommenter,
} from "@/lib/ig-automation";
import {
  answerTelegramCallbackQuery,
  editTelegramMessageReplyMarkup,
  getTelegramWebhookSecret,
  replyTelegramHtmlMessage,
  replyTelegramPhotoBuffer,
} from "@/lib/telegram";
import {
  getIgBotSettings,
  listIgCommentQueues,
  type IgCommentQueueRecord,
} from "@/lib/web-orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface TgMessage {
  message_id: number;
  text?: string;
  caption?: string;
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
  cmd: "confirm" | "cancel" | "list_queues" | "check_deleted" | null;
  argHandle?: string;
  argCode?: string;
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

  return { cmd: null };
}

async function sendConfirmOutcomeReply(params: {
  chatId: string | number;
  replyToMessageId?: number;
  outcome: Awaited<ReturnType<typeof confirmAndSendCustomerQueueBundle>>;
  shippingFee: number;
}): Promise<void> {
  const { outcome, chatId, replyToMessageId, shippingFee } = params;
  const handle = outcome.igHandle.replace(/^@/, "");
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
        `• ลูกค้า: <b>@${escapeHtml(handle || "ลูกค้า IG")}</b>`,
        `• รายการ: <code>${escapeHtml(outcome.itemCodes.join(", "))}</code>`,
        totalLine,
        outcome.qrSent
          ? `• แชท IG: 📲 <b>ส่งข้อความสรุปยอด + รูป QR ถุงเงินเข้าแชทลูกค้าเรียบร้อยแล้ว!</b> (รอลูกค้าโอนส่งสลิป + ที่อยู่ครับ)`
          : `• แชท IG: 📲 ส่งข้อความสรุปยอดพร้อมลิงก์รูป QR เข้าแชทลูกค้าแล้วครับ`,
      ].join("\n") + deletedNote,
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
        `✅ <b>บันทึกยืนยันรวม ${outcome.itemCodes.length} ชิ้นให้ @${escapeHtml(
          handle || "ลูกค้า"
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
        `📋 <b>ข้อความสรุปยอดให้ @${escapeHtml(handle || "ลูกค้า")} (แตะเพื่อก๊อป):</b>`,
        `<pre>${escapeHtml(outcome.summaryText)}</pre>`,
      ].join("\n") + deletedNote,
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

  // Gather ALL pending Queue 1 (or promoted) items for this customer so multi-F orders bundle together!
  let bundle = allQueues.filter(
    (q) => matchesCustomer(q) && q.status === "queued" && (q.queueNumber === 1 || q.privateDmSent)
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

      const promHandle =
        outcome.promotedRow?.commenterUsername || outcome.promotedRow?.commenterIgsid || "";
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msgId,
        text: [
          `❌ <b>ยกเลิกคิว [${escapeHtml(target.productCode)}] ของ @${escapeHtml(
            target.commenterUsername.replace(/^@/, "")
          )} แล้ว</b>`,
          promHandle
            ? `⚡ <b>เลื่อนคิวอัตโนมัติ:</b> เลื่อน <b>@${escapeHtml(
                promHandle.replace(/^@/, "")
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
      await replyTelegramHtmlMessage({
        chatId,
        replyToMessageId: msgId,
        text: res.ok
          ? `✅ ส่งรูป QR ถุงเงินให้ <b>@${escapeHtml(
              target.commenterUsername.replace(/^@/, "")
            )}</b> (คิว ${target.queueNumber} · <code>${escapeHtml(
              target.productCode
            )}</code>) ในแชท IG เรียบร้อยแล้ว!`
          : `⚠️ ส่งรูป QR ให้ @${escapeHtml(
              target.commenterUsername.replace(/^@/, "")
            )} ไม่สำเร็จ (${escapeHtml(res.error || "Meta ปฏิเสธ")})`,
      });
      return;
    }

    await answerTelegramCallbackQuery(cb.id);
    return;
  }

  // ==================== 2. TEXT MESSAGE / REPLY COMMAND ====================
  const msg = update.message;
  if (!msg || msg.from?.is_bot) return;
  const chatId = msg.chat?.id;
  if (!chatId || String(chatId) !== allowedChatId) return;

  const text = (msg.text || msg.caption || "").trim();
  if (!text) return;

  const parsed = parseTelegramAdminCommand(text);
  if (!parsed.cmd) return;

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
      const sub = items.reduce((s, x) => s + (x.productPrice ?? 0), 0);
      const allPriced = items.every((x) => typeof x.productPrice === "number" && x.productPrice > 0);
      const totalStr = allPriced
        ? ` · รวมส่ง ฿${(sub + settings.shippingFee).toLocaleString()}`
        : "";
      lines.push(
        `${i}. <b>@${escapeHtml(handle)}</b> (${items.length} ชิ้น): <code>${escapeHtml(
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
    const promHandle =
      outcome.promotedRow?.commenterUsername || outcome.promotedRow?.commenterIgsid || "";

    await replyTelegramHtmlMessage({
      chatId,
      replyToMessageId: msg.message_id,
      text: [
        `❌ <b>ยกเลิกคิว [${escapeHtml(target.productCode)}] ของ @${escapeHtml(
          target.commenterUsername.replace(/^@/, "")
        )} แล้ว</b>`,
        promHandle
          ? `⚡ <b>เลื่อนคิวอัตโนมัติ:</b> เลื่อน <b>@${escapeHtml(
              promHandle.replace(/^@/, "")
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
