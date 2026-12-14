import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { requireAdminAuth } from "@/lib/admin-auth";
import { buildThaiQrWithAmount, verifyThaiQrCrc } from "@/lib/thai-qr";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  const basePayload = process.env.TUNGNGERN_QR_PAYLOAD?.trim();
  if (!basePayload) {
    return NextResponse.json(
      { ok: false, error: "ยังไม่ได้ตั้งค่าตัวแปร TUNGNGERN_QR_PAYLOAD บนเซิร์ฟเวอร์" },
      { status: 400 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawAmount = Number(body.amount);
    const mode: "dynamic" | "static" | "original" =
      body.mode === "static" || body.mode === "original" ? body.mode : "dynamic";

    const amount =
      mode === "original"
        ? null
        : Number.isFinite(rawAmount) && rawAmount > 0 && rawAmount <= 100000
        ? Math.round(rawAmount * 100) / 100
        : 1;

    const built = buildThaiQrWithAmount(basePayload, amount, mode);
    const crcValid = verifyThaiQrCrc(built.payload);

    const qrDataUrl = await QRCode.toDataURL(built.payload, {
      width: 380,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#111110",
        light: "#FFFFFF",
      },
    });

    return NextResponse.json({
      ok: true,
      qrDataUrl,
      amount,
      mode,
      crc: built.crc,
      crcValid,
      hasAmountTag: built.hasAmountTag,
      merchantLabel: "สภาพสุภาพ.สโตร์ (ถุงเงิน กรุงไทย)",
    });
  } catch (err) {
    console.error("[Admin QR Test] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถสร้าง QR ทดสอบได้" },
      { status: 500 }
    );
  }
}
