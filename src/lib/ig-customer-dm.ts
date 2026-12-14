import {
  findCustomerByIgHandle,
  formatShopPackingLabel,
  getCustomerByPhone,
  type WebOrderRecord,
} from "./web-orders";

export function buildShopOrderIgDmBubbles(
  order: WebOrderRecord,
  mode: "pending_review" | "confirmed"
): [string, string] {
  const greeting =
    mode === "confirmed"
      ? `รับยอดเรียบร้อย ขอบคุณที่อุดหนุนกันครับ\nจัดส่งแล้วจะแจ้งไปนะครับ📩\n\nSAPAPSUPAP.STORE\nสภาพสุภาพ.สโตร์`
      : `รับยอดเบื้องต้นเรียบร้อย ขอบคุณที่อุดหนุนกันครับ\nรอแอดมินเช็กยอดและจัดส่งแล้วจะแจ้งไปนะครับ📩\n\nSAPAPSUPAP.STORE\nสภาพสุภาพ.สโตร์`;

  const packingBlock = formatShopPackingLabel(order);
  const recapBubble = `${packingBlock}\n\nออเดอร์ #${order.orderId} · ยอดรวม ฿${order.grandTotal.toLocaleString()}`;
  return [greeting, recapBubble];
}

export async function sendIgDmTextToIgsid(
  recipientIgsid: string,
  text: string,
  overrideIgAccountId?: string
): Promise<{ ok: boolean; error?: string; outside24h?: boolean }> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return { ok: false, error: "Missing IG_ACCESS_TOKEN" };

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";
  const igUserId =
    process.env.IG_USER_ID?.trim() || overrideIgAccountId?.trim() || "me";

  try {
    const res = await fetch(`${baseHost}/${encodeURIComponent(igUserId)}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        recipient: { id: recipientIgsid },
        message: { text: text.slice(0, 950) },
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      const outside24h =
        errText.includes("2018278") ||
        errText.includes("outside the allowed window") ||
        errText.includes("(#10)");
      return {
        ok: false,
        outside24h,
        error: `Meta DM ${res.status}: ${errText.slice(0, 200)}`,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแชท IG ไม่สำเร็จ",
    };
  }
}

/**
 * Attempts to send the exact shop-style 2-bubble order summary directly into the customer's IG DM.
 * Works automatically whenever the customer's IGSID is known (from IG DM history or webhook)
 * AND they have messaged @sapapsupap.store within Meta's 24-hour messaging window.
 */
export async function sendWebOrderSummaryToCustomerIgDm(
  order: WebOrderRecord,
  mode: "pending_review" | "confirmed",
  explicitIgsid?: string | null
): Promise<{
  sent: boolean;
  reason: "sent" | "no_igsid" | "outside_24h" | "error";
  error?: string;
}> {
  let igsid = explicitIgsid?.trim() || "";

  if (!igsid) {
    const byPhone = await getCustomerByPhone(order.customer.phone);
    if (byPhone?.igScopedId) {
      igsid = byPhone.igScopedId;
    } else if (order.customer.igHandle) {
      const byIg = await findCustomerByIgHandle(order.customer.igHandle);
      if (byIg?.igScopedId) igsid = byIg.igScopedId;
    }
  }

  if (!igsid) {
    return { sent: false, reason: "no_igsid" };
  }

  const [bubble1, bubble2] = buildShopOrderIgDmBubbles(order, mode);
  const res1 = await sendIgDmTextToIgsid(igsid, bubble1);
  if (!res1.ok) {
    return {
      sent: false,
      reason: res1.outside24h ? "outside_24h" : "error",
      error: res1.error,
    };
  }

  await sendIgDmTextToIgsid(igsid, bubble2);
  return { sent: true, reason: "sent" };
}
