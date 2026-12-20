import jsQR from "jsqr";
import sharp from "sharp";
import { crc16CcittFalse, parseThaiSlipMiniQr, type ParsedThaiSlipQr } from "./thai-qr";

export interface SlipVerificationOutcome {
  ok: boolean;
  error?: string;
  statusCode?: number;
  parsed?: ParsedThaiSlipQr;
  verificationTier?: "bank_api" | "local_mini_qr";
  bankApiProvider?: "easyslip" | "slipok";
  verifiedAmount?: number | null;
  receiverName?: string | null;
  slipDate?: string | null;
}

const DEFAULT_RECEIVER_KEYWORDS = [
  "สภาพสุภาพ",
  "sapapsupap",
  "ญาณิศา",
  "เนื่องโนราช",
  "yanisa",
  "nueangnorat",
  "nuangnorat",
];

/**
 * Multi-pass Thai Bank e-Slip QR decoder (handles full slips, K PLUS / SCB / KTB / BBL / ttb / MyMo
 * bottom-corner Mini-QRs, compressed LINE/Messenger images, and low-contrast dark-mode slips).
 */
export async function decodeQrFromImageBuffer(buf: Buffer): Promise<string | null> {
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
    // 3. Bottom-right quadrant upscaled + normalized (K PLUS / SCB / KTB mini-QR)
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
    // 4. Bottom-left quadrant (some BBL / KMA slips place QR lower-left)
    () =>
      sharp(buf, { failOn: "none" })
        .rotate()
        .extract({
          left: 0,
          top: Math.floor(height * 0.5),
          width: Math.max(40, Math.floor(width * 0.6)),
          height: Math.max(40, height - Math.floor(height * 0.5)),
        })
        .resize({ width: 900 })
        .greyscale()
        .normalise(),
    // 5. Full high-contrast greyscale fallback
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

/**
 * Validates optional Tag 91 CRC-16/CCITT-FALSE on Bank of Thailand Mini-QR payloads.
 */
function verifySlipCrcIfPresent(rawPayload: string): boolean {
  const clean = rawPayload.trim();
  const idx = clean.lastIndexOf("9104");
  if (idx === -1 || idx + 8 !== clean.length) {
    // Some banks omit Tag 91 or append trailing spaces; TLV check already ran
    return true;
  }
  const body = clean.slice(0, idx + 4);
  const expected = clean.slice(idx + 4).toUpperCase();
  return crc16CcittFalse(body) === expected;
}

function matchesExpectedReceiver(receiverText: string): boolean {
  const envKeywords = process.env.EXPECTED_RECEIVER_KEYWORDS?.trim();
  const keywords = envKeywords
    ? envKeywords
        .split(",")
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean)
    : DEFAULT_RECEIVER_KEYWORDS;
  const hay = receiverText.toLowerCase();
  return keywords.some((kw) => hay.includes(kw));
}

async function verifyWithEasySlip(
  rawPayload: string,
  expectedAmount: number
): Promise<SlipVerificationOutcome> {
  const apiKey = process.env.EASYSLIP_API_KEY?.trim();
  if (!apiKey) return { ok: false, error: "EasySlip API key missing" };

  try {
    const res = await fetch(
      `https://developer.easyslip.com/api/v1/verify?payload=${encodeURIComponent(rawPayload)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(12000),
      }
    );
    const json = (await res.json().catch(() => null)) as {
      status?: number;
      message?: string;
      data?: {
        transRef?: string;
        date?: string;
        amount?: { amount?: number };
        receiver?: {
          account?: {
            name?: { th?: string; en?: string };
            proxy?: { account?: string };
            bank?: { account?: string };
          };
        };
      };
    } | null;

    if (!res.ok || !json?.data) {
      return {
        ok: false,
        statusCode: 422,
        error:
          json?.message === "slip_not_found"
            ? "ไม่พบข้อมูลสลิปนี้ในระบบธนาคาร กรุณาตรวจสอบรูปสลิปอีกครั้ง"
            : `ตรวจสอบสลิปกับธนาคารไม่ผ่าน (${json?.message || res.status})`,
      };
    }

    const paidAmount = Number(json.data.amount?.amount ?? 0);
    const receiverTh = json.data.receiver?.account?.name?.th || "";
    const receiverEn = json.data.receiver?.account?.name?.en || "";
    const receiverDisplay = [receiverTh, receiverEn].filter(Boolean).join(" / ");

    if (Math.abs(paidAmount - expectedAmount) > 0.01) {
      return {
        ok: false,
        statusCode: 422,
        error: `ยอดโอนในสลิป (฿${paidAmount.toLocaleString()}) ไม่ตรงกับยอดสั่งซื้อ (฿${expectedAmount.toLocaleString()}) กรุณาตรวจสอบอีกครั้ง`,
      };
    }

    if (receiverDisplay && !matchesExpectedReceiver(receiverDisplay)) {
      return {
        ok: false,
        statusCode: 422,
        error: `ชื่อบัญชีปลายทางในสลิป (${receiverDisplay}) ไม่ใช่บัญชีร้าน สภาพสุภาพ.สโตร์`,
      };
    }

    // Reject slips older than 48 hours
    if (json.data.date) {
      const slipMs = new Date(json.data.date).getTime();
      if (Number.isFinite(slipMs) && Date.now() - slipMs > 48 * 60 * 60 * 1000) {
        return {
          ok: false,
          statusCode: 422,
          error: "สลิปนี้เก่าเกิน 48 ชั่วโมง กรุณาใช้สลิปการโอนล่าสุดครับ",
        };
      }
    }

    return {
      ok: true,
      verificationTier: "bank_api",
      bankApiProvider: "easyslip",
      verifiedAmount: paidAmount,
      receiverName: receiverDisplay || null,
      slipDate: json.data.date || null,
    };
  } catch (err) {
    console.error("[EasySlip] Network error:", err);
    return {
      ok: false,
      statusCode: 502,
      error: "เชื่อมต่อระบบตรวจสลิปธนาคารไม่สำเร็จชั่วคราว กรุณาลองกดยืนยันอีกครั้ง",
    };
  }
}

async function verifyWithSlipOk(
  rawPayload: string,
  expectedAmount: number
): Promise<SlipVerificationOutcome> {
  const branchId = process.env.SLIPOK_BRANCH_ID?.trim();
  const apiKey = process.env.SLIPOK_API_KEY?.trim();
  if (!branchId || !apiKey) return { ok: false, error: "SlipOK config missing" };

  try {
    const res = await fetch(`https://api.slipok.com/api/line/apikey/${encodeURIComponent(branchId)}`, {
      method: "POST",
      headers: {
        "x-authorization": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: rawPayload,
        amount: expectedAmount,
        log: true,
      }),
      signal: AbortSignal.timeout(12000),
    });

    const json = (await res.json().catch(() => null)) as {
      success?: boolean;
      message?: string;
      data?: {
        amount?: number;
        transTimestamp?: string;
        receiver?: { displayName?: string; name?: string };
      };
    } | null;

    if (!res.ok || !json?.success || !json.data) {
      return {
        ok: false,
        statusCode: 422,
        error: json?.message || "ตรวจสอบสลิปผ่าน SlipOK ไม่ผ่าน กรุณาตรวจสอบยอดและรูปสลิป",
      };
    }

    const paidAmount = Number(json.data.amount ?? 0);
    const receiverDisplay =
      json.data.receiver?.displayName || json.data.receiver?.name || "";

    if (Math.abs(paidAmount - expectedAmount) > 0.01) {
      return {
        ok: false,
        statusCode: 422,
        error: `ยอดโอนในสลิป (฿${paidAmount.toLocaleString()}) ไม่ตรงกับยอดสั่งซื้อ (฿${expectedAmount.toLocaleString()})`,
      };
    }

    if (receiverDisplay && !matchesExpectedReceiver(receiverDisplay)) {
      return {
        ok: false,
        statusCode: 422,
        error: `ชื่อบัญชีปลายทางในสลิป (${receiverDisplay}) ไม่ใช่บัญชีร้าน สภาพสุภาพ.สโตร์`,
      };
    }

    return {
      ok: true,
      verificationTier: "bank_api",
      bankApiProvider: "slipok",
      verifiedAmount: paidAmount,
      receiverName: receiverDisplay || null,
      slipDate: json.data.transTimestamp || null,
    };
  } catch (err) {
    console.error("[SlipOK] Network error:", err);
    return {
      ok: false,
      statusCode: 502,
      error: "เชื่อมต่อระบบตรวจสลิปธนาคารไม่สำเร็จชั่วคราว กรุณาลองอีกครั้ง",
    };
  }
}

/**
 * Fast, deterministic local check for whether an arbitrary image (e.g., from an IG DM)
 * is a genuine Thai bank e-slip containing a valid Bank of Thailand Mini-QR + CRC.
 * Unlike verifyBankSlipBuffer, this does NOT reject on expectedAmount so garment photos
 * return { isSlip: false } cleanly and real bank slips always return bankCode + transRef.
 */
export async function detectThaiBankSlipMiniQr(buffer: Buffer): Promise<{
  isSlip: boolean;
  parsed?: ParsedThaiSlipQr;
}> {
  const qrPayload = await decodeQrFromImageBuffer(buffer);
  if (!qrPayload) return { isSlip: false };
  const parsed = parseThaiSlipMiniQr(qrPayload);
  if (
    !parsed.validMiniQr ||
    !parsed.sendingBankCode ||
    !parsed.transRef ||
    parsed.transRef.length < 6
  ) {
    return { isSlip: false };
  }
  if (!verifySlipCrcIfPresent(parsed.rawPayload)) {
    return { isSlip: false };
  }
  return { isSlip: true, parsed };
}

/**
 * Full slip verification pipeline:
 * 1) Decode QR from uploaded image buffer
 * 2) Validate Bank of Thailand standard Mini-QR (Tag 00=000001, BankCode, TransRef, CRC)
 * 3) If EASYSLIP_API_KEY or SLIPOK keys are configured -> verify exact amount & receiver via Bank API
 * 4) Otherwise -> return local_mini_qr verified (caller checks duplicate-slip DB + alerts admin on Telegram with slip image)
 */
export async function verifyBankSlipBuffer(
  buffer: Buffer,
  expectedAmount: number
): Promise<SlipVerificationOutcome> {
  const qrPayload = await decodeQrFromImageBuffer(buffer);
  if (!qrPayload) {
    return {
      ok: false,
      statusCode: 422,
      error:
        "ไม่พบ QR Code บนรูปสลิปนี้ กรุณาอัปโหลดรูปสลิปเต็มใบจากแอปธนาคารที่มีคิวอาร์โค้ดมุมล่างครับ",
    };
  }

  const parsed = parseThaiSlipMiniQr(qrPayload);
  if (!parsed.validMiniQr || !parsed.sendingBankCode || !parsed.transRef || parsed.transRef.length < 6) {
    return {
      ok: false,
      statusCode: 422,
      error:
        "รูปนี้ไม่ใช่สลิปโอนเงินมาตรฐานธนาคารไทย (Mini-QR ไม่ถูกต้อง) กรุณาอัปโหลดรูปสลิปการโอนจากแอปธนาคารครับ",
    };
  }

  if (!verifySlipCrcIfPresent(parsed.rawPayload)) {
    return {
      ok: false,
      statusCode: 422,
      error: "รหัสตรวจสอบ (CRC) บน QR สลิปไม่ถูกต้อง กรุณาใช้รูปสลิปต้นฉบับที่ไม่ถูกครอป/บีบอัดครับ",
    };
  }

  if (process.env.EASYSLIP_API_KEY?.trim()) {
    const bankCheck = await verifyWithEasySlip(parsed.rawPayload, expectedAmount);
    return { ...bankCheck, parsed };
  }

  if (process.env.SLIPOK_BRANCH_ID?.trim() && process.env.SLIPOK_API_KEY?.trim()) {
    const bankCheck = await verifyWithSlipOk(parsed.rawPayload, expectedAmount);
    return { ...bankCheck, parsed };
  }

  return {
    ok: true,
    parsed,
    verificationTier: "local_mini_qr",
    verifiedAmount: null,
    receiverName: null,
    slipDate: null,
  };
}
