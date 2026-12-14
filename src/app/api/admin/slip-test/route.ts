import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { decodeQrFromImageBuffer } from "@/lib/slip-verifier";
import { parseThaiSlipMiniQr } from "@/lib/thai-qr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const formData = await req.formData();
    const file = formData.get("slip");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { ok: false, error: "กรุณาเลือกรูปสลิปธนาคารก่อนกดทดสอบ" },
        { status: 400 }
      );
    }
    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json(
        { ok: false, error: "ไฟล์รูปใหญ่เกิน 10 MB" },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const qrPayload = await decodeQrFromImageBuffer(buffer);
    if (!qrPayload) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "ไม่พบ QR Code บนรูปสลิปนี้ (กรุณาใช้รูปสลิปเต็มใบจากแอปธนาคารที่มี QR มุมล่าง)",
        },
        { status: 422 }
      );
    }

    const parsed = parseThaiSlipMiniQr(qrPayload);
    return NextResponse.json({
      ok: true,
      slip: {
        validMiniQr: parsed.validMiniQr,
        sendingBankCode: parsed.sendingBankCode ?? null,
        sendingBankName: parsed.sendingBankName ?? null,
        transRef: parsed.transRef ?? null,
        countryCode: parsed.countryCode ?? null,
        payloadLength: parsed.rawPayload.length,
      },
    });
  } catch (err) {
    console.error("[Admin Slip Test] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถอ่านสลิปได้ในขณะนี้" },
      { status: 500 }
    );
  }
}
