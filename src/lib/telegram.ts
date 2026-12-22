import crypto from "node:crypto";
import sharp from "sharp";
import { formatShopPackingLabel, type WebOrderRecord } from "./web-orders";

export function getTelegramWebhookSecret(): string {
  const explicit = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (explicit) return explicit;
  const seed =
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    "sapapsupap-tg-wh-2026";
  return crypto
    .createHmac("sha256", "sapapsupap-tg-webhook-secret-v1")
    .update(seed)
    .digest("hex")
    .slice(0, 40);
}

export async function replyTelegramHtmlMessage(params: {
  chatId: string | number;
  text: string;
  replyToMessageId?: number;
  replyMarkup?: Record<string, unknown>;
}): Promise<{ ok: boolean; messageId?: number; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return { ok: false, error: "Missing TELEGRAM_BOT_TOKEN" };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: params.chatId,
        text: params.text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(params.replyToMessageId
          ? { reply_parameters: { message_id: params.replyToMessageId, allow_sending_without_reply: true } }
          : {}),
        ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
      }),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: { message_id?: number };
      description?: string;
    } | null;
    if (!res.ok || !json?.ok) {
      return { ok: false, error: json?.description || `Telegram ${res.status}` };
    }
    return { ok: true, messageId: json.result?.message_id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Telegram sendMessage error" };
  }
}

export async function replyTelegramPhotoBuffer(params: {
  chatId: string | number;
  photoBuffer: Buffer;
  filename?: string;
  caption?: string;
  replyToMessageId?: number;
  replyMarkup?: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return { ok: false, error: "Missing TELEGRAM_BOT_TOKEN" };

  try {
    const form = new FormData();
    form.append("chat_id", String(params.chatId));
    if (params.caption) form.append("caption", params.caption.slice(0, 1000));
    form.append("parse_mode", "HTML");
    if (params.replyToMessageId) {
      form.append(
        "reply_parameters",
        JSON.stringify({ message_id: params.replyToMessageId, allow_sending_without_reply: true })
      );
    }
    if (params.replyMarkup) {
      form.append("reply_markup", JSON.stringify(params.replyMarkup));
    }
    form.append(
      "photo",
      new Blob([new Uint8Array(params.photoBuffer)], { type: "image/png" }),
      params.filename || "sapap-qr.png"
    );
    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return { ok: false, error: `Telegram sendPhoto (${res.status}): ${txt.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Telegram sendPhoto error" };
  }
}

export async function answerTelegramCallbackQuery(
  callbackQueryId: string,
  text?: string
): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !callbackQueryId) return;
  await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      callback_query_id: callbackQueryId,
      ...(text ? { text: text.slice(0, 180) } : {}),
    }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

export async function editTelegramMessageReplyMarkup(params: {
  chatId: string | number;
  messageId: number;
  replyMarkup?: Record<string, unknown>;
}): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return;
  await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: params.chatId,
      message_id: params.messageId,
      reply_markup: params.replyMarkup ?? { inline_keyboard: [] },
    }),
    signal: AbortSignal.timeout(6000),
  }).catch(() => {});
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatThaiDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatPhoneDisplay(phone: string): string {
  if (/^0\d{9}$/.test(phone)) {
    return `${phone.slice(0, 3)}-${phone.slice(3, 6)}-${phone.slice(6)}`;
  }
  return phone;
}

export function buildTelegramOrderHtml(order: WebOrderRecord): string {
  const tier = order.slip?.verificationTier;
  const verifyBadge =
    tier === "bank_api"
      ? `✅ <b>ตรวจสลิปผ่านระบบธนาคารแล้ว (${escapeHtml(
          order.slip?.bankApiProvider?.toUpperCase() || "BANK API"
        )})</b> — ยอดตรง ฿${order.grandTotal.toLocaleString()} + ไม่ซ้ำ`
      : tier === "ai_vision"
      ? `🤖 <b>AI ตรวจสลิปผ่านแล้ว (ยอดตรง + เวลาตรง + บัญชีตรง + QR ไม่ซ้ำ)</b>\n⚠️ <i>รอแอดมินเช็กยอดเข้าแอปถุงเงิน ฿${order.grandTotal.toLocaleString()} เพื่อยืนยันครับ</i>`
      : `🟡 <b>ตรวจ Mini-QR สลิปธนาคารผ่าน + ไม่ซ้ำ</b>\n⚠️ <i>เช็กยอดเข้าแอปถุงเงิน ฿${order.grandTotal.toLocaleString()} เทียบกับรูปสลิปด้านบนด้วยนะครับ</i>`;

  const itemLines = order.items
    .map((it, idx) => {
      const colorPart = it.color ? `สี${escapeHtml(it.color)} · ` : "";
      return [
        `<b>${idx + 1}. [${escapeHtml(it.code)}]</b> ${escapeHtml(it.title)}`,
        `   └ ${colorPart}${escapeHtml(it.size)} · <b>฿${it.price.toLocaleString()}</b>`,
        `   └ <a href="${escapeHtml(it.igPermalink)}">เปิดโพสต์ IG (กดไปเม้นต์ ยืนยัน/SOLD)</a>`,
      ].join("\n");
    })
    .join("\n");

  const lines: string[] = [
    `🛍️ <b>ออเดอร์ใหม่จ่ายผ่านเว็บ!</b> <code>#${escapeHtml(order.orderId)}</code>`,
    `🕒 ${escapeHtml(formatThaiDateTime(order.updatedAt))}`,
    ``,
    verifyBadge,
  ];

  if (order.slip) {
    if (order.slip.verifiedAmount != null) {
      lines.push(`💵 ยอดที่ AI อ่านได้: <b>฿${order.slip.verifiedAmount.toLocaleString()}</b> (ตรงยอดออเดอร์)`);
    }
    if (order.slip.slipDate) {
      lines.push(`⏱️ เวลาโอนบนสลิป: ${escapeHtml(order.slip.slipDate)}`);
    }
    if (order.slip.receiverName) {
      lines.push(`🏪 บัญชีผู้รับบนสลิป: ${escapeHtml(order.slip.receiverName)}`);
    }
    if (order.slip.aiSenderName) {
      lines.push(`👤 ชื่อผู้โอนบนสลิป: ${escapeHtml(order.slip.aiSenderName)}`);
    }
    lines.push(
      `🏦 ธนาคารผู้โอน: ${escapeHtml(order.slip.sendingBankName)}`,
      `🔖 เลขอ้างอิงสลิป: <code>${escapeHtml(order.slip.transRef)}</code>`
    );

    if (order.slip.igBotComments && order.slip.igBotComments.length > 0) {
      const codes = order.slip.igBotComments.map((c) => `[${c.code}]`).join(", ");
      lines.push(`🤖 บอทเม้นต์ <b>ติดจองแล้ว</b> บนโพสต์ IG: ${escapeHtml(codes)}`);
    }
    if (order.slip.igBotCommentErrors && order.slip.igBotCommentErrors.length > 0) {
      const errs = order.slip.igBotCommentErrors
        .map((e) => `${e.code}: ${e.error}`)
        .join("; ");
      lines.push(`⚠️ บอทเม้นต์ IG ไม่สำเร็จบางรายการ: ${escapeHtml(errs)}`);
    }
  }

  lines.push(
    ``,
    `👤 <b>ข้อมูลลูกค้า / จัดส่ง</b>`,
    `• ชื่อ: <b>${escapeHtml(order.customer.name)}</b>`,
    `• เบอร์โทร: <code>${escapeHtml(formatPhoneDisplay(order.customer.phone))}</code>`,
    `• ที่อยู่: ${escapeHtml(order.customer.address)}`
  );

  if (order.customer.igHandle) {
    lines.push(`• IG ลูกค้า: @${escapeHtml(order.customer.igHandle.replace(/^@/, ""))}`);
  }
  if (order.customer.note) {
    lines.push(`• หมายเหตุ: ${escapeHtml(order.customer.note)}`);
  }

  lines.push(
    ``,
    `📋 <b>ป้ายจ่าหน้า (แตะ 1 ครั้งเพื่อก๊อปส่งขนส่ง)</b>`,
    `<pre>${escapeHtml(formatShopPackingLabel(order))}</pre>`,
    ``,
    `📦 <b>รายการสินค้า (${order.items.length} ชิ้น)</b>`,
    itemLines,
    ``,
    `💰 <b>สรุปยอดชำระ</b>`,
    `• ค่าสินค้า: ฿${order.subtotal.toLocaleString()}`,
    `• ค่าส่งเหมาเอกชน: +฿${order.shippingFee.toLocaleString()}`,
    `• <b>ยอดรวมสุทธิ: ฿${order.grandTotal.toLocaleString()}</b>`,
    ``,
    `💡 <i>เมื่อเช็กยอดในถุงเงินตรงแล้ว เม้นต์คำว่า <b>ยืนยัน</b> หรือ <b>SOLD</b> ใต้โพสต์ IG (หรือกดยืนยันใน https://sapapsupap-store.vercel.app/admin ) เว็บจะอัปเดตเป็น <b>ขายแล้ว (SOLD)</b> อัตโนมัติครับ</i>`
  );

  return lines.join("\n");
}

export async function sendOrderToTelegram(
  order: WebOrderRecord,
  slipImageBuffer?: Buffer | null
): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const baseUrl = `https://api.telegram.org/bot${token}`;

  try {
    // 1. Send the actual Slip Photo first so admin sees it right above the full details
    if (slipImageBuffer && slipImageBuffer.length > 0) {
      let jpegBuf = slipImageBuffer;
      try {
        jpegBuf = await sharp(slipImageBuffer, { failOn: "none" })
          .rotate()
          .resize({ width: 1280, withoutEnlargement: true })
          .jpeg({ quality: 84 })
          .toBuffer();
      } catch {
        // send original buffer if sharp conversion fails
      }

      const photoCaption = [
        `🧾 สลิปออเดอร์ #${order.orderId} · ยอด ฿${order.grandTotal.toLocaleString()}`,
        order.slip?.verificationTier === "ai_vision"
          ? `🤖 AI ตรวจแล้ว: ยอดตรง ฿${(order.slip.verifiedAmount ?? order.grandTotal).toLocaleString()} · เวลา ${order.slip.slipDate || "-"}`
          : "",
        `👤 ${order.customer.name} (${formatPhoneDisplay(order.customer.phone)})`,
        order.slip
          ? `🏦 ${order.slip.sendingBankName} · Ref: ${order.slip.transRef}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 1000);

      const form = new FormData();
      form.append("chat_id", chatId);
      form.append("caption", photoCaption);
      form.append(
        "photo",
        new Blob([new Uint8Array(jpegBuf)], { type: "image/jpeg" }),
        `slip-${order.orderId}.jpg`
      );

      const photoRes = await fetch(`${baseUrl}/sendPhoto`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(12000),
      });
      if (!photoRes.ok) {
        const errText = await photoRes.text();
        console.warn("[Telegram] sendPhoto failed:", photoRes.status, errText.slice(0, 200));
      }
    }

    // 2. Send complete structured order details text
    const htmlMessage = buildTelegramOrderHtml(order);
    const msgRes = await fetch(`${baseUrl}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlMessage,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!msgRes.ok) {
      const errBody = await msgRes.text();
      return { ok: false, error: `Telegram error (${msgRes.status}): ${errBody.slice(0, 180)}` };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งข้อความ Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramTestMessage(): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text:
          `✅ <b>ทดสอบเชื่อมต่อบอทออเดอร์ สภาพสุภาพ.สโตร์ สำเร็จ!</b>\n` +
          `เมื่อลูกค้าโอนผ่าน QR หน้าเว็บและ AI ตรวจสลิปผ่าน ระบบจะเม้นต์ 🤖 ติดจองบนโพสต์ IG และส่งรูปสลิป + รายการสินค้า + ที่อยู่จัดส่งเข้ามาที่กลุ่มนี้ทันทีครับ`,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "เชื่อมต่อ Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramBatchSummary(params: {
  title: string;
  count: number;
  batchText: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const header = `📦 <b>${escapeHtml(params.title)}</b> (${params.count} ออเดอร์)\n\n`;
  // Split cleanly on numbered order blocks so sequence numbers (1., 2., 3.) NEVER break or drop!
  const chunks: string[] = [];
  const blocks = params.batchText.split(/\n\n(?=\d+\.\s|\d+\.\n|ที่อยู่จัดส่ง)/);
  let current = "";
  for (const blk of blocks) {
    const candidate = current ? `${current}\n\n${blk}` : blk;
    if (candidate.length > 3400 && current) {
      chunks.push(current);
      current = blk;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  if (chunks.length === 0) chunks.push(params.batchText.slice(0, 3400));

  try {
    for (let i = 0; i < chunks.length; i++) {
      const prefix =
        chunks.length > 1
          ? i === 0
            ? header
            : `📦 <b>${escapeHtml(params.title)} (ต่อ ${i + 1}/${chunks.length})</b>\n\n`
          : header;
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          parse_mode: "HTML",
          text: `${prefix}<pre>${escapeHtml(chunks[i])}</pre>`,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        const txt = await res.text();
        return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 180)}` };
      }
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งสรุปรอบจัดส่งเข้า Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramPendingOrderAlert(
  order: WebOrderRecord,
  expiresAtIso: string
): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const itemLines = order.items
    .map(
      (it, idx) =>
        `<b>${idx + 1}. [${escapeHtml(it.code)}]</b> ${escapeHtml(it.title)} · <b>฿${it.price.toLocaleString()}</b>\n   └ <a href="${escapeHtml(it.igPermalink)}">เปิดโพสต์ IG</a>`
    )
    .join("\n");

  const lines = [
    `⏳ <b>มีลูกค้ากำลังสั่งซื้อ (สถานะ: รอโอน 10 นาที)</b> <code>#${escapeHtml(order.orderId)}</code>`,
    `🔒 ล็อกสินค้าบนเว็บให้ลูกค้าแล้ว (ยังไม่เม้นต์ IG จนกว่าจะแนบสลิป)`,
    `⚠️ <b>ระวังออเดอร์ชนในแชท IG นะครับ!</b>`,
    `⏱️ หมดเวลาโอน: <b>${escapeHtml(formatThaiDateTime(expiresAtIso))}</b>`,
    ``,
    `👤 <b>ลูกค้า:</b> ${escapeHtml(order.customer.name)} · <code>${escapeHtml(formatPhoneDisplay(order.customer.phone))}</code>${
      order.customer.igHandle ? ` · @${escapeHtml(order.customer.igHandle.replace(/^@/, ""))}` : ""
    }`,
    ``,
    `📦 <b>รายการสินค้า (${order.items.length} ชิ้น)</b>`,
    itemLines,
    ``,
    `💰 <b>ยอดรอโอน: ฿${order.grandTotal.toLocaleString()}</b> (สินค้า ฿${order.subtotal.toLocaleString()} + ส่ง ฿${order.shippingFee})`,
    ``,
    `<i>หากเกิน 10 นาทีแล้วยังไม่แนบสลิป ระบบจะยกเลิกออเดอร์ + ปลดล็อกสินค้า + แจ้งเตือนที่นี่ให้อัตโนมัติครับ</i>`,
  ];

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text: lines.join("\n"),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแจ้งเตือนรอโอนเข้า Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramExpiredOrderAlert(
  order: WebOrderRecord
): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const codesList = order.items
    .map((it) => `• <b>[${escapeHtml(it.code)}]</b> ${escapeHtml(it.title)} (฿${it.price.toLocaleString()})`)
    .join("\n");

  const lines = [
    `⌛ <b>ยกเลิกออเดอร์อัตโนมัติ (เกิน 10 นาทีไม่แนบสลิป)</b> <code>#${escapeHtml(order.orderId)}</code>`,
    `🔓 คืนสต็อกสินค้ากลับเป็น <b>พร้อมส่ง</b> บนหน้าเว็บเรียบร้อยแล้วครับ`,
    ``,
    `👤 <b>ลูกค้า:</b> ${escapeHtml(order.customer.name)} · <code>${escapeHtml(formatPhoneDisplay(order.customer.phone))}</code>${
      order.customer.igHandle ? ` · @${escapeHtml(order.customer.igHandle.replace(/^@/, ""))}` : ""
    }`,
    ``,
    `📦 <b>สินค้าที่ปลดล็อกกลับเป็นตัวว่าง (${order.items.length} ชิ้น):</b>`,
    codesList,
    ``,
    `💰 ยอดที่ยกเลิก: ฿${order.grandTotal.toLocaleString()}`,
  ];

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text: lines.join("\n"),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแจ้งเตือนหมดเวลาเข้า Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramInStoreSoldAlert(params: {
  code: string;
  title: string;
  size: string;
  price: number | null;
  igPermalink: string;
  igCommentPosted: boolean;
  note?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const lines = [
    `🏪 <b>ปิดการขายหน้าร้านแล้ว!</b> <code>[${escapeHtml(params.code)}]</code>`,
    `• ${escapeHtml(params.title)}`,
    `• ขนาด: ${escapeHtml(params.size)}${params.price ? ` · ราคา ฿${params.price.toLocaleString()}` : ""}`,
    params.note?.trim() ? `• หมายเหตุ: ${escapeHtml(params.note.trim())}` : "",
    ``,
    `✅ ตัดสต็อก <b>SOLD</b> บนหน้าเว็บเรียบร้อย`,
    params.igCommentPosted
      ? `🤖 เม้นต์ <b>❌SOLD❌</b> ใต้โพสต์ IG อัตโนมัติแล้ว`
      : `⚠️ ยังไม่ได้เม้นต์ IG อัตโนมัติ (กรุณาเช็กโพสต์อีกครั้ง)`,
    `🔗 <a href="${escapeHtml(params.igPermalink)}">เปิดโพสต์บน Instagram</a>`,
  ].filter(Boolean);

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text: lines.join("\n"),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแจ้งเตือนขายหน้าร้านเข้า Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramPackingPhotoSheets(
  sheets: Array<{ buffer: Buffer; caption: string; pageIndex: number }>
): Promise<{ ok: boolean; sentCount: number; error?: string }> {
  if (sheets.length === 0) return { ok: true, sentCount: 0 };
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, sentCount: 0, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  let sentCount = 0;
  try {
    for (const sheet of sheets) {
      const form = new FormData();
      form.append("chat_id", chatId);
      form.append("caption", sheet.caption.slice(0, 1000));
      form.append(
        "photo",
        new Blob([new Uint8Array(sheet.buffer)], { type: "image/jpeg" }),
        `packing-sheet-${sheet.pageIndex}.jpg`
      );

      const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const errTxt = await res.text().catch(() => "");
        return {
          ok: sentCount > 0,
          sentCount,
          error: `Telegram sendPhoto (${res.status}): ${errTxt.slice(0, 160)}`,
        };
      }
      sentCount++;
    }
    return { ok: true, sentCount };
  } catch (err) {
    return {
      ok: sentCount > 0,
      sentCount,
      error: err instanceof Error ? err.message : "ส่งรูป Packing Sheet เข้า Telegram ไม่สำเร็จ",
    };
  }
}

export function formatHandleWithName(handle?: string, displayName?: string): string {
  const cleanHandle = String(handle || "").trim().replace(/^@/, "");
  const cleanName = String(displayName || "").trim();
  const showName =
    cleanName &&
    cleanName.toLowerCase() !== cleanHandle.toLowerCase() &&
    cleanName !== "ลูกค้า";
  if (cleanHandle && showName) return `@${cleanHandle} (${cleanName})`;
  if (cleanHandle) return `@${cleanHandle}`;
  if (showName) return cleanName;
  return "ไม่ระบุชื่อ";
}

export async function sendTelegramIgCommentQueueAlert(params: {
  queueId?: number;
  queueNumber: number;
  productCode: string;
  productTitle: string;
  productPrice: number | null;
  shippingFee: number;
  commenterUsername: string;
  commenterName?: string;
  commentText: string;
  igPermalink?: string;
  publicReplyPosted?: boolean;
  privateDmSent: boolean;
  privateDmError?: string;
  accumulatedCodes?: string[];
  accumulatedSubtotal?: number | null;
  ccStrikes?: number;
  earlierIgCommenter?: {
    username: string;
    text: string;
    note?: string;
  };
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const handle = params.commenterUsername.replace(/^@/, "");
  const customerDisplay = formatHandleWithName(handle, params.commenterName);
  const isFirst = params.queueNumber === 1;
  const accCodes = params.accumulatedCodes ?? [];
  const hasMulti = isFirst && accCodes.length > 1;
  const bundleGrandTotal =
    params.accumulatedSubtotal && params.accumulatedSubtotal > 0
      ? params.accumulatedSubtotal + params.shippingFee
      : null;

  const lines = [
    isFirst
      ? `🔥 <b>ลูกค้าเม้นต์ F — คิว 1!</b> <code>[${escapeHtml(params.productCode || "IG")}]</code>`
      : `⏳ <b>ลูกค้าเม้นต์ F — คิว ${params.queueNumber}</b> <code>[${escapeHtml(params.productCode || "IG")}]</code>`,
    `• สินค้า: ${escapeHtml(params.productTitle || params.productCode)}${
      params.productPrice ? ` · ฿${params.productPrice.toLocaleString()}` : ""
    }`,
    `• ลูกค้า: <b>${escapeHtml(customerDisplay)}</b> (เม้นต์: "${escapeHtml(
      params.commentText.slice(0, 60)
    )}")`,
    !isFirst && params.earlierIgCommenter
      ? `• 🛡️ <b>ตรวจพบคนเม้นต์ก่อนหน้าบน IG:</b> <b>@${escapeHtml(
          params.earlierIgCommenter.username.replace(/^@/, "")
        )}</b> (เม้นต์: "${escapeHtml(params.earlierIgCommenter.text.slice(0, 45))}")${
          params.earlierIgCommenter.note
            ? ` — ${escapeHtml(params.earlierIgCommenter.note)}`
            : ""
        }`
      : "",
    params.ccStrikes && params.ccStrikes > 0
      ? `⚠️ <b>เตือน CF NO CC:</b> ลูกค้าคนนี้เคยลบเม้นต์ F มาแล้ว <b>${params.ccStrikes} ครั้ง</b>`
      : "",
    hasMulti
      ? `• 🛍️ สะสมคิว 1 แล้ว <b>${accCodes.length} ชิ้น</b>: <code>${escapeHtml(
          accCodes.join(", ")
        )}</code>${
          bundleGrandTotal
            ? ` (รวมส่ง ฿${bundleGrandTotal.toLocaleString()})`
            : ""
        }`
      : "",
    params.publicReplyPosted === false
      ? `• ตอบใต้โพสต์: ปิดไว้ (โหมดปลอดภัย — ทักแชท DM อย่างเดียว)`
      : `• ตอบใต้โพสต์: 🤖 คิว ${params.queueNumber} รอแอดมินยืนยันแล้ว`,
    isFirst
      ? params.privateDmSent
        ? `• แชท IG: ✅ แจ้งคิว 1 ในแชทแล้ว (แจ้งลูกค้าว่า F เพิ่มได้ หรือพิมพ์ "ยืนยัน" เพื่อรับยอดรวม + รูป QR ทันที)`
        : `• แชท IG: ⚠️ ทักแชทอัตโนมัติไม่สำเร็จ (${escapeHtml(
            params.privateDmError || "Meta ปฏิเสธ"
          )}) — แอดมินกดทักลูกค้าที่ https://ig.me/m/${encodeURIComponent(handle)}`
      : `• แชท IG: รอคิว 1 ก่อน (หากคิว 1 หลุด บอทจะเลื่อนให้อัตโนมัติ หรือกดปุ่มด้านล่างได้เลย)`,
    isFirst
      ? `💡 <i>ตอบกลับข้อความนี้พิมพ์ <code>/ยืนยัน</code> หรือ <code>cf</code> (หรือกดปุ่มด้านล่าง) เพื่อรวมยอด + ส่งรูป QR ให้ลูกค้าทันที</i>`
      : "",
    params.igPermalink
      ? `🔗 <a href="${escapeHtml(params.igPermalink)}">เปิดโพสต์ IG</a> · <a href="https://sapapsupap-store.vercel.app/admin">เปิดหน้า /admin</a>`
      : `👉 <a href="https://sapapsupap-store.vercel.app/admin">เปิดหน้า /admin</a>`,
  ].filter(Boolean);

  const validIgHandle = /^[a-zA-Z0-9._]{2,35}$/.test(handle) ? handle : "";
  const inlineKeyboard: Array<Array<Record<string, string>>> = [];

  if (params.queueId && params.queueId > 0) {
    if (isFirst) {
      inlineKeyboard.push([
        {
          text:
            accCodes.length > 1
              ? `✅ ยืนยันรวม ${accCodes.length} ชิ้น + ส่ง QR`
              : `✅ ยืนยัน + ส่งรูป QR ให้ลูกค้า`,
          callback_data: `cf_q:${params.queueId}`,
        },
      ]);
      const row2: Array<Record<string, string>> = [
        { text: `❌ ยกเลิกคิว (เลื่อนคิว 2)`, callback_data: `cc_q:${params.queueId}` },
      ];
      if (validIgHandle) {
        row2.push({ text: `💬 แชท @${validIgHandle}`, url: `https://ig.me/m/${validIgHandle}` });
      }
      inlineKeyboard.push(row2);
    } else {
      const row: Array<Record<string, string>> = [
        { text: `⚡ ทักส่งรูป QR ให้คิวนี้`, callback_data: `pr_q:${params.queueId}` },
      ];
      if (validIgHandle) {
        row.push({ text: `💬 แชท IG`, url: `https://ig.me/m/${validIgHandle}` });
      }
      inlineKeyboard.push(row);
    }
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text: lines.join("\n"),
        disable_web_page_preview: true,
        ...(inlineKeyboard.length > 0
          ? { reply_markup: { inline_keyboard: inlineKeyboard } }
          : {}),
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแจ้งเตือนคิว F เข้า Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramIgDmAutoOrderAlert(params: {
  orderSeq: number;
  igHandle?: string;
  igDisplayName?: string;
  customerName: string;
  phone: string;
  itemCodes: string[];
  packingBlock: string;
  slipBankName?: string;
  slipTransRef?: string;
  slipAmount?: number | null;
  slipDateRaw?: string;
  slipRecipientName?: string;
  dmSentOk: boolean;
  dmError?: string;
  usedSavedAddress?: boolean;
  slipImageBuffer?: Buffer | null;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const baseUrl = `https://api.telegram.org/bot${token}`;

  try {
    // 1. Send customer's actual Slip Photo first (just like web checkout!)
    if (params.slipImageBuffer && params.slipImageBuffer.length > 0) {
      let jpegBuf = params.slipImageBuffer;
      try {
        jpegBuf = await sharp(params.slipImageBuffer, { failOn: "none" })
          .rotate()
          .resize({ width: 1280, withoutEnlargement: true })
          .jpeg({ quality: 84 })
          .toBuffer();
      } catch {
        // fallback to raw buffer
      }

      const caption = [
        `🧾 สลิปออเดอร์แชท IG #${params.orderSeq}${
          params.slipAmount ? ` · ยอด ฿${params.slipAmount.toLocaleString()}` : ""
        }`,
        `👤 ${params.customerName}${
          params.igHandle ? ` (@${params.igHandle.replace(/^@/, "")})` : ""
        } · ${formatPhoneDisplay(params.phone)}`,
        params.slipBankName
          ? `🏦 ${params.slipBankName}${params.slipTransRef ? ` · Ref: ${params.slipTransRef}` : ""}`
          : "",
        params.slipDateRaw ? `⏱️ เวลาบนสลิป: ${params.slipDateRaw}` : "",
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 1000);

      const form = new FormData();
      form.append("chat_id", chatId);
      form.append("caption", caption);
      form.append(
        "photo",
        new Blob([new Uint8Array(jpegBuf)], { type: "image/jpeg" }),
        `ig-slip-${params.orderSeq}.jpg`
      );
      await fetch(`${baseUrl}/sendPhoto`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(12000),
      }).catch((err) => console.warn("[Telegram] IG DM sendPhoto warning:", err));
    }

    const codesDisplay =
      params.itemCodes.length > 0 ? params.itemCodes.join(", ") : "(ดูรหัสในแชท)";
    const lines = [
      `📩 <b>ออเดอร์ใหม่จากแชท IG (${
        params.usedSavedAddress ? "สลิป + ดึงที่อยู่เดิมอัตโนมัติ!" : "สลิป + ที่อยู่ครบ!"
      })</b> <code>#${params.orderSeq}</code>`,
      `🕒 ${escapeHtml(formatThaiDateTime(new Date().toISOString()))}`,
      params.usedSavedAddress
        ? `♻️ <i>ใช้ที่อยู่เดิมจากประวัติลูกค้าในฐานข้อมูลอัตโนมัติ</i>`
        : "",
      params.igHandle
        ? `👤 ลูกค้า IG: <b>${escapeHtml(
            formatHandleWithName(params.igHandle, params.igDisplayName)
          )}</b>`
        : `👤 ลูกค้า: <b>${escapeHtml(params.customerName)}</b>`,
      params.igHandle && params.customerName
        ? `📦 ชื่อผู้รับ: ${escapeHtml(params.customerName)}`
        : "",
      `👕 รหัสสินค้า: <b>${escapeHtml(codesDisplay)}</b>`,
      params.slipAmount
        ? `💵 ยอดที่อ่านจากสลิป: <b>฿${params.slipAmount.toLocaleString()}</b>`
        : "",
      params.slipBankName
        ? `🏦 ธนาคาร: ${escapeHtml(params.slipBankName)}${
            params.slipTransRef ? ` (Ref: <code>${escapeHtml(params.slipTransRef)}</code>)` : ""
          }`
        : "",
      params.slipDateRaw ? `⏱️ เวลาโอนบนสลิป: ${escapeHtml(params.slipDateRaw)}` : "",
      params.slipRecipientName
        ? `🏪 บัญชีผู้รับบนสลิป: ${escapeHtml(params.slipRecipientName)}`
        : "",
      params.dmSentOk
        ? `✅ ส่งสรุปออเดอร์ที่ #${params.orderSeq} ให้ลูกค้าในแชท IG อัตโนมัติแล้ว + บันทึกเข้าหน้ารอจัดส่ง (/admin) แล้ว`
        : `⚠️ บันทึกเข้าหน้ารอจัดส่งแล้ว แต่ส่งสรุปเข้าแชทลูกค้าไม่สำเร็จ (${escapeHtml(
            params.dmError || "ไม่ทราบสาเหตุ"
          )})`,
      ``,
      `📋 <b>สรุปออเดอร์ (แตะ 1 ครั้งเพื่อก๊อป)</b>`,
      `<pre>${escapeHtml(params.packingBlock)}</pre>`,
    ].filter(Boolean);

    const res = await fetch(`${baseUrl}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text: lines.join("\n"),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแจ้งเตือนออเดอร์แชท IG เข้า Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramIgBundleConfirmedAlert(params: {
  triggeredBy: "customer" | "admin";
  igHandle: string;
  customerName?: string;
  itemCodes: string[];
  subtotal: number | null;
  shippingFee: number;
  grandTotal: number | null;
  dmSent: boolean;
  qrSent: boolean;
  dmError?: string;
  outrankedNotes?: string[];
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const customerDisplay = formatHandleWithName(params.igHandle, params.customerName);
  const header =
    params.triggeredBy === "customer"
      ? `🧾 <b>ลูกค้าพิมพ์ "ยืนยัน" รวมยอด + รับรูป QR แล้ว!</b>`
      : `✅ <b>แอดมินยืนยันรวมยอดคิว F ส่งให้ลูกค้าแล้ว!</b>`;

  const lines = [
    header,
    `• ลูกค้า: <b>${escapeHtml(customerDisplay)}</b>`,
    `• รายการทั้งหมด (${params.itemCodes.length} ชิ้น): <code>${escapeHtml(
      params.itemCodes.join(", ")
    )}</code>`,
    params.grandTotal
      ? `• ยอดรวมสุทธิ: <b>฿${params.grandTotal.toLocaleString()}</b> (สินค้า ฿${(
          params.subtotal ?? 0
        ).toLocaleString()} + ส่ง ฿${params.shippingFee})`
      : `• ค่าส่งเหมา ฿${params.shippingFee}`,
    params.dmSent
      ? params.qrSent
        ? `• แชท IG: ✅ ส่งสรุปรวมยอด + รูป QR ถุงเงินเข้าแชทลูกค้าแล้ว รอลูกค้าโอนส่งสลิป + ที่อยู่ครับ`
        : `• แชท IG: ✅ ส่งสรุปรวมยอดพร้อมลิงก์รูป QR เข้าแชทลูกค้าแล้ว`
      : `• แชท IG: ⚠️ ยังส่งอัตโนมัติไม่ได้ (${escapeHtml(
          params.dmError || "ลูกค้ายังไม่เคยตอบกลับในแชท"
        )}) — แอดมินก๊อปข้อความ+รูป QR ส่งในหน้า /admin ได้เลย`,
    ...(params.outrankedNotes && params.outrankedNotes.length > 0
      ? [
          ``,
          `🛡️ <b>ตัดรายการที่มีคนเม้นต์ก่อนหน้าบน IG ออกอัตโนมัติ:</b>`,
          ...params.outrankedNotes.map((n) => `• ${escapeHtml(n)}`),
        ]
      : []),
  ];

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text: lines.join("\n"),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแจ้งเตือนรวมยอดเข้า Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramIgDeletedAndPromotedAlert(params: {
  reason: "deleted_comment" | "admin_cancelled";
  productCode: string;
  productTitle?: string;
  cancelledUsername: string;
  cancelledName?: string;
  cancelledQueueNum: number;
  ccStrikes: number;
  promotedUsername?: string;
  promotedName?: string;
  promotedFromQueue?: number;
  promotedDmSent?: boolean;
  promotedDmError?: string;
  replacedByNewCommenter?: string;
  replacedByNewName?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const cancelledHandle = params.cancelledUsername.replace(/^@/, "");
  const cancelledDisplay = formatHandleWithName(cancelledHandle, params.cancelledName);
  const promotedHandle = params.promotedUsername?.replace(/^@/, "") || "";
  const promotedDisplay = promotedHandle
    ? formatHandleWithName(promotedHandle, params.promotedName)
    : "";
  const newHandle = params.replacedByNewCommenter?.replace(/^@/, "") || "";
  const newDisplay = newHandle ? formatHandleWithName(newHandle, params.replacedByNewName) : "";

  const lines = [
    params.reason === "deleted_comment"
      ? `🚨 <b>ตรวจพบลูกค้าลบเม้นต์ F!</b> <code>[${escapeHtml(params.productCode || "IG")}]</code>`
      : `🔄 <b>แอดมินยกเลิกคิว F</b> <code>[${escapeHtml(params.productCode || "IG")}]</code>`,
    params.productTitle ? `• สินค้า: ${escapeHtml(params.productTitle)}` : "",
    `• ผู้ยกเลิก (คิว ${params.cancelledQueueNum}): <b>${escapeHtml(cancelledDisplay)}</b>${
      params.reason === "deleted_comment" && params.ccStrikes > 0
        ? ` — <b>สะสมลบเม้นต์แล้ว ${params.ccStrikes} ครั้ง</b>`
        : ""
    }`,
    promotedHandle
      ? `⚡ <b>เลื่อนคิวอัตโนมัติ:</b> เลื่อน <b>${escapeHtml(promotedDisplay)}</b> (จากคิว ${
          params.promotedFromQueue ?? 2
        }) ขึ้นเป็น <b>คิว 1</b> แล้ว!`
      : newHandle
      ? `⚡ <b>เลื่อนสิทธิ์อัตโนมัติ:</b> ให้คนเม้นต์ใหม่ <b>${escapeHtml(newDisplay)}</b> ได้สิทธิ์ <b>คิว 1</b> ทันที!`
      : `• ไม่มีคิว 2 รออยู่ — สินค้ากลับเป็นคิวว่างพร้อมรับ F ใหม่`,
    promotedHandle
      ? params.promotedDmSent
        ? `• แชท IG คิวใหม่: ✅ ตอบใต้เม้นต์ + ทักแชทแจ้ง ${escapeHtml(promotedDisplay)} แล้ว`
        : `• แชท IG คิวใหม่: ⚠️ ทักแชทไม่สำเร็จ (${escapeHtml(
            params.promotedDmError || "Meta ปฏิเสธ"
          )}) — กดทักที่ https://ig.me/m/${encodeURIComponent(promotedHandle)}`
      : "",
  ].filter(Boolean);

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text: lines.join("\n"),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      const txt = await res.text();
      return { ok: false, error: `Telegram error (${res.status}): ${txt.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแจ้งเตือนลบเม้นต์เข้า Telegram ไม่สำเร็จ",
    };
  }
}

export async function sendTelegramIg1HourReminderAlert(params: {
  queueId: number;
  igHandle: string;
  customerName?: string;
  itemCodes: string[];
  subtotal: number | null;
  shippingFee: number;
  dmSent: boolean;
  dmError?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: "ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };
  }

  const cleanHandle = params.igHandle.replace(/^@/, "");
  const display = formatHandleWithName(cleanHandle, params.customerName);
  const validHandle = /^[a-zA-Z0-9._]{2,35}$/.test(cleanHandle) ? cleanHandle : "";
  const totalStr =
    params.subtotal && params.subtotal > 0
      ? ` (รวมส่ง ฿${(params.subtotal + params.shippingFee).toLocaleString()})`
      : "";

  const lines = [
    `⏰ <b>ลูกค้า F เกิน 1 ชม. แล้วยังไม่กดยืนยันสรุปยอด</b>`,
    `• ลูกค้า: <b>${escapeHtml(display)}</b>`,
    `• รายการคิว 1 (${params.itemCodes.length} ชิ้น): <code>${escapeHtml(
      params.itemCodes.join(", ")
    )}</code>${totalStr}`,
    params.dmSent
      ? `• แชท IG: ✅ บอททักถามซ้ำให้แล้วว่า "ให้แอดมินสรุปยอดส่ง QR ให้เลยไหมครับ"`
      : `• แชท IG: ⚠️ ทักซ้ำอัตโนมัติไม่ได้ (ลูกค้ายังไม่เคยตอบกลับ ติดกฎ 24 ชม. Meta) — แอดมินกดทักหรือยกเลิกคิวด้านล่างได้เลย`,
  ];

  const inlineKeyboard: Array<Array<Record<string, string>>> = [
    [{ text: `✅ ยืนยันส่งยอด + QR เลย`, callback_data: `cf_q:${params.queueId}` }],
    [
      { text: `❌ ยกเลิกคิว (เลื่อนคิว 2)`, callback_data: `cc_q:${params.queueId}` },
      ...(validHandle
        ? [{ text: `💬 แชท @${validHandle}`, url: `https://ig.me/m/${validHandle}` }]
        : []),
    ],
  ];

  return replyTelegramHtmlMessage({
    chatId,
    text: lines.join("\n"),
    replyMarkup: { inline_keyboard: inlineKeyboard },
  });
}

export async function sendTelegramIgQueueBlockedAlert(params: {
  triggeredBy: "customer" | "admin";
  blockedHandle: string;
  blockedName?: string;
  blockedItems: Array<{
    productCode: string;
    reasonText: string;
  }>;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId || params.blockedItems.length === 0) {
    return { ok: false, error: "Skipped" };
  }

  const blockedDisplay = formatHandleWithName(params.blockedHandle, params.blockedName);
  const itemLines = params.blockedItems.map(
    (it) => `• <code>[${escapeHtml(it.productCode || "IG")}]</code> — ${escapeHtml(it.reasonText)}`
  );

  const lines = [
    `🛡️ <b>ระบบป้องกันคิวชน — ระงับการส่ง QR อัตโนมัติ!</b>`,
    `• ผู้พยายามรวมยอด (${
      params.triggeredBy === "customer" ? 'ลูกค้าพิมพ์ "ยืนยัน"' : "แอดมินกดยืนยัน"
    }): <b>${escapeHtml(blockedDisplay)}</b>`,
    ...itemLines,
    ``,
    `✅ <b>ไม่ได้ส่งรูป QR โอนเงินให้คิวหลัง</b> และปรับลำดับคิวในหน้า /admin ให้ตรงกับคอมเมนต์จริงบน IG แล้วครับ`,
  ];

  return replyTelegramHtmlMessage({
    chatId,
    text: lines.join("\n"),
  });
}

export async function sendTelegramIgAddressUpdatedAlert(params: {
  orderSeq?: number | null;
  igHandle?: string;
  igDisplayName?: string;
  customerName: string;
  itemCodes: string[];
  packingBlock: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return { ok: false, error: "Missing Telegram config" };

  const display = formatHandleWithName(params.igHandle, params.igDisplayName);
  const seqLabel = params.orderSeq ? ` #${params.orderSeq}` : "";
  const lines = [
    `✏️ <b>ลูกค้าแจ้งเปลี่ยนที่อยู่จัดส่งใหม่${escapeHtml(seqLabel)}</b>`,
    `• ลูกค้า: <b>${escapeHtml(display)}</b> (${escapeHtml(params.customerName)})`,
    params.itemCodes.length > 0
      ? `• รหัสสินค้า: <code>${escapeHtml(params.itemCodes.join(", "))}</code>`
      : "",
    `✅ อัปเดตที่อยู่ใหม่ในหน้ารอจัดส่ง (/admin) และฐานข้อมูลลูกค้าแล้วครับ`,
    ``,
    `📋 <b>ที่อยู่จัดส่งใหม่ (แตะเพื่อก๊อป)</b>`,
    `<pre>${escapeHtml(params.packingBlock)}</pre>`,
  ].filter(Boolean);

  return replyTelegramHtmlMessage({
    chatId,
    text: lines.join("\n"),
  });
}

export async function downloadTelegramFileBuffer(fileId: string): Promise<Buffer | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !fileId) return null;
  try {
    const metaRes = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!metaRes.ok) return null;
    const metaJson = (await metaRes.json().catch(() => null)) as {
      ok?: boolean;
      result?: { file_path?: string };
    } | null;
    const filePath = metaJson?.result?.file_path;
    if (!filePath) return null;

    const dlRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!dlRes.ok) return null;
    const arr = await dlRes.arrayBuffer();
    if (arr.byteLength < 200 || arr.byteLength > 15 * 1024 * 1024) return null;
    return Buffer.from(arr);
  } catch {
    return null;
  }
}

export async function sendTelegramIg24hFinalWarningAlert(params: {
  queueId: number;
  igHandle: string;
  customerName?: string;
  itemCodes: string[];
  stage: "f_pending" | "awaiting_pay";
  dmSent: boolean;
  dmError?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return { ok: false, error: "Missing Telegram config" };

  const cleanHandle = params.igHandle.replace(/^@/, "");
  const display = formatHandleWithName(cleanHandle, params.customerName);
  const validHandle = /^[a-zA-Z0-9._]{2,35}$/.test(cleanHandle) ? cleanHandle : "";
  const stageLabel =
    params.stage === "awaiting_pay" ? "ยืนยันแล้วแต่ยังไม่โอน" : "F แล้วแต่ยังไม่กดยืนยัน";

  const lines = [
    `⚠️ <b>แจ้งเตือนครั้งสุดท้าย (ครบ 24 ชม.) — ${stageLabel}</b>`,
    `• ลูกค้า: <b>${escapeHtml(display)}</b>`,
    `• รายการ (${params.itemCodes.length} ชิ้น): <code>${escapeHtml(
      params.itemCodes.join(", ")
    )}</code>`,
    params.dmSent
      ? `• แชท IG: ✅ ส่งข้อความเตือนครั้งสุดท้ายแล้ว (หากไม่ตอบกลับ/ส่งสลิปใน <b>1 ชม.</b> ระบบจะยกเลิกคิวอัตโนมัติ)`
      : `• แชท IG: ⚠️ ส่ง DM อัตโนมัติไม่ได้ (${escapeHtml(
          params.dmError || "ติดกรอบ 24 ชม. Meta"
        )}) — ระบบจะรอ 1 ชม. แล้วยกเลิกคิวอัตโนมัติ`,
  ];

  const inlineKeyboard: Array<Array<Record<string, string>>> = [
    [
      { text: `✅ ยืนยัน/ส่ง QR`, callback_data: `cf_q:${params.queueId}` },
      { text: `❌ ยกเลิกคิวเลย`, callback_data: `cc_q:${params.queueId}` },
    ],
    ...(validHandle
      ? [[{ text: `💬 เปิดแชท @${validHandle}`, url: `https://ig.me/m/${validHandle}` }]]
      : []),
  ];

  return replyTelegramHtmlMessage({
    chatId,
    text: lines.join("\n"),
    replyMarkup: { inline_keyboard: inlineKeyboard },
  });
}
