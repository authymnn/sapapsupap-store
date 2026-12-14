import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { auditSlipWithAiVision } from "@/lib/slip-ai";
import { decodeQrFromImageBuffer } from "@/lib/slip-verifier";
import { parseThaiSlipMiniQr } from "@/lib/thai-qr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const formData = await req.formData();
    const file = formData.get("slip");
    const runAi = String(formData.get("runAi") || "") === "1";
    const expectedAmount = Number(formData.get("expectedAmount") || 1);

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
    const parsed = qrPayload ? parseThaiSlipMiniQr(qrPayload) : null;

    if (runAi) {
      const aiAudit = await auditSlipWithAiVision(
        buffer,
        Number.isFinite(expectedAmount) && expectedAmount > 0 ? expectedAmount : 1,
        new Date().toISOString(),
        req.headers.get("x-vercel-oidc-token")
      );
      return NextResponse.json({
        ok: true,
        slip: parsed
          ? {
              validMiniQr: parsed.validMiniQr,
              sendingBankCode: parsed.sendingBankCode ?? null,
              sendingBankName: parsed.sendingBankName ?? null,
              transRef: parsed.transRef ?? null,
              countryCode: parsed.countryCode ?? null,
              payloadLength: parsed.rawPayload.length,
            }
          : null,
        aiAudit,
      });
    }

    if (!qrPayload || !parsed) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "ไม่พบ QR Code บนรูปสลิปนี้ (กรุณาใช้รูปสลิปเต็มใบจากแอปธนาคารที่มี QR มุมล่าง)",
        },
        { status: 422 }
      );
    }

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
