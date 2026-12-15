import { NextResponse } from "next/server";
import { expireStalePendingOrders } from "@/lib/order-expiry";
import { getWebOrder } from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { orderId?: string };
    const orderId = String(body.orderId || "").trim();

    const { expiredOrderIds } = await expireStalePendingOrders({
      force: true,
      specificOrderId: orderId || undefined,
    });

    if (!orderId) {
      return NextResponse.json({
        ok: true,
        expiredCount: expiredOrderIds.length,
        expiredOrderIds,
      });
    }

    const order = await getWebOrder(orderId);
    const wasExpired =
      expiredOrderIds.includes(orderId) || order?.status === "cancelled";

    return NextResponse.json({
      ok: true,
      expired: wasExpired,
      status: order?.status ?? null,
      restoredItemIds: wasExpired ? (order?.items ?? []).map((it) => it.id) : [],
    });
  } catch (err) {
    console.error("[Web Checkout Expire] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถตรวจสอบหมดเวลาออเดอร์ได้" },
      { status: 500 }
    );
  }
}

export async function GET() {
  try {
    const { expiredOrderIds } = await expireStalePendingOrders({ force: true });
    return NextResponse.json({
      ok: true,
      expiredCount: expiredOrderIds.length,
      expiredOrderIds,
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
