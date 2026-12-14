import { NextResponse } from "next/server";
import jsQR from "jsqr";
import sharp from "sharp";
import { requireAdminAuth } from "@/lib/admin-auth";
import { parseThaiSlipMiniQr } from "@/lib/thai-qr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function decodeQrFromImageBuffer(buf: Buffer): Promise<string | null> {
  const meta = await sharp(buf, { failOn: "none" }).rotate().metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width < 40 || height < 40) return null;

  const attempts = [
    // 1. Full image resized cleanly
    () =>
      sharp(buf, { failOn: "none" })
        .rotate()
        .resize({ width: Math.min(1200, width), withoutEnlargement: true }),
    // 2. Bottom half (where Thai bank e-slips place Mini-QR)
    () =>
      sharp(buf, { failOn: "none" })
        .rotate()
        .extract({
          left: 0,
          top: Math.floor(height * 0.45),
          width,
          height: Math.max(40, height - Math.floor(height * 0.45)),
        })
        .resize({ width: 1000 }),
    // 3. Bottom-right quadrant upscaled + sharpened (K PLUS / SCB / KTB mini-QR)
    () =>
      sharp(buf, { failOn: "none" })
        .rotate()
        .extract({
          left: Math.floor(width * 0.4),
          top: Math.floor(height * 0.5),
          width: Math.max(40, width - Math.floor(width * 0.4)),
          height: Math.max(40, height - Math.floor(height * 0.5)),
        })
        .resize({ width: 900 })
        .greyscale()
        .normalise(),
    // 4. Full high-contrast greyscale fallback
    () =>
      sharp(buf, { failOn: "none" })
        .rotate()
        .resize({ width: 1100 })
        .greyscale()
        .threshold(135),
  ];

  for (const makePipe of attempts) {
    try {
      const { data, info } = await makePipe()
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height);
      if (decoded?.data) return decoded.data;
    } catch {
      // try next crop
    }
  }
  return null;
}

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
