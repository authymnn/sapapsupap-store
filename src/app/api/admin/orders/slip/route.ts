import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { getOrderSlipImage } from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const orderId = String(searchParams.get("orderId") || "").trim();
  if (!orderId || orderId.length > 60) {
    return NextResponse.json({ ok: false, error: "รหัสออเดอร์ไม่ถูกต้อง" }, { status: 400 });
  }

  const found = await getOrderSlipImage(orderId);
  if (!found) {
    return NextResponse.json({ ok: false, error: "ไม่พบรูปสลิปของออเดอร์นี้" }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(found.buffer), {
    status: 200,
    headers: {
      "Content-Type": found.mimeType || "image/jpeg",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
