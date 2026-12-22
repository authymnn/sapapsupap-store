import { GoogleGenAI } from "@google/genai";
import sharp from "sharp";
import { normalizeThaiPhone } from "./web-orders";

export interface ExtractedWaybillEntry {
  index: number | null;
  waybillNumber: string;
  recipientName: string;
  phone: string;
  carrier: string;
}

export interface WaybillExtractionResult {
  ok: boolean;
  isWaybillImage: boolean;
  entries: ExtractedWaybillEntry[];
  model?: string;
  error?: string;
}

const WAYBILL_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    isWaybillList: { type: "boolean" },
    carrierHint: { type: ["string", "null"] },
    entries: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          index: { type: ["integer", "null"] },
          waybillNumber: { type: "string" },
          recipientName: { type: "string" },
          phone: { type: "string" },
          carrier: { type: ["string", "null"] },
        },
        required: ["index", "waybillNumber", "recipientName", "phone", "carrier"],
      },
    },
  },
  required: ["isWaybillList", "carrierHint", "entries"],
};

const WAYBILL_PROMPT = `คุณคือระบบ OCR/AI อ่านใบรายการเลขพัสดุ (Waybill / Tracking Number) สำหรับร้านเสื้อผ้า "สภาพสุภาพ.สโตร์" (ปกติทางร้านจัดส่งกับ J&T Express เป็นหลัก)

จงอ่านข้อมูล "ทุกรายการ" จากรูปภาพอย่างละเอียดแม่นยำ (ห้ามข้ามแม้แต่รายการเดียว และห้ามเดาเลข):
- isWaybillList: true เมื่อรูปนี้เป็นรายการเลขพัสดุ/ใบเสร็จส่งของ/Waybill Number ที่มีเลขพัสดุและเบอร์โทรหรือชื่อผู้รับ (ถ้าเป็นรูปสลิปโอนเงิน รูปเสื้อผ้า หรือรูปทั่วไปที่ไม่ใช่ใบส่งของ ให้ตอบ false)
- carrierHint: ชื่อขนส่งถ้าเห็นหรือเดาได้จากรูปแบบเลข (ค่าเริ่มต้นหากไม่ระบุคือ "J&T Express")
- entries: อาร์เรย์ของแต่ละรายการ เรียงจากบนลงล่าง โดยแต่ละรายการประกอบด้วย:
  - index: เลขลำดับหน้าบรรทัด (เช่น 1, 2, 3...) ถ้าไม่มีตอบ null
  - waybillNumber: เลขพัสดุ/Waybill Number ตรงตัวเป๊ะๆ (ลบช่องว่าง)
  - recipientName: ชื่อผู้รับตรงตามภาพ
  - phone: เบอร์โทรศัพท์ผู้รับ (เฉพาะตัวเลข 10 หลัก เช่น 0993242615)
  - carrier: ชื่อขนส่งของรายการนี้ถ้าเห็น (ถ้าไม่ระบุให้ตอบ "J&T Express")

ตอบเป็น JSON ตาม Schema เท่านั้น`;

export function inferCarrierFromTracking(waybillNumber: string, hint?: string | null): string {
  const cleanHint = String(hint || "").trim();
  const tn = String(waybillNumber || "").trim().toUpperCase();
  if (/^82\d{10}$/.test(tn) || /^83\d{10}$/.test(tn) || /^\d{12}$/.test(tn)) return "J&T Express";
  if (/^TH\d{10,}$/.test(tn)) return "Flash Express";
  if (/^(?:KEX|SDOF|KE)\w{6,}$/.test(tn)) return "Kerry Express";
  if (/^E[A-Z]\d{9}TH$/.test(tn)) return "ไปรษณีย์ไทย (EMS)";
  if (/^R[A-Z]\d{9}TH$/.test(tn)) return "ไปรษณีย์ไทย (ลงทะเบียน)";
  if (/^SPX\w{6,}$/.test(tn)) return "SPX Express";
  if (cleanHint && cleanHint.toLowerCase() !== "null") return cleanHint;
  return "J&T Express";
}

function parseJsonFromText(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate) as Record<string, unknown>;
}

async function prepareWaybillJpegBase64(imageBuffer: Buffer): Promise<string> {
  const meta = await sharp(imageBuffer, { failOn: "none" }).metadata().catch(() => null);
  const width = meta?.width ?? 1000;
  const height = meta?.height ?? 1000;
  const isTallStrip = height / Math.max(1, width) > 2.0;

  // Keep tall receipt strips razor-sharp so small phone/tracking digits aren't downscaled into blur!
  const resized = sharp(imageBuffer, { failOn: "none" })
    .rotate()
    .resize(
      isTallStrip
        ? { width: 1200, height: 3600, fit: "inside", withoutEnlargement: true }
        : { width: 1600, height: 2200, fit: "inside", withoutEnlargement: true }
    )
    .grayscale()
    .normalize()
    .sharpen({ sigma: 0.8 })
    .jpeg({ quality: 92 });

  const buf = await resized.toBuffer();
  return buf.toString("base64");
}

export async function extractWaybillsFromImageBuffer(
  imageBuffer: Buffer
): Promise<WaybillExtractionResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      isWaybillImage: false,
      entries: [],
      error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY สำหรับอ่านรูปใบส่งของ",
    };
  }

  let base64Jpeg: string;
  try {
    base64Jpeg = await prepareWaybillJpegBase64(imageBuffer);
  } catch (err) {
    return {
      ok: false,
      isWaybillImage: false,
      entries: [],
      error: err instanceof Error ? err.message : "เตรียมรูปภาพไม่สำเร็จ",
    };
  }

  const preferred = process.env.GEMINI_SLIP_MODEL?.trim();
  const modelsToTry = Array.from(
    new Set(
      preferred
        ? [preferred, "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.1-flash-lite"]
        : ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.1-flash-lite"]
    )
  );

  const client = new GoogleGenAI({ apiKey });
  let lastErr: Error | null = null;

  for (const model of modelsToTry) {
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
            text: WAYBILL_PROMPT,
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: WAYBILL_JSON_SCHEMA,
        },
      });

      const rawText = interaction.output_text;
      if (!rawText) throw new Error("Empty Gemini output");
      const parsed = parseJsonFromText(rawText);
      const isWaybillList = Boolean(parsed.isWaybillList);
      const carrierHint =
        typeof parsed.carrierHint === "string" ? parsed.carrierHint : null;
      const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : [];

      const entries: ExtractedWaybillEntry[] = [];
      const seenTracking = new Set<string>();

      for (const raw of rawEntries) {
        if (!raw || typeof raw !== "object") continue;
        const r = raw as Record<string, unknown>;
        const waybillNumber = String(r.waybillNumber || "")
          .replace(/\s+/g, "")
          .replace(/[^A-Za-z0-9-]/g, "")
          .toUpperCase();
        if (!waybillNumber || waybillNumber.length < 6) continue;
        if (seenTracking.has(waybillNumber)) continue;
        seenTracking.add(waybillNumber);

        const rawPhone = String(r.phone || "").replace(/[^\d+]/g, "");
        const phone = normalizeThaiPhone(rawPhone) || rawPhone.replace(/\D/g, "");
        const recipientName = String(r.recipientName || "").trim();
        const carrier = inferCarrierFromTracking(
          waybillNumber,
          typeof r.carrier === "string" ? r.carrier : carrierHint
        );

        entries.push({
          index: typeof r.index === "number" && Number.isFinite(r.index) ? r.index : null,
          waybillNumber,
          recipientName,
          phone,
          carrier,
        });
      }

      return {
        ok: true,
        isWaybillImage: isWaybillList && entries.length > 0,
        entries,
        model,
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      console.warn(`[Waybill AI] Model ${model} failed:`, lastErr.message.slice(0, 140));
    }
  }

  return {
    ok: false,
    isWaybillImage: false,
    entries: [],
    error: lastErr?.message || "ไม่สามารถอ่านรูปใบ Tracking ได้ในขณะนี้",
  };
}
