import fs from "node:fs";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";
import {
  ALL_CATEGORIES,
  ALL_SIZES,
  ALL_STYLES,
  COLOR_PALETTE,
} from "./constants";
import type {
  AiClassificationResult,
  IgComment,
  ProductGroup,
  StatusSource,
  StockStatus,
  StoreConfig,
} from "./types";

const SOLD_PATTERNS = [
  /❌\s*(sold|ขายแล้ว|ปิด|หมด)/i,
  /\bsold\s*out\b/i,
  /\bsoldout\b/i,
  /\bsold\b/i,
  /ขายแล้ว/,
  /ปิดการขาย/,
  /ปิดครับ|ปิดค่ะ/,
  /หมดแล้ว|หมดค่ะ|หมดครับ/,
  /out\s*of\s*stock/i,
  /❌/,
];

const RESERVED_PATTERNS = [
  /ติดจอง/,
  /จองแล้ว/,
  /รอโอน/,
  /ติด\s*cf/i,
  /cf\s*แล้ว/i,
  /\breserved\b/i,
  /\bon\s*hold\b/i,
  /⏳/,
];

const NON_PRODUCT_SIGNALS = [
  /ประกาศ/,
  /แจ้งรอบส่ง/,
  /รอบส่งของ/,
  /แจ้งเลขพัสดุ/,
  /tracking/i,
  /วันหยุดร้าน/,
  /รีวิวจากลูกค้า|รีวิวลูกค้า|thank\s*you\s*for\s*support/i,
  /ขอบคุณลูกค้า/,
  /ตารางเวลา/,
  /เปิดร้านแล้ว/,
];

export function detectStatusFromIg(
  caption: string,
  comments: IgComment[],
  igUsername: string,
  config: Pick<StoreConfig, "syncSoldFromCaption" | "syncSoldFromOwnerComment">
): {
  status: StockStatus;
  statusSource: StatusSource;
  statusEvidence?: string;
} {
  // 1. Check IG caption first
  if (config.syncSoldFromCaption) {
    for (const pattern of SOLD_PATTERNS) {
      const match = caption.match(pattern);
      if (match) {
        const line = extractMatchingLine(caption, match[0]);
        return {
          status: "sold",
          statusSource: "ig_caption",
          statusEvidence: `แคปชัน IG: "${line}"`,
        };
      }
    }

    for (const pattern of RESERVED_PATTERNS) {
      const match = caption.match(pattern);
      if (match) {
        const line = extractMatchingLine(caption, match[0]);
        return {
          status: "reserved",
          statusSource: "ig_caption",
          statusEvidence: `แคปชัน IG: "${line}"`,
        };
      }
    }
  }

  // 2. Check store owner's own comments on the IG post (ignores random customer comments)
  if (config.syncSoldFromOwnerComment && comments.length > 0) {
    const normalizedOwner = igUsername.replace(/^@/, "").toLowerCase();
    const ownerComments = [...comments]
      .filter((c) => c.username.replace(/^@/, "").toLowerCase() === normalizedOwner)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    for (const comment of ownerComments) {
      for (const pattern of SOLD_PATTERNS) {
        if (pattern.test(comment.text)) {
          return {
            status: "sold",
            statusSource: "ig_owner_comment",
            statusEvidence: `เม้นต์ @${comment.username}: "${comment.text}"`,
          };
        }
      }
      for (const pattern of RESERVED_PATTERNS) {
        if (pattern.test(comment.text)) {
          return {
            status: "reserved",
            statusSource: "ig_owner_comment",
            statusEvidence: `เม้นต์ @${comment.username}: "${comment.text}"`,
          };
        }
      }
    }
  }

  return {
    status: "available",
    statusSource: "ig_caption",
  };
}

function extractMatchingLine(text: string, token: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const found = lines.find((line) =>
    line.toLowerCase().includes(token.toLowerCase())
  );
  return (found || token).slice(0, 72);
}

function extractPrice(caption: string): number | null {
  const patterns = [
    /(?:ราคา|price|฿|thb)\s*[:：]?\s*([0-9]{1,2},?[0-9]{3}|[0-9]{2,4})/i,
    /([0-9]{1,2},[0-9]{3}|[0-9]{3,4})\s*(?:\.-|บาท|baht|฿|thb)/i,
  ];
  for (const p of patterns) {
    const match = caption.match(p);
    if (match?.[1]) {
      const parsed = Number(match[1].replace(/,/g, ""));
      if (parsed >= 50 && parsed <= 50000) return parsed;
    }
  }
  return null;
}

function detectCategoryAndGroup(text: string): {
  group: ProductGroup;
  category: string;
} {
  const lower = text.toLowerCase();
  // Remove garment pocket phrases ("กระเป๋าหน้า", "กระเป๋าเสื้อ", etc.) before checking for bag keywords
  const withoutPockets = lower.replace(
    /กระเป๋า(?:หน้า|ข้าง|เสื้อ|หลัง|อก|ลับ|เจาะ|แปะ)/g,
    ""
  );

  // Explicit bag types first (high specificity)
  if (/tote|โท้ท|ถุงผ้า|กระเป๋าผ้า/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าโท้ท" };
  }
  if (/messenger|เมสเซนเจอร์|สะพายเฉียงฝาปิด/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าเมสเซนเจอร์" };
  }
  if (/crossbody|sling|crescent|กระเป๋าสะพายข้าง|คาดอก/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าสะพายข้าง" };
  }
  if (/shoulder\s*bag|กระเป๋าสะพายไหล่|กระเป๋าหนัง/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าสะพายไหล่" };
  }
  if (/กระเป๋าเป้|backpack/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าสะพายข้าง" };
  }

  // Shirts / Tops
  if (/jacket|workwear|chore|แจ็คเก็ต|แจ็กเก็ต|เสื้อคลุม|coat/.test(lower)) {
    return { group: "shirt", category: "แจ็คเก็ต / เสื้อคลุม" };
  }
  if (/sweatshirt|crewneck|hoodie|สเวตเตอร์|เสื้อกันหนาว|แขนยาวผ้าสำลี/.test(lower)) {
    return { group: "shirt", category: "สเวตเตอร์" };
  }
  if (/polo|โปโล|คอปก/.test(lower)) {
    return { group: "shirt", category: "เสื้อโปโล" };
  }
  if (/shirt|oxford|เชิ้ต|แขนยาวกระดุม|เชิ้ตแขนสั้น/.test(lower)) {
    return { group: "shirt", category: "เสื้อเชิ้ต" };
  }
  if (/tee|t-shirt|เสื้อยืด|เสื้อวินเทจ|เสื้อ/.test(lower)) {
    return { group: "shirt", category: "เสื้อยืด" };
  }

  // Fallback generic bag check
  if (/กระเป๋า|\bbag\b/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าสะพายข้าง" };
  }

  return { group: "other", category: "เสื้อยืด" };
}

function detectColor(text: string): { color: string; colorHex: string } {
  const lower = text.toLowerCase();
  for (const item of COLOR_PALETTE) {
    if (item.keywords.some((kw) => lower.includes(kw.toLowerCase()))) {
      return { color: item.name, colorHex: item.hex };
    }
  }
  return { color: "ดำ", colorHex: "#1C1B1A" };
}

function detectSizeAndMeasurements(
  caption: string,
  group: ProductGroup
): { size: string; measurements: string; fitOrCapacity: string } {
  const lower = caption.toLowerCase();

  if (group === "bag") {
    const dimMatch = caption.match(
      /(\d{1,2}(?:\.\d)?\s*[x×]\s*\d{1,2}(?:\.\d)?(?:\s*[x×]\s*\d{1,2}(?:\.\d)?)?\s*(?:cm|ซม\.?|นิ้ว|"))/i
    );
    const measurements = dimMatch ? dimMatch[1].replace(/x/gi, "×") : "ขนาดมาตรฐาน";

    if (/ใหญ่|large|โน้ตบุ๊ก|laptop|15"|16"|a4|ใบใหญ่/.test(lower)) {
      return {
        size: "ใหญ่ (L)",
        measurements,
        fitOrCapacity: /โน้ตบุ๊ก|laptop|15"/.test(lower)
          ? 'ใส่โน้ตบุ๊ก 15" / เอกสาร A4 ได้'
          : "จุของได้เยอะ ใส่ A4 ได้",
      };
    }
    if (/เล็ก|mini|small|ใบเล็ก|กะทัดรัด/.test(lower)) {
      return {
        size: "เล็ก (S)",
        measurements,
        fitOrCapacity: "ใบกะทัดรัด ใส่มือถือ/กระเป๋าสตางค์",
      };
    }
    return {
      size: "กลาง (M)",
      measurements,
      fitOrCapacity: /ipad|ไอแพด/.test(lower)
        ? "ใส่ iPad / ของใช้ประจำวันได้ครบ"
        : "ขนาดกำลังดี ใส่ของใช้ประจำวันครบ",
    };
  }

  // Shirt measurements: อก XX ยาว YY
  const chestMatch = caption.match(/(?:อก|chest)\s*[:：]?\s*(\d{2}(?:\.\d)?)/i);
  const lengthMatch = caption.match(/(?:ยาว|length)\s*[:：]?\s*(\d{2}(?:\.\d)?)/i);
  const chest = chestMatch ? Number(chestMatch[1]) : null;
  const length = lengthMatch ? Number(lengthMatch[1]) : null;

  let measurements = "";
  if (chest && length) {
    measurements = `อก ${chest}" / ยาว ${length}"`;
  } else if (chest) {
    measurements = `อก ${chest}"`;
  } else {
    measurements = "สอบถามขนาดเพิ่มเติมทาง DM";
  }

  // Explicit size label
  const explicitSize = caption.match(
    /(?:size|ไซส์|ไซซ์)\s*[:：]?\s*(XXL|XL|L|M|S|Freesize|Free\s*size)\b/i
  );
  let size = "L";
  if (explicitSize?.[1]) {
    const raw = explicitSize[1].toUpperCase().replace(/\s+/g, "");
    size = raw === "FREESIZE" ? "Freesize" : raw;
  } else if (chest) {
    if (chest <= 38) size = "S";
    else if (chest <= 42) size = "M";
    else if (chest <= 46) size = "L";
    else if (chest <= 50) size = "XL";
    else size = "XXL";
  } else if (/freesize|ฟรีไซส์/i.test(lower)) {
    size = "Freesize";
  }

  let fitOrCapacity = "ทรง Regular Fit ใส่สบาย";
  if (/oversize|โอเวอร์ไซส์/i.test(lower)) fitOrCapacity = "ทรง Oversize ใส่หลวมสวย";
  else if (/boxy|บ็อกซี่/i.test(lower)) fitOrCapacity = "ทรง Boxy Fit ครอปกำลังดี";
  else if (/relaxed|ทรงหลวม/i.test(lower)) fitOrCapacity = "ทรง Relaxed Fit ใส่สบาย";

  return { size, measurements, fitOrCapacity };
}

function detectStyles(caption: string, group: ProductGroup, category: string): string[] {
  const lower = caption.toLowerCase();
  const styles = new Set<string>();

  if (/oversize|โอเวอร์ไซส์/.test(lower)) styles.add("Oversize");
  if (/vintage|วินเทจ|ฟอก|90s|workwear|มือสอง|ถัก|ลูกฟูก|corduroy/.test(lower)) {
    styles.add("วินเทจ");
  }
  if (/minimal|มินิมอล|เรียบ|คลีน|clean|สุภาพ|oxford|เชิ้ต|โปโล/.test(lower)) {
    styles.add("มินิมอล");
  }
  if (/street|สตรีท|เท่|nylon|ไนลอน|boxy|workwear/.test(lower)) {
    styles.add("สตรีท");
  }
  if (/ทำงาน|ออฟฟิศ|office|สุภาพ|เชิ้ต|โปโล|โน้ตบุ๊ก|laptop|a4/.test(lower)) {
    styles.add("ใส่ทำงาน");
  }
  if (/เที่ยว|everyday|daily|outdoor|ลุย|เดย์ลี่|วันหยุด/.test(lower)) {
    styles.add("ใส่เที่ยว");
  }
  if (/คาเฟ่|cafe|ชิล|น่ารัก|เกาหลี|ญี่ปุ่น/.test(lower)) {
    styles.add("คาเฟ่");
  }
  if (/เรียน|มหาลัย|นักศึกษา|a4|โน้ตบุ๊ก|tote|เมสเซนเจอร์/.test(lower)) {
    styles.add("ใส่ไปเรียน");
  }
  if (/unisex|ยูนิเซ็กส์|ใส่ได้ทั้งชายหญิง|ชายหญิง/.test(lower)) {
    styles.add("Unisex");
  }

  if (styles.size === 0) {
    styles.add("ใส่เที่ยว");
    if (group === "bag") styles.add("Unisex");
    else if (category === "เสื้อเชิ้ต" || category === "เสื้อโปโล") styles.add("ใส่ทำงาน");
    else styles.add("มินิมอล");
  }

  return Array.from(styles).slice(0, 4);
}

function extractTitle(caption: string, fallbackCategory: string, color: string): string {
  const firstLine = caption
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !/^(❌|🔴|⏳)?\s*(sold|ขายแล้ว|ปิดการขาย|ติดจอง)/i.test(line));

  if (firstLine) {
    const cleaned = firstLine
      .replace(/❌\s*(sold\s*out|sold|ขายแล้ว)/gi, "")
      .replace(/^[•\-–—✨🔥🖤🤍🤎💚💙📌🛍️🎒👕]+\s*/g, "")
      .replace(/#\S+/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
    if (cleaned.length >= 4) {
      return cleaned.slice(0, 64);
    }
  }
  return `${fallbackCategory} สี${color}`;
}

export function classifyLocally(
  caption: string,
  comments: IgComment[],
  igUsername: string,
  config: Pick<StoreConfig, "syncSoldFromCaption" | "syncSoldFromOwnerComment">
): AiClassificationResult {
  const price = extractPrice(caption);
  const { group, category } = detectCategoryAndGroup(caption);
  const { color, colorHex } = detectColor(caption);
  const { size, measurements, fitOrCapacity } = detectSizeAndMeasurements(caption, group);
  const styles = detectStyles(caption, group, category);
  const statusInfo = detectStatusFromIg(caption, comments, igUsername, config);

  const hasNonProductSignal = NON_PRODUCT_SIGNALS.some((p) => p.test(caption));
  const hasProductDetails =
    price !== null ||
    /(?:อก|ยาว|size|ไซส์|cm|ซม\.|ราคา|พร้อมส่ง|sold|cf|dm)/i.test(caption);

  const isProduct = !(hasNonProductSignal && !hasProductDetails) && group !== "other";

  if (!isProduct) {
    return {
      isProduct: false,
      confidence: 95,
      reason: hasNonProductSignal
        ? "ตรวจพบว่าเป็นโพสต์ประกาศ/รีวิวของร้าน ไม่ใช่รายการสินค้าขาย จึงคัดกรองออกอัตโนมัติ"
        : "ไม่พบข้อมูลประเภทสินค้า (เสื้อ/กระเป๋า) หรือราคาในแคปชัน",
      provider: "local-ai",
      title: extractTitle(caption, "โพสต์ทั่วไป", color),
      group: "other",
      category: "โพสต์ทั่วไป",
      color,
      colorHex,
      size: "-",
      measurements: "-",
      fitOrCapacity: "-",
      styles: [],
      price: null,
      status: "available",
      statusSource: "default",
    };
  }

  const title = extractTitle(caption, category, color);
  const confidence = price !== null ? 94 : 86;

  return {
    isProduct: true,
    confidence,
    reason: `จำแนกเป็น ${group === "bag" ? "กระเป๋า" : "เสื้อ"} (${category}) สี${color} ไซส์ ${size}${price ? ` ราคา ${price.toLocaleString()} บาท` : ""}${
      statusInfo.status !== "available" ? ` · สถานะ: ${statusInfo.statusEvidence}` : ""
    }`,
    provider: "local-ai",
    title,
    group,
    category,
    color,
    colorHex,
    size,
    measurements,
    fitOrCapacity,
    styles,
    price,
    status: statusInfo.status,
    statusSource: statusInfo.statusSource,
    statusEvidence: statusInfo.statusEvidence,
  };
}

async function loadImageAsBase64(imageUrl: string): Promise<{ data: string; mimeType: string } | null> {
  try {
    if (imageUrl.startsWith("/")) {
      const localPath = path.join(process.cwd(), "public", imageUrl.replace(/^\/+/, ""));
      if (!fs.existsSync(localPath)) return null;
      const bytes = fs.readFileSync(localPath);
      const ext = path.extname(localPath).toLowerCase();
      const mimeType =
        ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      return { data: bytes.toString("base64"), mimeType };
    }

    if (imageUrl.startsWith("http://") || imageUrl.startsWith("https://")) {
      const res = await fetch(imageUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;
      const arrayBuffer = await res.arrayBuffer();
      const mimeType = res.headers.get("content-type")?.split(";")[0] || "image/jpeg";
      return { data: Buffer.from(arrayBuffer).toString("base64"), mimeType };
    }
    return null;
  } catch {
    return null;
  }
}

export async function classifyIgPostWithAI(params: {
  caption: string;
  imageUrl?: string;
  comments?: IgComment[];
  igUsername: string;
  config: Pick<StoreConfig, "syncSoldFromCaption" | "syncSoldFromOwnerComment">;
}): Promise<AiClassificationResult> {
  const comments = params.comments ?? [];
  const deterministicStatus = detectStatusFromIg(
    params.caption,
    comments,
    params.igUsername,
    params.config
  );

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return classifyLocally(params.caption, comments, params.igUsername, params.config);
  }

  try {
    const client = new GoogleGenAI({ apiKey });
    const ownerCommentsText = comments
      .filter(
        (c) =>
          c.username.replace(/^@/, "").toLowerCase() ===
          params.igUsername.replace(/^@/, "").toLowerCase()
      )
      .map((c) => `- @${c.username}: ${c.text}`)
      .join("\n");

    const promptText = `คุณคือระบบ AI คัดกรองสินค้าสำหรับร้านแฟชั่น Instagram ชื่อ @${params.igUsername} ซึ่งขายทั้งเสื้อผ้าและกระเป๋า
วิเคราะห์โพสต์ Instagram ด้านล่าง (ทั้งรูปภาพถ้ามี และแคปชัน + คอมเมนต์เจ้าของร้าน) แล้วส่งผลลัพธ์เป็น JSON ตาม Schema เท่านั้น:

กฎสำคัญ:
1. ถ้าเป็นโพสต์ประกาศ รอบส่งของ รีวิวลูกค้า หรือโพสต์ไลฟ์สไตล์ที่ไม่ได้ขายสินค้า ให้ตั้ง isProduct = false
2. แยก group เป็น "shirt" (เสื้อทุกชนิด) หรือ "bag" (กระเป๋าทุกชนิด) หรือ "other"
3. category ต้องเลือกจากรายการ: ${ALL_CATEGORIES.join(", ")}
4. color ต้องเลือกจากรายการ: ${COLOR_PALETTE.map((c) => c.name).join(", ")} (ดูจากทั้งรูปและแคปชัน)
5. size ต้องเลือกจาก: ${ALL_SIZES.join(", ")}
6. styles เลือกได้ 1-4 ค่า จาก: ${ALL_STYLES.join(", ")}
7. status: ถ้าแคปชันหรือคอมเมนต์ของเจ้าของร้านมีคำว่า SOLD / ❌ / ขายแล้ว / ปิดการขาย -> "sold", ถ้าติดจอง/รอโอน -> "reserved", นอกนั้น -> "available"

แคปชันโพสต์ IG:
"""
${params.caption}
"""
${ownerCommentsText ? `\nคอมเมนต์ของเจ้าของร้าน:\n${ownerCommentsText}` : ""}`;

    const imagePayload = params.imageUrl ? await loadImageAsBase64(params.imageUrl) : null;
    const input = imagePayload
      ? [
          {
            type: "image" as const,
            mime_type: imagePayload.mimeType,
            data: imagePayload.data,
          },
          {
            type: "text" as const,
            text: promptText,
          },
        ]
      : promptText;

    const schema = {
      type: "object",
      properties: {
        isProduct: { type: "boolean" },
        confidence: { type: "number" },
        reason: { type: "string" },
        title: { type: "string" },
        group: { type: "string", enum: ["shirt", "bag", "other"] },
        category: { type: "string" },
        color: { type: "string" },
        size: { type: "string" },
        measurements: { type: "string" },
        fitOrCapacity: { type: "string" },
        styles: { type: "array", items: { type: "string" } },
        price: { type: ["number", "null"] },
        status: { type: "string", enum: ["available", "reserved", "sold"] },
      },
      required: [
        "isProduct",
        "confidence",
        "reason",
        "title",
        "group",
        "category",
        "color",
        "size",
        "measurements",
        "fitOrCapacity",
        "styles",
        "price",
        "status",
      ],
    };

    const interaction = await client.interactions.create({
      model: "gemini-4-hydrogen",
      input,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema,
      },
    });

    const rawText = interaction.output_text;
    if (!rawText) {
      throw new Error("Empty output from Gemini API");
    }
    const parsed = JSON.parse(rawText);
    const paletteMatch = COLOR_PALETTE.find((c) => c.name === parsed.color);
    const matchedColor = paletteMatch
      ? { color: paletteMatch.name, colorHex: paletteMatch.hex }
      : detectColor(`${parsed.color} ${params.caption}`);

    const finalStatus: StockStatus =
      deterministicStatus.status !== "available"
        ? deterministicStatus.status
        : parsed.status || "available";

    return {
      isProduct: Boolean(parsed.isProduct),
      confidence: Math.min(100, Math.max(50, Number(parsed.confidence) || 92)),
      reason: String(parsed.reason || "วิเคราะห์ด้วย Gemini 4 Hydrogen"),
      provider: "gemini",
      title: String(parsed.title || "สินค้าจาก IG"),
      group: parsed.group === "bag" ? "bag" : parsed.group === "shirt" ? "shirt" : "other",
      category: String(parsed.category || "เสื้อยืด"),
      color: matchedColor.color,
      colorHex: matchedColor.colorHex,
      size: String(parsed.size || "L"),
      measurements: String(parsed.measurements || "-"),
      fitOrCapacity: String(parsed.fitOrCapacity || "-"),
      styles: Array.isArray(parsed.styles) ? parsed.styles.slice(0, 4) : ["ใส่เที่ยว"],
      price: typeof parsed.price === "number" ? parsed.price : null,
      status: finalStatus,
      statusSource:
        deterministicStatus.status !== "available"
          ? deterministicStatus.statusSource
          : "ig_caption",
      statusEvidence: deterministicStatus.statusEvidence,
    };
  } catch (err) {
    console.warn("[AI Classifier] Gemini API fallback to local classifier:", err);
    return classifyLocally(params.caption, comments, params.igUsername, params.config);
  }
}
