import type { WebOrderItem } from "./web-orders";

export interface IgBotCommentOutcome {
  posted: Array<{ code: string; igPostId: string; commentId: string }>;
  errors: Array<{ code: string; error: string }>;
}

/**
 * Extracts raw numeric Instagram Media ID from a ProductRecord id
 * (handles both normal "prod_181183..." and multi-hat "prod_181183..._hat_18").
 */
export function extractIgPostIdFromProductId(productId: string): {
  igPostId: string | null;
  hatNumber: string | null;
} {
  const hatMatch = productId.match(/^prod_(\d+)_hat_(\d+)$/);
  if (hatMatch) {
    return { igPostId: hatMatch[1], hatNumber: hatMatch[2] };
  }
  const normalMatch = productId.match(/^prod_(\d+)$/);
  if (normalMatch) {
    return { igPostId: normalMatch[1], hatNumber: null };
  }
  if (/^\d+$/.test(productId)) {
    return { igPostId: productId, hatNumber: null };
  }
  return { igPostId: null, hatNumber: null };
}

/**
 * Posts a clearly identifiable Bot Comment on each ordered item's Instagram post
 * using @sapapsupap.store's Graph API token (instagram_manage_comments).
 *
 * IMPORTANT: Intentionally NEVER includes "ยืนยัน" or "SOLD" so it only triggers "reserved"
 * until the human admin manually replies "ยืนยัน" / "SOLD" to mark the item sold.
 */
export async function postIgBotReservedComments(
  items: WebOrderItem[],
  orderId: string
): Promise<IgBotCommentOutcome> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) {
    return {
      posted: [],
      errors: [{ code: "SYSTEM", error: "IG_ACCESS_TOKEN ไม่พร้อมใช้งาน" }],
    };
  }

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  const posted: IgBotCommentOutcome["posted"] = [];
  const errors: IgBotCommentOutcome["errors"] = [];

  await Promise.all(
    items.map(async (item) => {
      const { igPostId, hatNumber } = extractIgPostIdFromProductId(item.id);
      if (!igPostId) {
        errors.push({ code: item.code, error: "ไม่พบ IG Post ID" });
        return;
      }

      const message = hatNumber
        ? `🤖 [บอทเว็บ] หมวกใบที่ #${hatNumber} ติดจองแล้ว (#${orderId}) · AI ตรวจสลิปเบื้องต้นผ่าน รอแอดมินเช็กยอดครับ ⏳`
        : `🤖 [บอทเว็บ] ติดจองแล้ว (#${orderId}) · AI ตรวจสลิปเบื้องต้นผ่าน รอแอดมินเช็กยอดครับ ⏳`;

      try {
        const params = new URLSearchParams({
          message,
          access_token: token,
        });
        const res = await fetch(`${baseHost}/${encodeURIComponent(igPostId)}/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: params.toString(),
          signal: AbortSignal.timeout(9000),
        });
        const data = (await res.json().catch(() => null)) as {
          id?: string;
          error?: { message?: string };
        } | null;

        if (!res.ok || !data?.id) {
          errors.push({
            code: item.code,
            error: data?.error?.message || `IG API ${res.status}`,
          });
          return;
        }

        posted.push({
          code: item.code,
          igPostId,
          commentId: data.id,
        });
      } catch (err) {
        errors.push({
          code: item.code,
          error: err instanceof Error ? err.message : "คอมเมนต์ IG ไม่สำเร็จ",
        });
      }
    })
  );

  return { posted, errors };
}
