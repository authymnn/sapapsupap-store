import { NextResponse } from "next/server";
import { createStoredCartOrder, type CartOrderItem } from "@/lib/cart-orders";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawItems = Array.isArray(body.items) ? (body.items as CartOrderItem[]) : [];

    if (rawItems.length === 0) {
      return NextResponse.json(
        { error: "ไม่มีสินค้าในตะกร้า" },
        { status: 400 }
      );
    }

    const order = await createStoredCartOrder(rawItems);
    const igUsername = process.env.IG_USERNAME?.trim() || "sapapsupap.store";
    const dmUrl = `https://ig.me/m/${igUsername}?ref=${encodeURIComponent(order.ref)}`;

    return NextResponse.json({
      ok: true,
      ref: order.ref,
      dmUrl,
    });
  } catch (err) {
    console.error("[CartOrder API] Error:", err);
    return NextResponse.json(
      { error: "ไม่สามารถสร้างรหัสตะกร้าได้" },
      { status: 500 }
    );
  }
}
