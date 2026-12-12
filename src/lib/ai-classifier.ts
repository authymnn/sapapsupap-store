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
  /ราคา\s*❌?\s*sold\s*❌?/i,
  /❌\s*(sold|ขายแล้ว|ปิด|หมด)/i,
  /\bsold\s*out\b/i,
  /\bsoldout\b/i,
  /\bsold\b/i,
  /ขายแล้ว/,
  /ปิดการขาย/,
  /ปิดครับ|ปิดค่ะ/,
  /หมดแล้ว|หมดค่ะ|หมดครับ/,
  /out\s*of\s*stock/i,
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
  /จัดส่งให้แล้ว/,
  /เช็คเลขแทรค/,
  /ประกาศ/,
  /แจ้งรอบส่ง/,
  /รอบส่งของ/,
  /แจ้งเลขพัสดุ/,
  /tracking/i,
  /วันหยุดร้าน/,
  /new\s*arrivals\s*lot/i,
  /ลงครบแล้ว|แวะมาดูกันได้เลย/,
  /รีวิวจากลูกค้า|รีวิวลูกค้า/,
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

function extractLotCode(caption: string): string | undefined {
  const match = caption.match(/\b(L\d{2,4}\.\d{1,3})\b/i);
  return match?.[1]?.toUpperCase();
}

function extractDefectNote(caption: string): string | undefined {
  const match = caption.match(/ตำหนิ\s*[:：]\s*([^\n\r]+)/);
  const cleaned = match?.[1]?.trim();
  if (!cleaned || /^(-|ไม่มี|none)$/i.test(cleaned)) return undefined;
  return cleaned.slice(0, 80);
}

function extractPrice(caption: string): number | null {
  const patterns = [
    /(?:ราคา|price)\s*[:：]?\s*([0-9]{1,2},?[0-9]{3}|[0-9]{2,4})\s*(?:฿|บาท|\.-)?/i,
    /([0-9]{1,2},[0-9]{3}|[0-9]{3,4})\s*(?:\.-|บาท|baht|฿|thb)/i,
  ];
  for (const p of patterns) {
    const match = caption.match(p);
    if (match?.[1]) {
      // Skip the shipping fee "+40฿" or "เหมา 40฿"
      const parsed = Number(match[1].replace(/,/g, ""));
      if (parsed >= 80 && parsed <= 50000) return parsed;
    }
  }
  return null;
}

function detectCategoryAndGroup(text: string): {
  group: ProductGroup;
  category: string;
} {
  // Prioritize first 3 lines (product header) so boilerplate footer never confuses category
  const headText = text.split(/\r?\n/).slice(0, 4).join(" ").toLowerCase();
  const withoutPockets = headText.replace(
    /กระเป๋า(?:หน้า|ข้าง|เสื้อ|หลัง|อก|ลับ|เจาะ|แปะ)/g,
    ""
  );

  // Pants
  if (/กางเกงขาบาน|ขาบาน/.test(headText)) {
    return { group: "pants", category: "กางเกงขาบาน" };
  }
  if (/กางเกงทรงกระบอก|ทรงกระบอก/.test(headText)) {
    return { group: "pants", category: "กางเกงทรงกระบอก" };
  }
  if (/กางเกง|pants|trousers|jeans|ยีนส์/.test(headText)) {
    return { group: "pants", category: "กางเกงวินเทจ / อื่นๆ" };
  }

  // Bags (including real store typo "กระเป๋าสะพาน" -> กระเป๋าสะพาย!)
  if (/กระเป๋าย่าม|ย่าม/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าย่าม" };
  }
  if (/สะพายได้หลายแบบ|หูรูด|กระเป๋าเป้|backpack/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าเป้ / หูรูด" };
  }
  if (/tote|โท้ท|ถุงผ้า|กระเป๋าผ้า/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าโท้ท" };
  }
  if (/messenger|เมสเซนเจอร์/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าเมสเซนเจอร์" };
  }
  if (/กระเป๋าสะพาย|กระเป๋าสะพาน|crossbody|sling|shoulder\s*bag|กระเป๋าหนัง/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าสะพาย" };
  }

  // Shirts / Tops
  if (/jacket|workwear|chore|แจ็คเก็ต|แจ็กเก็ต|เสื้อคลุม|coat/.test(headText)) {
    return { group: "shirt", category: "แจ็คเก็ต / เสื้อคลุม" };
  }
  if (/sweatshirt|crewneck|hoodie|สเวตเตอร์|คาร์ดิแกน|แขนยาวผ้าสำลี/.test(headText)) {
    return { group: "shirt", category: "สเวตเตอร์" };
  }
  if (/polo|โปโล|คอปก/.test(headText)) {
    return { group: "shirt", category: "เสื้อโปโล" };
  }
  if (/shirt|oxford|เชิ้ต/.test(headText)) {
    return { group: "shirt", category: "เสื้อเชิ้ต" };
  }
  if (/tee|t-shirt|เสื้อยืด|เสื้อ/.test(headText)) {
    return { group: "shirt", category: "เสื้อยืด" };
  }

  if (/กระเป๋า|\bbag\b/.test(withoutPockets)) {
    return { group: "bag", category: "กระเป๋าสะพาย" };
  }

  return { group: "other", category: "อื่นๆ" };
}

function detectColor(
  text: string,
  visualHint?: { color: string; colorHex: string }
): { color: string; colorHex: string } {
  const headText = text.split(/\r?\n/).slice(0, 4).join(" ").toLowerCase();
  for (const item of COLOR_PALETTE) {
    if (item.keywords.some((kw) => headText.includes(kw.toLowerCase()))) {
      return { color: item.name, colorHex: item.hex };
    }
  }
  if (visualHint) {
    return visualHint;
  }
  return { color: "ดำ", colorHex: "#1C1B1A" };
}

function detectSizeAndMeasurements(
  caption: string,
  group: ProductGroup
): { size: string; measurements: string; fitOrCapacity: string } {
  const headText = caption.split(/\r?\n/).slice(0, 5).join("\n");

  if (group === "bag") {
    // Match real store pattern: Size: 17*17/37 or 14*10 / 30
    const realBagMatch = headText.match(
      /size\s*[:：]?\s*(\d{1,2}(?:\.\d)?)\s*[*x×]\s*(\d{1,2}(?:\.\d)?)(?:\s*\/\s*(\d{1,2}(?:\.\d)?))?/i
    );
    if (realBagMatch) {
      const w = Number(realBagMatch[1]);
      const h = Number(realBagMatch[2]);
      const strap = realBagMatch[3];
      const maxDim = Math.max(w, h);
      const size = maxDim >= 18 ? "ใหญ่ (L)" : maxDim >= 15 ? "กลาง (M)" : "เล็ก (S)";
      const measurements = strap
        ? `กระเป๋า ${w}×${h}" · สายรวม ${strap}"`
        : `กระเป๋า ${w}×${h}"`;
      const fitOrCapacity = /สายปรับได้/.test(headText)
        ? "สายปรับระดับได้ · นางแบบสูง 176 cm."
        : /หลายแบบ/.test(headText)
        ? "สะพายได้หลายแบบ · นางแบบสูง 176 cm."
        : "สะพายคล่องตัว · นางแบบสูง 176 cm.";
      return { size, measurements, fitOrCapacity };
    }

    const cmMatch = headText.match(
      /(\d{1,2}(?:\.\d)?\s*[x×*]\s*\d{1,2}(?:\.\d)?(?:\s*[x×*]\s*\d{1,2}(?:\.\d)?)?\s*(?:cm|ซม\.?))/i
    );
    return {
      size: /ใหญ่|15"|a4/i.test(headText)
        ? "ใหญ่ (L)"
        : /เล็ก|mini/i.test(headText)
        ? "เล็ก (S)"
        : "กลาง (M)",
      measurements: cmMatch ? cmMatch[1].replace(/[x*]/gi, "×") : "ขนาดมาตรฐาน (สะพายได้หลายแบบ)",
      fitOrCapacity: /หลายแบบ/.test(headText)
        ? "สะพายได้หลายแบบ · นางแบบสูง 176 cm."
        : "จุของใช้ประจำวันครบ · นางแบบสูง 176 cm.",
    };
  }

  if (group === "pants") {
    // Match real store pattern: Size: 28-48 / 36 ( รอบเอว / ยาว )
    const waistRangeMatch = headText.match(
      /size\s*[:：]?\s*(\d{2})\s*[-–]\s*(\d{2})\s*\/\s*(\d{2}(?:\.\d)?)/i
    );
    if (waistRangeMatch) {
      const minW = Number(waistRangeMatch[1]);
      const maxW = Number(waistRangeMatch[2]);
      const len = waistRangeMatch[3];
      const span = maxW - minW;
      let size = "Freesize";
      if (span >= 14) size = "Freesize";
      else if (maxW <= 34) size = "M";
      else if (maxW <= 36) size = "L";
      else size = "XL";

      const fitOrCapacity = /เชือกผูกเอว/.test(headText)
        ? "เอวยืดมีเชือกผูกปรับได้ · นางแบบสูง 176 cm."
        : /ขาบาน/.test(headText)
        ? "ทรงขาบานเอวยืด ใส่สบาย · นางแบบสูง 176 cm."
        : "ทรงสวยผ้าใส่สบาย · นางแบบสูง 176 cm.";

      return {
        size,
        measurements: `เอว ${minW}–${maxW}" / ยาว ${len}"`,
        fitOrCapacity,
      };
    }

    return {
      size: "Freesize",
      measurements: "สอบถามสัดส่วนเพิ่มเติมทาง DM",
      fitOrCapacity: "ทรงวินเทจ ใส่สบาย",
    };
  }

  // Shirt measurements: อก XX ยาว YY or Size: 44/28
  const chestMatch = headText.match(/(?:อก|chest)\s*[:：]?\s*(\d{2}(?:\.\d)?)/i);
  const lengthMatch = headText.match(/(?:ยาว|length)\s*[:：]?\s*(\d{2}(?:\.\d)?)/i);
  const slashMatch = headText.match(/size\s*[:：]?\s*(\d{2})\s*\/\s*(\d{2}(?:\.\d)?)/i);

  const chest = chestMatch
    ? Number(chestMatch[1])
    : slashMatch
    ? Number(slashMatch[1])
    : null;
  const length = lengthMatch
    ? Number(lengthMatch[1])
    : slashMatch
    ? Number(slashMatch[2])
    : null;

  const measurements =
    chest && length
      ? `อก ${chest}" / ยาว ${length}"`
      : chest
      ? `อก ${chest}"`
      : "สอบถามขนาดเพิ่มเติมทาง DM";

  const explicitSize = headText.match(
    /(?:size|ไซส์|ไซซ์)\s*[:：]?\s*(XXL|XL|L|M|S|Freesize)\b/i
  );
  let size = "L";
  if (explicitSize?.[1]) {
    const raw = explicitSize[1].toUpperCase();
    size = raw === "FREESIZE" ? "Freesize" : raw;
  } else if (chest) {
    if (chest <= 38) size = "S";
    else if (chest <= 42) size = "M";
    else if (chest <= 46) size = "L";
    else if (chest <= 50) size = "XL";
    else size = "XXL";
  }

  const fitOrCapacity = /oversize|โอเวอร์ไซส์/i.test(headText)
    ? "ทรง Oversize ใส่หลวมสวย"
    : "ทรงวินเทจคัดสรร ใส่สบาย";

  return { size, measurements, fitOrCapacity };
}

function detectStyles(caption: string, group: ProductGroup, category: string): string[] {
  const headText = caption.split(/\r?\n/).slice(0, 4).join(" ").toLowerCase();
  const styles = new Set<string>(["วินเทจ"]);

  if (/oversize|โอเวอร์ไซส์/.test(headText)) styles.add("Oversize");
  if (/ลายสก๊อต|ลายสวย|ลายทาง/.test(headText)) styles.add("ลายทาง / ลายสก๊อต");
  if (/ขาบาน|ทรงกระบอก|lugnoncure|ย่าม|cotton|rayon/.test(headText)) styles.add("ญี่ปุ่น");
  if (/โท้ท|สะพาย|สะพาน|เชิ้ต|โปโล/.test(headText)) styles.add("มินิมอล");
  if (/ทำงาน|เชิ้ต|โท้ท|ขาบาน/.test(headText)) styles.add("ใส่ทำงาน");
  if (/เที่ยว|หลายแบบ|สตรีท|แจ็คเก็ต|สเวตเตอร์|กระเป๋า/.test(headText)) styles.add("ใส่เที่ยว");
  if (/คาเฟ่|ลายสก๊อต|ย่าม|โปโล|ขาบาน/.test(headText)) styles.add("คาเฟ่");
  if (group === "bag" || /unisex|ทรงกระบอก/.test(headText)) styles.add("Unisex");
  if (category === "แจ็คเก็ต / เสื้อคลุม") styles.add("สตรีท");

  return Array.from(styles).slice(0, 4);
}

function extractTitle(caption: string, fallbackCategory: string): string {
  const firstLine = caption
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(
      (line) =>
        line.length > 0 &&
        !/^(❌|🔴|⏳)?\s*(sold|ขายแล้ว|ปิดการขาย|ติดจอง)/i.test(line)
    );

  if (firstLine) {
    const cleaned = firstLine
      .replace(/^L\d{2,4}\.\d{1,3}\s*/i, "")
      .replace(/กระเป๋าสะพาน/g, "กระเป๋าสะพาย")
      .replace(/❌\s*(sold\s*out|sold|ขายแล้ว)/gi, "")
      .replace(/^[•\-–—✨🔥🖤🤍🤎💚💙📌🛍️🎒👕]+\s*/g, "")
      .replace(/#\S+/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
    if (cleaned.length >= 4) {
      return cleaned.slice(0, 68);
    }
  }
  return fallbackCategory;
}

export function classifyLocally(
  caption: string,
  comments: IgComment[],
  igUsername: string,
  config: Pick<StoreConfig, "syncSoldFromCaption" | "syncSoldFromOwnerComment">,
  visualColorHint?: { color: string; colorHex: string }
): AiClassificationResult {
  const codeHint = extractLotCode(caption);
  const price = extractPrice(caption);
  const defectNote = extractDefectNote(caption);
  const { group, category } = detectCategoryAndGroup(caption);
  const { color, colorHex } = detectColor(caption, visualColorHint);
  const { size, measurements, fitOrCapacity } = detectSizeAndMeasurements(caption, group);
  const styles = detectStyles(caption, group, category);
  const statusInfo = detectStatusFromIg(caption, comments, igUsername, config);

  const headBlock = caption.split(/\r?\n/).slice(0, 4).join(" ");
  const hasNonProductSignal = NON_PRODUCT_SIGNALS.some((p) => p.test(headBlock));
  const hasLotOrPrice = Boolean(codeHint) || price !== null || /▪️\s*ราคา/.test(caption);

  const isProduct = !hasNonProductSignal && hasLotOrPrice && group !== "other";

  if (!isProduct) {
    return {
      isProduct: false,
      confidence: 96,
      reason: hasNonProductSignal
        ? "ตรวจพบว่าเป็นโพสต์ประกาศ/แจ้งจัดส่ง/สรุปรอบลงสินค้า ไม่ใช่โพสต์ขายรายชิ้น จึงคัดกรองออกอัตโนมัติ"
        : "ไม่พบรหัสล็อต (Lxxx.xx) หรือข้อมูลราคาสินค้าในโพสต์",
      provider: "local-ai",
      title: extractTitle(caption, "โพสต์ประกาศร้าน"),
      group: "other",
      category: "โพสต์ประกาศ",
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

  const title = extractTitle(caption, category);
  const groupTh = group === "bag" ? "กระเป๋า" : group === "pants" ? "กางเกง" : "เสื้อ";

  return {
    isProduct: true,
    confidence: 95,
    reason: `จำแนกเป็น ${groupTh} (${category}) สี${color} · ${measurements}${
      price ? ` · ฿${price.toLocaleString()}` : ""
    }${statusInfo.status !== "available" ? ` · ${statusInfo.statusEvidence}` : ""}`,
    provider: "local-ai",
    codeHint,
    title,
    group,
    category,
    color,
    colorHex,
    size,
    measurements,
    fitOrCapacity,
    defectNote,
    styles,
    price,
    status: statusInfo.status,
    statusSource: statusInfo.statusSource,
    statusEvidence: statusInfo.statusEvidence,
  };
}

async function loadImageAsBase64(
  imageUrl: string
): Promise<{ data: string; mimeType: string } | null> {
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
  visualColorHint?: { color: string; colorHex: string };
}): Promise<AiClassificationResult> {
  const comments = params.comments ?? [];
  const deterministicStatus = detectStatusFromIg(
    params.caption,
    comments,
    params.igUsername,
    params.config
  );
  const codeHint = extractLotCode(params.caption);
  const defectNote = extractDefectNote(params.caption);

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return classifyLocally(
      params.caption,
      comments,
      params.igUsername,
      params.config,
      params.visualColorHint
    );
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

    const promptText = `คุณคือระบบ AI คัดกรองสินค้าสำหรับร้านแฟชั่นมือสองคัดสรรบน Instagram ชื่อ @${params.igUsername} (สภาพสุภาพ.สโตร์) ซึ่งขายทั้งเสื้อ กางเกง และกระเป๋า
วิเคราะห์โพสต์ Instagram ด้านล่าง (ดูสีจริงจากรูปภาพเป็นหลัก เพราะแคปชันร้านมักไม่ระบุสี + อ่านขนาด ราคา ตำหนิ และสถานะ SOLD จากแคปชัน) แล้วส่งผลลัพธ์เป็น JSON ตาม Schema เท่านั้น:

กฎสำคัญ:
1. ถ้าเป็นโพสต์แจ้งจัดส่ง / รีวิว / โพสต์สรุปล็อตลงครบแล้ว / Teaser ให้ตั้ง isProduct = false
2. แยก group เป็น "shirt" (เสื้อ), "pants" (กางเกง), "bag" (กระเป๋า), หรือ "other"
3. category เลือกจาก: ${ALL_CATEGORIES.join(", ")}
4. color ดูจากรูปภาพจริง เลือกจาก: ${COLOR_PALETTE.map((c) => c.name).join(", ")}
5. size เลือกจาก: ${ALL_SIZES.join(", ")}
6. styles เลือก 1-4 ค่า จาก: ${ALL_STYLES.join(", ")}
7. status: ถ้ามี ▪️ราคา❌SOLD❌ หรือ SOLD / ขายแล้ว / ปิดการขาย -> "sold", ติดจอง -> "reserved", นอกนั้น -> "available"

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
        group: { type: "string", enum: ["shirt", "pants", "bag", "other"] },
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
    if (!rawText) throw new Error("Empty output from Gemini API");

    const parsed = JSON.parse(rawText);
    const paletteMatch = COLOR_PALETTE.find((c) => c.name === parsed.color);
    const matchedColor = paletteMatch
      ? { color: paletteMatch.name, colorHex: paletteMatch.hex }
      : detectColor(`${parsed.color} ${params.caption}`, params.visualColorHint);

    const finalStatus: StockStatus =
      deterministicStatus.status !== "available"
        ? deterministicStatus.status
        : parsed.status || "available";

    const validGroup: ProductGroup =
      parsed.group === "bag" || parsed.group === "pants" || parsed.group === "shirt"
        ? parsed.group
        : "other";

    return {
      isProduct: Boolean(parsed.isProduct),
      confidence: Math.min(100, Math.max(50, Number(parsed.confidence) || 93)),
      reason: String(parsed.reason || "วิเคราะห์รูปและแคปชันด้วย Gemini 4 Hydrogen"),
      provider: "gemini",
      codeHint,
      title: String(parsed.title || "สินค้าจาก IG"),
      group: validGroup,
      category: String(parsed.category || "กระเป๋าสะพาย"),
      color: matchedColor.color,
      colorHex: matchedColor.colorHex,
      size: String(parsed.size || "Freesize"),
      measurements: String(parsed.measurements || "-"),
      fitOrCapacity: String(parsed.fitOrCapacity || "-"),
      defectNote,
      styles: Array.isArray(parsed.styles) ? parsed.styles.slice(0, 4) : ["วินเทจ"],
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
    return classifyLocally(
      params.caption,
      comments,
      params.igUsername,
      params.config,
      params.visualColorHint
    );
  }
}
