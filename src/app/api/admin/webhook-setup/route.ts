import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { getRecentWebhookLogs } from "@/lib/cart-orders";

export const dynamic = "force-dynamic";

const DEFAULT_VERIFY_TOKEN = "sapapsupap_ig_verify_2026";

export async function GET() {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  return NextResponse.json({
    callbackUrl: "https://sapapsupap-store.vercel.app/api/ig-webhook",
    verifyToken: process.env.IG_WEBHOOK_VERIFY_TOKEN?.trim() || DEFAULT_VERIFY_TOKEN,
    hasIgToken: Boolean(process.env.IG_ACCESS_TOKEN?.trim()),
    igUserId: process.env.IG_USER_ID?.trim() || "17841464540746251",
    recentLogs: getRecentWebhookLogs(),
  });
}

/**
 * Configures Instagram Icebreakers on @sapapsupap.store so even brand-new customers
 * opening an ig.me/m/sapapsupap.store?ref=cart_xxx link trigger messaging_postbacks!
 */
export async function POST() {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) {
    return NextResponse.json({ ok: false, error: "ยังไม่ได้ตั้งค่า IG_ACCESS_TOKEN" }, { status: 400 });
  }

  const isUnifiedFacebookToken = token.startsWith("EAA");
  const baseHost = isUnifiedFacebookToken
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";
  const igUserId = process.env.IG_USER_ID?.trim() || "me";

  try {
    const res = await fetch(
      `${baseHost}/${encodeURIComponent(igUserId)}/messenger_profile?platform=instagram`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          platform: "instagram",
          ice_breakers: [
            {
              call_to_actions: [
                {
                  question: "🛍️ ส่งรายการจากตะกร้าเว็บ สภาพสุภาพ.สโตร์",
                  payload: "SAPAP_CART_START",
                },
                {
                  question: "👕 สอบถามไซส์ / สินค้าที่ยังว่าง",
                  payload: "SAPAP_ASK_STOCK",
                },
              ],
              locale: "default",
            },
          ],
        }),
        signal: AbortSignal.timeout(10000),
      }
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: data?.error?.message || `Meta API error (${res.status})`,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      message: "ตั้งค่าปุ่ม Icebreaker บนแชท @sapapsupap.store เรียบร้อยแล้ว!",
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "เชื่อมต่อ Meta API ไม่สำเร็จ" },
      { status: 500 }
    );
  }
}
