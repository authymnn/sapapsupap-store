import sharp from "sharp";
import type { WebOrderRecord } from "./web-orders";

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
  const isBankApi = order.slip?.verificationTier === "bank_api";
  const verifyBadge = isBankApi
    ? `✅ <b>ตรวจสลิปผ่านธนาคารแล้ว (${escapeHtml(
        order.slip?.bankApiProvider?.toUpperCase() || "BANK API"
      )})</b> — ยอดตรง ฿${order.grandTotal.toLocaleString()} + บัญชีตรง + ไม่ซ้ำ`
    : `🟡 <b>ตรวจ Mini-QR สลิปธนาคารผ่าน + ไม่ซ้ำ</b>\n⚠️ <i>เช็กยอดเข้าแอปถุงเงิน ฿${order.grandTotal.toLocaleString()} เทียบกับรูปสลิปด้านบนด้วยนะครับ</i>`;

  const itemLines = order.items
    .map((it, idx) => {
      const colorPart = it.color ? `สี${escapeHtml(it.color)} · ` : "";
      return [
        `<b>${idx + 1}. [${escapeHtml(it.code)}]</b> ${escapeHtml(it.title)}`,
        `   └ ${colorPart}${escapeHtml(it.size)} · <b>฿${it.price.toLocaleString()}</b>`,
        `   └ <a href="${escapeHtml(it.igPermalink)}">เปิดโพสต์ IG</a>`,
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
    lines.push(
      `🏦 ธนาคารผู้โอน: ${escapeHtml(order.slip.sendingBankName)}`,
      `🔖 เลขอ้างอิงสลิป: <code>${escapeHtml(order.slip.transRef)}</code>`
    );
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
    `📦 <b>รายการสินค้า (${order.items.length} ชิ้น)</b>`,
    itemLines,
    ``,
    `💰 <b>สรุปยอดชำระ</b>`,
    `• ค่าสินค้า: ฿${order.subtotal.toLocaleString()}`,
    `• ค่าส่งเหมาเอกชน: +฿${order.shippingFee.toLocaleString()}`,
    `• <b>ยอดรวมสุทธิ: ฿${order.grandTotal.toLocaleString()}</b>`,
    ``,
    `🔒 <i>ระบบล็อกสินค้าบนหน้าเว็บให้แล้ว · จัดการออเดอร์ที่ https://sapapsupap-store.vercel.app/admin</i>`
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
          `เมื่อลูกค้าโอนผ่าน QR หน้าเว็บและแนบสลิป ระบบจะส่งรูปสลิป + รายการสินค้า + ที่อยู่จัดส่งเข้ามาที่กลุ่มนี้ทันทีครับ`,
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
