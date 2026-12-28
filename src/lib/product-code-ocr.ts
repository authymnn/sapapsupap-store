import { GoogleGenAI } from "@google/genai";
import sharp from "sharp";

const PRODUCT_CODE_RE = /\b(L\d{1,4}\.\d{1,3}|HAT\s*#?\d+)\b/gi;

const OCR_CODES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    codes: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["codes"],
};

const OCR_CODES_PROMPT = `คุณคือระบบ OCR ดึง "รหัสสินค้า" จากภาพแคปหน้าจอโพสต์ Instagram ของร้าน "สภาพสุภาพ.สโตร์" (sapapsupap.store)

ดูภาพแนบทั้งหมดอย่างละเอียด (สำคัญมาก: แม้ภาพแคปโพสต์ IG จะถูกซ้อนอยู่ในแชท LINE OpenChat หรือแชทอื่น ก็ต้องอ่านรหัสจากข้างในภาพแคปโพสต์นั้นด้วย!) แล้วดึงเฉพาะ "รหัสสินค้า" ทั้งหมดที่ปรากฏชัดเจน:
- รูปแบบที่ถูกต้องมี 2 แบบเท่านั้น:
  1) L<ตัวเลข>.<ตัวเลข> เช่น L213.15, L224.42, L225.27, L226.48
  2) HAT #<ตัวเลข> เช่น HAT #12
- ถ้ามีหลายรูปที่มีหลายรหัส ให้ดึงมาให้ครบทุกรหัส
- ห้ามเดาหรือแต่งเลขเอง ถ้าเห็นไม่ชัดหรือไม่มีให้ข้าม
- ไม่ต้องอ่านสลิปโอนเงิน, QR พร้อมเพย์, เบอร์โทร, ราคา (เช่น 200฿/180฿), ขนาด Size หรือแบนเนอร์โฆษณา
- ถ้าไม่มีรหัสสินค้าในภาพเลย ให้ตอบ { "codes": [] }

ตอบเป็น JSON ตาม Schema เท่านั้น`;

function normalizeExtractedCodes(rawCodes: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawCodes) {
    if (typeof item !== "string") continue;
    const matches = item.toUpperCase().match(PRODUCT_CODE_RE);
    if (!matches) continue;
    for (const m of matches) {
      const clean = m.replace(/\s+/g, " ").trim();
      if (!seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
  }
  return out;
}

function parseJsonFromText(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate) as Record<string, unknown>;
}

/**
 * Extracts @sapapsupap.store product codes (e.g. L213.15, L225.27, L226.48, HAT #12)
 * from up to 10 DM attachment images (including IG post screenshots embedded inside LINE OpenChat!)
 * processed in sharp batches of 5 so small caption text stays crystal clear.
 */
export async function extractProductCodesFromImages(
  imageBuffers: Buffer[]
): Promise<string[]> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || imageBuffers.length === 0) return [];

  const prepared: string[] = [];
  for (const buf of imageBuffers.slice(0, 10)) {
    if (!buf || buf.length < 2000 || buf.length > 12 * 1024 * 1024) continue;
    try {
      const jpeg = await sharp(buf, { failOn: "none" })
        .rotate()
        .resize({ width: 1200, height: 2200, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 92 })
        .toBuffer();
      prepared.push(jpeg.toString("base64"));
    } catch {
      // Skip unreadable images
    }
  }
  if (prepared.length === 0) return [];

  const preferred = process.env.GEMINI_SLIP_MODEL?.trim();
  const modelsToTry = Array.from(
    new Set(
      preferred
        ? [preferred, "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.1-flash-lite"]
        : ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.1-flash-lite"]
    )
  );

  const client = new GoogleGenAI({ apiKey });
  const allFound = new Set<string>();

  // Process in batches of 5 images so multi-item screenshots (e.g. embedded inside LINE OpenChat) keep high resolution & recall!
  for (let start = 0; start < prepared.length; start += 5) {
    const batch = prepared.slice(start, start + 5);
    for (const model of modelsToTry) {
      try {
        const input: Array<
          | { type: "image"; mime_type: string; data: string }
          | { type: "text"; text: string }
        > = batch.map((data) => ({
          type: "image" as const,
          mime_type: "image/jpeg",
          data,
        }));
        input.push({ type: "text" as const, text: OCR_CODES_PROMPT });

        const interaction = await Promise.race([
          client.interactions.create({
            model,
            input,
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema: OCR_CODES_SCHEMA,
            },
            store: false,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Timeout on ${model}`)), 15000)
          ),
        ]);

        const rawText = interaction.output_text;
        if (!rawText) continue;
        const parsed = parseJsonFromText(rawText);
        const rawCodes = Array.isArray(parsed.codes) ? parsed.codes : [];
        for (const c of normalizeExtractedCodes(rawCodes)) allFound.add(c);
        break; // move to next batch
      } catch (err) {
        console.warn(
          `[ProductCodeOCR] ${model} failed:`,
          err instanceof Error ? err.message.slice(0, 140) : err
        );
      }
    }
  }

  return Array.from(allFound);
}
