import crypto from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import sharp from "sharp";

export interface AiSlipExtraction {
  isThaiBankSlip: boolean;
  amountBaht: number | null;
  transferDateIso: string | null;
  transferDateRaw: string | null;
  senderName: string | null;
  senderBank: string | null;
  recipientName: string | null;
  refCode: string | null;
  suspiciousEditSignals: string | null;
  confidence: number;
  summaryTh: string;
}

export interface AiSlipAuditResult {
  ran: boolean;
  passed: boolean;
  provider: "gemini-direct" | "vercel-ai-gateway" | "unavailable";
  model?: string;
  unavailableReason?: string;
  extraction?: AiSlipExtraction;
  checks: {
    isBankSlip: boolean;
    amountMatch: boolean;
    timeValid: boolean;
    recipientMatch: boolean;
    noTamperSignals: boolean;
  };
  rejectReason?: string;
}

const DEFAULT_RECIPIENT_KEYWORDS = [
  "สภาพสุภาพ",
  "sapapsupap",
  "ญาณิศา",
  "เนื่องโนราช",
  "yanisa",
  "nuangnorat",
  "nueangnorat",
  "1211010021010352505",
  "ถุงเงิน",
  "tungngern",
];

function getBangkokNowInfo() {
  const now = new Date();
  const bkkMs = now.getTime() + 7 * 60 * 60 * 1000;
  const bkk = new Date(bkkMs);
  const yearCe = bkk.getUTCFullYear();
  const yearBe = yearCe + 543;
  const month = String(bkk.getUTCMonth() + 1).padStart(2, "0");
  const day = String(bkk.getUTCDate()).padStart(2, "0");
  const hh = String(bkk.getUTCHours()).padStart(2, "0");
  const mm = String(bkk.getUTCMinutes()).padStart(2, "0");
  const isoBkk = `${yearCe}-${month}-${day}T${hh}:${mm}:00+07:00`;
  return { nowMs: now.getTime(), yearCe, yearBe, yearBeShort: String(yearBe).slice(-2), isoBkk };
}

function buildSlipPrompt(expectedAmount: number): string {
  const bkk = getBangkokNowInfo();
  const amountLine =
    expectedAmount > 0
      ? `- ยอดที่ลูกค้าต้องโอนสำหรับออเดอร์นี้: ${expectedAmount.toFixed(2)} บาท`
      : `- ยอดที่ลูกค้าต้องโอน: (ไม่ระบุล่วงหน้า — ให้อ่านยอดเงินจริงที่ปรากฏบนสลิปตรงๆ)`;
  return `คุณคือระบบ AI ตรวจสอบสลิปโอนเงินธนาคารไทยสำหรับร้าน "สภาพสุภาพ.สโตร์" (ชื่อบัญชี น.ส. ญาณิศา เนื่องโนราช / SAPAPSUPAP.STORE)

ข้อมูลเวลาปัจจุบัน (โซนเวลาไทย UTC+7):
- วันเวลาปัจจุบัน: ${bkk.isoBkk} (พ.ศ. ${bkk.yearBe} หรือย่อ "${bkk.yearBeShort}")
${amountLine}

จงอ่านรูปภาพที่แนบอย่างละเอียดและตอบเป็น JSON ตาม Schema เท่านั้น:
กฎสำคัญ:
1. isThaiBankSlip: true เฉพาะเมื่อรูปนี้เป็น "สลิปโอนเงิน/จ่ายบิลสำเร็จ" ของธนาคารไทยจริง (เช่น K PLUS, SCB EASY, Krungthai NEXT, BBL, KMA กรุงศรี, ttb, MyMo ออมสิน, TrueMoney) — ถ้าเป็นรูป QR ร้านเปล่าๆ, รูปเสื้อผ้า, รูปแชท หรือรูปที่ไม่ใช่สลิปโอนสำเร็จ ให้ตอบ false
2. amountBaht: ตัวเลขยอดเงินที่โอนจริงในสลิป (ทศนิยม 2 ตำแหน่ง เช่น 510 หรือ 510.00) ห้ามเดาเอาจากยอดออเดอร์ ให้อ่านตรงจากตัวเลขบนสลิปเท่านั้น! ถ้าอ่านไม่ได้ตอบ null
3. transferDateRaw: คัดลอกวันและเวลาที่ปรากฏบนสลิปตรงๆ (เช่น "14 ธ.ค. 69 15:35" หรือ "14 Dec 2026 - 15:35")
4. transferDateIso: แปลงวันและเวลาบนสลิปเป็น ISO-8601 โซน +07:00 โดยใช้ปี ค.ศ. (สำคัญมาก: สลิปไทยมักใช้ปี พ.ศ. เช่น "69" หรือ "2569" = ค.ศ. ${bkk.yearCe}, "68" หรือ "2568" = ค.ศ. ${bkk.yearCe - 1}; ตัวอย่าง "${bkk.isoBkk}") ถ้าอ่านวันเวลาไม่ได้ให้ตอบ null
5. recipientName: ชื่อผู้รับเงิน / ร้านค้าปลายทางที่ปรากฏในสลิป (อ่านตรงตามภาพ)
6. senderName / senderBank: ชื่อผู้โอน และธนาคารต้นทาง (ถ้าเห็น)
7. refCode: รหัสอ้างอิง / เลขที่รายการบนสลิป (ถ้าเห็น)
8. suspiciousEditSignals: ถ้ารูปมีพิรุธตัดต่อชัดเจน (เช่น ฟอนต์ตัวเลขยอดเงินไม่เหมือนส่วนอื่น, พื้นหลังเบลอ/ทับตัวเลข, เป็นรูปแคปหน้าจอก่อนกดยืนยันโอน) ให้ระบุเป็นภาษาไทยสั้นๆ ถ้าดูปกติให้ตอบ null
9. confidence: ความมั่นใจ 0-100
10. summaryTh: สรุปสั้นๆ 1 ประโยคภาษาไทยว่าสลิปโอนเท่าไหร่ เวลาไหน เข้าบัญชีไหน`;
}

const SLIP_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    isThaiBankSlip: { type: "boolean" },
    amountBaht: { type: ["number", "null"] },
    transferDateIso: { type: ["string", "null"] },
    transferDateRaw: { type: ["string", "null"] },
    senderName: { type: ["string", "null"] },
    senderBank: { type: ["string", "null"] },
    recipientName: { type: ["string", "null"] },
    refCode: { type: ["string", "null"] },
    suspiciousEditSignals: { type: ["string", "null"] },
    confidence: { type: "number" },
    summaryTh: { type: "string" },
  },
  required: [
    "isThaiBankSlip",
    "amountBaht",
    "transferDateIso",
    "transferDateRaw",
    "senderName",
    "senderBank",
    "recipientName",
    "refCode",
    "suspiciousEditSignals",
    "confidence",
    "summaryTh",
  ],
};

function sanitizeExtraction(raw: Record<string, unknown>): AiSlipExtraction {
  const numAmount =
    typeof raw.amountBaht === "number" && Number.isFinite(raw.amountBaht)
      ? Math.round(raw.amountBaht * 100) / 100
      : typeof raw.amountBaht === "string" && raw.amountBaht.trim() !== ""
      ? Number(raw.amountBaht.replace(/,/g, ""))
      : null;

  return {
    isThaiBankSlip: Boolean(raw.isThaiBankSlip),
    amountBaht:
      numAmount !== null && Number.isFinite(numAmount) && numAmount > 0 ? numAmount : null,
    transferDateIso:
      typeof raw.transferDateIso === "string" && raw.transferDateIso.trim()
        ? raw.transferDateIso.trim()
        : null,
    transferDateRaw:
      typeof raw.transferDateRaw === "string" && raw.transferDateRaw.trim()
        ? raw.transferDateRaw.trim()
        : null,
    senderName:
      typeof raw.senderName === "string" && raw.senderName.trim() ? raw.senderName.trim() : null,
    senderBank:
      typeof raw.senderBank === "string" && raw.senderBank.trim() ? raw.senderBank.trim() : null,
    recipientName:
      typeof raw.recipientName === "string" && raw.recipientName.trim()
        ? raw.recipientName.trim()
        : null,
    refCode: typeof raw.refCode === "string" && raw.refCode.trim() ? raw.refCode.trim() : null,
    suspiciousEditSignals:
      typeof raw.suspiciousEditSignals === "string" &&
      raw.suspiciousEditSignals.trim() &&
      raw.suspiciousEditSignals.trim().toLowerCase() !== "null" &&
      raw.suspiciousEditSignals.trim().toLowerCase() !== "none"
        ? raw.suspiciousEditSignals.trim()
        : null,
    confidence:
      typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
        ? Math.max(0, Math.min(100, Math.round(raw.confidence)))
        : 80,
    summaryTh:
      typeof raw.summaryTh === "string" && raw.summaryTh.trim()
        ? raw.summaryTh.trim()
        : "อ่านข้อมูลสลิปด้วย AI เรียบร้อย",
  };
}

function parseJsonFromText(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate) as Record<string, unknown>;
}

async function prepareSlipJpegBase64(imageBuffer: Buffer): Promise<string> {
  const normalized = await sharp(imageBuffer, { failOn: "none" })
    .rotate()
    .resize({ width: 1100, withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
  return normalized.toString("base64");
}

async function callGeminiDirect(
  base64Jpeg: string,
  expectedAmount: number
): Promise<{ extraction: AiSlipExtraction; model: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY missing");

  const preferred = process.env.GEMINI_SLIP_MODEL?.trim();
  const modelsToTry = preferred
    ? [preferred, "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.1-flash-lite"]
    : ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.1-flash-lite"];
  const uniqueModels = Array.from(new Set(modelsToTry));

  const client = new GoogleGenAI({ apiKey });
  let lastErr: Error | null = null;

  for (const model of uniqueModels) {
    try {
      const interaction = await client.interactions.create({
        model,
        input: [
          {
            type: "image" as const,
            mime_type: "image/jpeg",
            data: base64Jpeg,
          },
          {
            type: "text" as const,
            text: buildSlipPrompt(expectedAmount),
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: SLIP_JSON_SCHEMA,
        },
      });

      const rawText = interaction.output_text;
      if (!rawText) throw new Error("Empty Gemini output");
      return {
        extraction: sanitizeExtraction(parseJsonFromText(rawText)),
        model,
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      console.warn(`[Slip AI] Gemini model ${model} failed:`, lastErr.message.slice(0, 140));
    }
  }

  throw lastErr || new Error("All Gemini models failed");
}

async function callVercelAiGateway(
  base64Jpeg: string,
  expectedAmount: number,
  oidcToken?: string | null
): Promise<{ extraction: AiSlipExtraction; model: string }> {
  const token =
    process.env.AI_GATEWAY_API_KEY?.trim() ||
    oidcToken?.trim() ||
    process.env.VERCEL_OIDC_TOKEN?.trim();
  if (!token) {
    throw new Error("NO_GATEWAY_AUTH");
  }

  const primaryModel = process.env.AI_GATEWAY_MODEL?.trim() || "google/gemini-3-flash";
  const modelsToTry =
    primaryModel === "google/gemini-3.1-flash-lite"
      ? [primaryModel]
      : [primaryModel, "google/gemini-3.1-flash-lite"];

  let lastErr: Error | null = null;
  for (const model of modelsToTry) {
    try {
      const res = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "thai_bank_slip_audit",
              strict: true,
              schema: SLIP_JSON_SCHEMA,
            },
          },
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: buildSlipPrompt(expectedAmount) },
                {
                  type: "image_url",
                  image_url: {
                    url: `data:image/jpeg;base64,${base64Jpeg}`,
                  },
                },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(18000),
      });

      if (!res.ok) {
        const bodyTxt = await res.text().catch(() => "");
        if (
          res.status === 401 ||
          res.status === 402 ||
          res.status === 403 ||
          bodyTxt.includes("customer_verification_required") ||
          bodyTxt.includes("insufficient_funds")
        ) {
          throw new Error(`GATEWAY_AUTH_OR_BILLING:${res.status}:${bodyTxt.slice(0, 180)}`);
        }
        throw new Error(`Gateway ${res.status}: ${bodyTxt.slice(0, 180)}`);
      }

      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = json.choices?.[0]?.message?.content;
      if (!content) throw new Error("Empty AI Gateway response");
      return {
        extraction: sanitizeExtraction(parseJsonFromText(content)),
        model,
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (lastErr.message.startsWith("GATEWAY_AUTH_OR_BILLING")) {
        throw lastErr;
      }
    }
  }
  throw lastErr || new Error("AI Gateway failed");
}

function normalizeSlipTimestampMs(iso: string | null): number | null {
  if (!iso) return null;
  let fixed = iso.trim();
  // Safety net: if model left a Buddhist Era year (e.g. 2569-12-14...), convert to CE (-543)
  const yearMatch = fixed.match(/^(\d{4})-/);
  if (yearMatch) {
    const yr = parseInt(yearMatch[1], 10);
    if (yr >= 2400 && yr <= 2700) {
      fixed = `${yr - 543}${fixed.slice(4)}`;
    }
  }
  // If timezone missing, assume Asia/Bangkok (+07:00)
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(fixed)) {
    fixed = `${fixed}+07:00`;
  }
  const ms = Date.parse(fixed);
  return Number.isFinite(ms) ? ms : null;
}

function recipientMatchesStore(recipientName: string | null): boolean {
  if (!recipientName) return true; // If obscured/empty, don't false-reject; admin reviews photo
  const envKeywords = process.env.EXPECTED_RECEIVER_KEYWORDS?.trim();
  const keywords = envKeywords
    ? envKeywords
        .split(",")
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean)
    : DEFAULT_RECIPIENT_KEYWORDS;
  const hay = recipientName.toLowerCase().replace(/\s+/g, " ");
  return keywords.some((kw) => hay.includes(kw));
}

export function evaluateSlipExtraction(
  extraction: AiSlipExtraction,
  expectedAmount: number,
  orderCreatedAtIso: string
): {
  passed: boolean;
  checks: AiSlipAuditResult["checks"];
  rejectReason?: string;
} {
  const isBankSlip = extraction.isThaiBankSlip;
  const amountMatch =
    extraction.amountBaht !== null &&
    Math.abs(extraction.amountBaht - expectedAmount) <= 0.01;

  const nowMs = Date.now();
  const orderCreatedMs = Date.parse(orderCreatedAtIso) || nowMs;
  const slipMs = normalizeSlipTimestampMs(extraction.transferDateIso);

  // Valid transfer window: from max(orderCreated - 45m, now - 4h) up to now + 20m
  let timeValid = true;
  let timeErrorDetail = "";
  if (slipMs === null) {
    // Couldn't parse exact timestamp — require readable date/time!
    timeValid = false;
    timeErrorDetail = "ไม่สามารถอ่านวันและเวลาโอนบนสลิปได้ชัดเจน กรุณาแนบรูปสลิปเต็มใบที่ไม่ถูกครอปครับ";
  } else {
    const earliestAllowed = Math.min(orderCreatedMs - 45 * 60 * 1000, nowMs - 45 * 60 * 1000);
    const maxAgeMs = 4 * 60 * 60 * 1000;
    const latestAllowed = nowMs + 20 * 60 * 1000;

    if (slipMs < earliestAllowed || nowMs - slipMs > maxAgeMs) {
      timeValid = false;
      timeErrorDetail = `เวลาในสลิปไม่ตรงรอบออเดอร์ (สลิปเก่า)! เวลาโอนในสลิปคือ "${
        extraction.transferDateRaw || extraction.transferDateIso
      }" — กรุณาโอนและแนบสลิปล่าสุดสำหรับออเดอร์นี้ครับ`;
    } else if (slipMs > latestAllowed) {
      timeValid = false;
      timeErrorDetail = `วันเวลาในสลิปผิดปกติ ("${
        extraction.transferDateRaw || extraction.transferDateIso
      }" เป็นเวลาในอนาคต) กรุณาตรวจสอบและแนบสลิปจริงครับ`;
    }
  }

  const recipientMatch = recipientMatchesStore(extraction.recipientName);
  const noTamperSignals = !extraction.suspiciousEditSignals;

  let rejectReason: string | undefined;
  if (!isBankSlip) {
    rejectReason =
      "รูปนี้ไม่ใช่สลิปโอนเงินธนาคารที่โอนสำเร็จ กรุณาแนบรูปสลิปการโอนจากแอปธนาคารครับ";
  } else if (!amountMatch) {
    rejectReason =
      extraction.amountBaht !== null
        ? `ยอดโอนไม่ตรง! ยอดในสลิปคือ ฿${extraction.amountBaht.toLocaleString()} แต่ยอดที่ต้องชำระคือ ฿${expectedAmount.toLocaleString()} — กรุณาโอนให้ครบตรงยอดแล้วแนบสลิปใหม่ครับ`
        : `อ่านยอดเงินในสลิปไม่ชัดเจน (ต้องโอน ฿${expectedAmount.toLocaleString()}) กรุณาแนบรูปสลิปเต็มใบที่คมชัดอีกครั้งครับ`;
  } else if (!timeValid) {
    rejectReason = timeErrorDetail;
  } else if (!recipientMatch) {
    rejectReason = `ชื่อบัญชีปลายทางไม่ตรง! ผู้รับในสลิปคือ "${extraction.recipientName}" (ต้องโอนเข้า สภาพสุภาพ.สโตร์ / น.ส. ญาณิศา เนื่องโนราช) กรุณาตรวจสอบแล้วแนบสลิปใหม่ครับ`;
  } else if (!noTamperSignals) {
    rejectReason = `ตรวจพบความผิดปกติบนรูปสลิป (${extraction.suspiciousEditSignals}) กรุณาแนบสลิปต้นฉบับจากแอปธนาคารครับ`;
  }

  return {
    passed: isBankSlip && amountMatch && timeValid && recipientMatch && noTamperSignals,
    checks: {
      isBankSlip,
      amountMatch,
      timeValid,
      recipientMatch,
      noTamperSignals,
    },
    rejectReason,
  };
}

/**
 * Inspects a Thai bank e-slip image with Vision AI (Gemini 4 Hydrogen via GEMINI_API_KEY
 * or Gemini 3 Flash via Vercel AI Gateway OIDC/API key) and validates amount, time, and recipient.
 */
export async function auditSlipWithAiVision(
  imageBuffer: Buffer,
  expectedAmount: number,
  orderCreatedAtIso: string,
  oidcToken?: string | null
): Promise<AiSlipAuditResult> {
  let base64Jpeg: string;
  try {
    base64Jpeg = await prepareSlipJpegBase64(imageBuffer);
  } catch {
    return {
      ran: false,
      passed: false,
      provider: "unavailable",
      unavailableReason: "ไม่สามารถประมวลผลไฟล์รูปภาพได้",
      checks: {
        isBankSlip: false,
        amountMatch: false,
        timeValid: false,
        recipientMatch: false,
        noTamperSignals: false,
      },
      rejectReason: "ไฟล์รูปไม่ถูกต้อง กรุณาเลือกรูปสลิปใหม่ครับ",
    };
  }

  // 1. Prefer direct Gemini API if GEMINI_API_KEY is explicitly configured
  if (process.env.GEMINI_API_KEY?.trim()) {
    try {
      const { extraction, model } = await callGeminiDirect(base64Jpeg, expectedAmount);
      const evalRes = evaluateSlipExtraction(extraction, expectedAmount, orderCreatedAtIso);
      return {
        ran: true,
        passed: evalRes.passed,
        provider: "gemini-direct",
        model,
        extraction,
        checks: evalRes.checks,
        rejectReason: evalRes.rejectReason,
      };
    } catch (err) {
      console.warn("[Slip AI] Direct Gemini failed, trying Vercel AI Gateway:", err);
    }
  }

  // 2. Use Vercel AI Gateway (works automatically via x-vercel-oidc-token header on Vercel or AI_GATEWAY_API_KEY)
  try {
    const { extraction, model } = await callVercelAiGateway(
      base64Jpeg,
      expectedAmount,
      oidcToken
    );
    const evalRes = evaluateSlipExtraction(extraction, expectedAmount, orderCreatedAtIso);
    return {
      ran: true,
      passed: evalRes.passed,
      provider: "vercel-ai-gateway",
      model,
      extraction,
      checks: evalRes.checks,
      rejectReason: evalRes.rejectReason,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("[Slip AI] Vision AI unavailable:", msg);
    return {
      ran: false,
      passed: false,
      provider: "unavailable",
      unavailableReason: msg,
      checks: {
        isBankSlip: false,
        amountMatch: false,
        timeValid: false,
        recipientMatch: false,
        noTamperSignals: false,
      },
    };
  }
}

export function isAiSlipVisionConfigured(): {
  configured: boolean;
  providerLabel: string;
} {
  if (process.env.GEMINI_API_KEY?.trim()) {
    return { configured: true, providerLabel: "Gemini Vision (GEMINI_API_KEY)" };
  }
  if (process.env.AI_GATEWAY_API_KEY?.trim() || process.env.VERCEL_OIDC_TOKEN?.trim()) {
    return { configured: true, providerLabel: "Vercel AI Gateway (Gemini 3 Flash)" };
  }
  return { configured: false, providerLabel: "ยังไม่เปิดใช้งาน Vision AI" };
}

/**
 * Lightweight Vision AI slip extractor for IG DM slips (reads Baht amount, bank, time,
 * sender/recipient without requiring an expectedAmount upfront). Fails gracefully to null.
 */
export async function extractSlipInfoWithAiVision(
  imageBuffer: Buffer,
  expectedAmount = 0
): Promise<AiSlipExtraction | null> {
  let base64Jpeg: string;
  try {
    base64Jpeg = await prepareSlipJpegBase64(imageBuffer);
  } catch {
    return null;
  }

  if (process.env.GEMINI_API_KEY?.trim()) {
    try {
      const { extraction } = await callGeminiDirect(base64Jpeg, expectedAmount);
      return extraction;
    } catch (err) {
      console.warn("[Slip AI DM] Direct Gemini fallback:", err);
    }
  }

  try {
    const { extraction } = await callVercelAiGateway(base64Jpeg, expectedAmount);
    return extraction;
  } catch {
    return null;
  }
}

// ==================== TAMPER-PROOF INSPECT TOKEN (AVOIDS DOUBLE AI CALL) ====================

export interface SignedInspectPayload {
  orderId: string;
  slipSha256: string;
  expectedAmount: number;
  exp: number;
  sendingBankCode: string;
  sendingBankName: string;
  transRef: string;
  aiRan: boolean;
  aiProvider?: string;
  aiModel?: string;
  aiAmount?: number | null;
  aiDateRaw?: string | null;
  aiDateIso?: string | null;
  aiRecipient?: string | null;
  aiSenderName?: string | null;
  aiSummaryTh?: string | null;
}

function getSigningSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.SUPABASE_BRIDGE_SECRET?.trim() ||
    "sapapsupap-slip-inspect-dev-secret"
  );
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function signInspectToken(payload: SignedInspectPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyInspectToken(
  token: string | null | undefined,
  expectedOrderId: string,
  expectedSlipSha256: string,
  expectedAmount: number
): SignedInspectPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf-8")
    ) as SignedInspectPayload;
    if (
      !parsed ||
      parsed.orderId !== expectedOrderId ||
      parsed.slipSha256 !== expectedSlipSha256 ||
      Math.abs(parsed.expectedAmount - expectedAmount) > 0.01 ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
