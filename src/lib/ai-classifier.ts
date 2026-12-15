import fs from "node:fs";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";
import { ALL_CATEGORIES, ALL_STYLES, COLOR_PALETTE } from "./constants";
import type {
  AiClassificationResult,
  BagCarryType,
  IgComment,
  PantsLength,
  ProductGroup,
  SleeveLength,
  StatusSource,
  StockStatus,
  StoreConfig,
  StructuredMeasurements,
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
  /\d+\s*คิว/i,
  /ติดคิว|คิว\s*dm|มีคิว|จองคิว|ต่อคิว/i,
  /รับ\s*c?f/i,
  /ติดจอง/,
  /จองแล้ว/,
  /รอโอน/,
  /ติด\s*cf/i,
  /cf\s*แล้ว/i,
  /\breserved\b/i,
  /\bon\s*hold\b/i,
  /⏳/,
];

const OWNER_CONFIRM_SOLD_PATTERNS = [
  /^\s*ยืนยัน/i,
  /ยืนยันแล้ว/,
  /ยืนยันครับ|ยืนยันค่ะ/,
  /ยืนยันยอด|ยืนยันสลิป|ยืนยันการโอน/,
  /ได้รับยอดแล้ว|ยอดเข้าแล้ว|โอนแล้วครับ|โอนแล้วค่ะ/,
  /คอนเฟิร์ม|^\s*confirm\b/i,
];

const AVAILABLE_OVERRIDE_PATTERNS = [
  /หลุดจอง/,
  /หลุดคิว/,
  /ว่างแล้ว/,
  /ว่างครับ|ว่างค่ะ/,
  /เปิดว่าง/,
  /ยกเลิกคิว/,
  /ยกเลิกออเดอร์/,
];

function isBotWebComment(text: string): boolean {
  const trimmed = text.trim();
  return /^🤖/u.test(trimmed) || trimmed.includes("[บอทเว็บ]");
}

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
      const fromBot = isBotWebComment(comment.text);

      // Human admin comments can unlock ("หลุดจอง") or confirm SOLD ("ยืนยัน" / "SOLD" / "ขายแล้ว")
      if (!fromBot) {
        if (AVAILABLE_OVERRIDE_PATTERNS.some((p) => p.test(comment.text))) {
          return {
            status: "available",
            statusSource: "ig_owner_comment",
            statusEvidence: `เม้นต์แอดมิน @${comment.username}: "${comment.text}"`,
          };
        }
        for (const pattern of [...SOLD_PATTERNS, ...OWNER_CONFIRM_SOLD_PATTERNS]) {
          if (pattern.test(comment.text)) {
            return {
              status: "sold",
              statusSource: "ig_owner_comment",
              statusEvidence: `เม้นต์แอดมิน @${comment.username}: "${comment.text}"`,
            };
          }
        }
      } else {
        // Bot SOLD comments (e.g. "🤖 ❌SOLD❌ (#SP...)") trigger SOLD after admin confirms in /admin.
        // Bot reserved comments ("🤖 ติดจองแล้ว ... ⏳") intentionally never match SOLD_PATTERNS.
        for (const pattern of SOLD_PATTERNS) {
          if (pattern.test(comment.text)) {
            return {
              status: "sold",
              statusSource: "ig_owner_comment",
              statusEvidence: `🤖 "${comment.text}"`,
            };
          }
        }
      }

      for (const pattern of RESERVED_PATTERNS) {
        if (pattern.test(comment.text)) {
          return {
            status: "reserved",
            statusSource: "ig_owner_comment",
            statusEvidence: fromBot
              ? `🤖 "${comment.text}"`
              : `เม้นต์ @${comment.username}: "${comment.text}"`,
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

function extractLotAndItemCode(caption: string): {
  codeHint?: string;
  lotCode?: string;
} {
  const itemMatch = caption.match(/\b(L(\d{2,4})\.\d{1,3})\b/i);
  if (itemMatch) {
    return {
      codeHint: itemMatch[1].toUpperCase(),
      lotCode: `L${itemMatch[2]}`,
    };
  }
  const hatSaleMatch = caption.match(/\b(HAT\s*#\d{1,3})\b/i);
  if (hatSaleMatch) {
    return {
      codeHint: hatSaleMatch[1].replace(/\s+/g, " ").toUpperCase(),
    };
  }
  const lotOnly = caption.match(/\bLOT\s*(\d{2,4})\b/i);
  if (lotOnly) {
    return { lotCode: `L${lotOnly[1]}` };
  }
  return {};
}

function extractDefectNote(caption: string): string | undefined {
  // Use horizontal whitespace [ \t]* so an empty "▪️ตำหนิ: \n▪️ราคา: 260฿" NEVER captures the next line!
  const match = caption.match(/ตำหนิ[ \t]*[:：][ \t]*([^\n\r]*)/);
  const cleaned = match?.[1]?.trim();
  if (
    !cleaned ||
    /^(-|ไม่มี|none|ปกติ)$/i.test(cleaned) ||
    /^(?:▪️|▪|🌐|🌀|ราคา|size)/i.test(cleaned)
  ) {
    return undefined;
  }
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
  const headText = text.split(/\r?\n/).slice(0, 5).join(" ").toLowerCase();
  const withoutPockets = headText.replace(
    /กระเป๋า(?:หน้า|ข้าง|เสื้อ|หลัง|อก|ลับ|เจาะ|แปะ)/g,
    ""
  );

  // 1. Deterministic measurement line markers used by @sapapsupap.store
  const hasChestMarker = /รอบอก/.test(headText);
  const hasWaistMarker = /รอบเอว/.test(headText);
  const hasBagMarker = /สายพร้อมกระเป๋า/.test(headText);
  const hasHatMarker = /รอบหัว|รอบศีรษะ/.test(headText);

  // Hats (multi-hat sale drops + single-hat LOT posts)
  if (
    hasHatMarker ||
    /หมวก|บัคเก็ต|บักเก็ต|เบเร่ต์|เบเรต์|หมวกฟักทอง|บีนนี่|flat\s*cap|beanie|beret|bucket\s*hat/.test(
      headText
    )
  ) {
    if (/บัคเก็ต|บักเก็ต|bucket/.test(headText)) {
      return { group: "hat", category: "หมวกบักเก็ต" };
    }
    if (/เบเร่ต์|เบเรต์|ฟักทอง|beret/.test(headText)) {
      return { group: "hat", category: "หมวกเบเร่ต์ / ฟักทอง" };
    }
    if (/ไหมพรม|บีนนี่|beanie|knit/.test(headText)) {
      return { group: "hat", category: "หมวกไหมพรม" };
    }
    if (/แก๊ป|flat\s*cap|นักบิน|\bcap\b/.test(headText)) {
      return { group: "hat", category: "หมวกแก๊ป / แฟลตแคป" };
    }
    return { group: "hat", category: "หมวกวินเทจ / อื่นๆ" };
  }

  // Pants
  if (hasWaistMarker || /กางเกง|pants|trousers|jeans|shorts|cargo/.test(headText)) {
    if (/ขาสั้น|shorts/.test(headText)) return { group: "pants", category: "กางเกงขาสั้น" };
    if (/คาร์โก้|cargo/.test(headText)) return { group: "pants", category: "กางเกงคาร์โก้" };
    if (/ยีนส์|denim|jeans/.test(headText)) return { group: "pants", category: "กางเกงยีนส์" };
    if (/ขาบาน/.test(headText)) return { group: "pants", category: "กางเกงขาบาน" };
    if (/ทรงกระบอก/.test(headText)) return { group: "pants", category: "กางเกงทรงกระบอก" };
    return { group: "pants", category: "กางเกงวินเทจ / อื่นๆ" };
  }

  // Bags (including store typo "กระเป๋าสะพาน")
  if (
    hasBagMarker ||
    /กระเป๋าย่าม|ย่าม|กระเป๋าเป้|backpack|กระเป๋าทรงโท้ท|tote|โท้ท|เมสเซนเจอร์|messenger|คาดอก|คาดเอว|waist\s*bag|sling\s*bag|กระเป๋าสะพาย|กระเป๋าสะพาน|crossbody|shoulder\s*bag/.test(
      withoutPockets
    )
  ) {
    if (/คาดอก|คาดเอว|waist\s*bag|fanny|body\s*bag|sling/.test(withoutPockets)) {
      return { group: "bag", category: "กระเป๋าคาดอก / เอว" };
    }
    if (/กระเป๋าย่าม|ย่าม/.test(withoutPockets)) {
      return { group: "bag", category: "กระเป๋าย่าม" };
    }
    if (/สะพายหลัง|หูรูด|กระเป๋าเป้|เป้|backpack|rucksack/.test(withoutPockets)) {
      return { group: "bag", category: "กระเป๋าเป้ / หูรูด" };
    }
    if (/tote|โท้ท|ถุงผ้า|กระเป๋าผ้า/.test(withoutPockets)) {
      return { group: "bag", category: "กระเป๋าโท้ท" };
    }
    if (/messenger|เมสเซนเจอร์/.test(withoutPockets)) {
      return { group: "bag", category: "กระเป๋าเมสเซนเจอร์" };
    }
    return { group: "bag", category: "กระเป๋าสะพาย" };
  }

  // Shirts / Tops (explicit keywords OR "( รอบอก / ยาว )" marker!)
  if (
    hasChestMarker ||
    /jacket|workwear|chore|แจ็คเก็ต|แจ็กเก็ต|เสื้อคลุม|เสื้อโค้ท|โค้ท|เสื้อสูท|สูท|coat|sweatshirt|crewneck|hoodie|สเวตเตอร์|คาร์ดิแกน|เสื้อกั๊ก|แขนกุด|vest|polo|โปโล|คอปก|คอจีน|ทรงจีน|shirt|oxford|เชิ้ต|tee|t-shirt|เสื้อยืด|เสื้อ/.test(
      headText
    )
  ) {
    if (/เสื้อกั๊ก|กั๊ก|แขนกุด|vest|sleeveless|tank\s*top/.test(headText)) {
      return { group: "shirt", category: "เสื้อกั๊ก / แขนกุด" };
    }
    if (/jacket|workwear|chore|แจ็คเก็ต|แจ็กเก็ต|เสื้อคลุม|เสื้อโค้ท|โค้ท|เสื้อสูท|สูท|coat/.test(headText)) {
      return { group: "shirt", category: "แจ็คเก็ต / เสื้อคลุม" };
    }
    if (/sweatshirt|crewneck|hoodie|สเวตเตอร์|คาร์ดิแกน|แขนยาวผ้าสำลี/.test(headText)) {
      return { group: "shirt", category: "สเวตเตอร์" };
    }
    if (/คอจีน|ทรงจีน/.test(headText)) {
      return { group: "shirt", category: "เสื้อคอจีน" };
    }
    if (/polo|โปโล|คอปก/.test(headText)) {
      return { group: "shirt", category: "เสื้อโปโล" };
    }
    if (/tee|t-shirt|เสื้อยืด/.test(headText)) {
      return { group: "shirt", category: "เสื้อยืด" };
    }
    return { group: "shirt", category: "เสื้อเชิ้ต" };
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
  if (visualHint) return visualHint;
  return { color: "ดำ", colorHex: "#1C1B1A" };
}

export function extractRealMeasurements(
  caption: string,
  group: ProductGroup
): {
  size: string;
  shortSize: string;
  measurements: string;
  fitOrCapacity: string;
  numeric: StructuredMeasurements;
} {
  const headText = caption.split(/\r?\n/).slice(0, 5).join("\n");

  if (group === "hat") {
    // Pattern 1: Size: 50-52 / 56-64 / 54~ / 56 (รอบหัว cm)
    const headCmMatch = headText.match(
      /size\s*[:：]?\s*(\d{2})(?:\s*[-–~]\s*(\d{2}))?(~)?/i
    );
    const dimMatch = headText.match(
      /size\s*[:：]?\s*(\d{1,2}(?:\.\d)?)\s*[*x×]\s*(\d{1,2}(?:\.\d)?)/i
    );
    const isTwoSided = /ใส่ได้สองด้าน/.test(headText);
    const modelNote = /แบบสูง/.test(headText)
      ? "นายแบบสูง 176 cm."
      : "ดูขนาดรอบหัว (cm) บนรูปได้เลย";

    if (headCmMatch && !dimMatch) {
      const minCm = Number(headCmMatch[1]);
      const maxCm = headCmMatch[2] ? Number(headCmMatch[2]) : undefined;
      const tilde = Boolean(headCmMatch[3]);
      if (minCm >= 46 && minCm <= 68) {
        const rangeStr = maxCm
          ? `${minCm}-${maxCm} cm`
          : tilde
          ? `${minCm}~ cm`
          : `${minCm} cm`;
        return {
          size: `รอบหัว ${rangeStr}`,
          shortSize: rangeStr,
          measurements: `รอบหัว ${rangeStr}`,
          fitOrCapacity: isTwoSided
            ? `ใส่ได้สองด้าน · ${modelNote}`
            : `หมวกวินเทจคัดสรร · ${modelNote}`,
          numeric: {
            headMinCm: minCm,
            headMaxCm: maxCm ?? minCm,
            standardSizes: ["Freesize"],
          },
        };
      }
    }

    if (dimMatch) {
      const w = Number(dimMatch[1]);
      const h = Number(dimMatch[2]);
      return {
        size: `ขนาด ${w}×${h}"`,
        shortSize: `${w}×${h}"`,
        measurements: `กว้าง×ยาว ${w}×${h}"`,
        fitOrCapacity: `หมวกวินเทจคัดสรร · ${modelNote}`,
        numeric: { standardSizes: ["Freesize"] },
      };
    }

    if (/ดูรอบหัวบนรูป/.test(headText)) {
      return {
        size: "ดูรอบหัวบนรูป (cm)",
        shortSize: "ดูในรูป",
        measurements: "ระบุรอบหัว (cm) ไว้ด้านบนรูปสินค้า",
        fitOrCapacity: isTwoSided
          ? "ใส่ได้สองด้าน · เอฟตามเลขใต้โพสต์หรือทัก DM ได้เลย"
          : "หมวกวินเทจคัดสรร · ดูรอบหัว (cm) บนรูปได้เลย",
        numeric: { standardSizes: ["Freesize"] },
      };
    }

    return {
      size: "Freesize",
      shortSize: "Freesize",
      measurements: "Freesize (รอบหัวมาตรฐาน)",
      fitOrCapacity: isTwoSided
        ? `ใส่ได้สองด้าน · ${modelNote}`
        : `หมวกวินเทจคัดสรร · ${modelNote}`,
      numeric: { standardSizes: ["Freesize"] },
    };
  }

  if (group === "bag") {
    // Pattern: Size: 17*17/37 or 14*10 / 30
    const realBagMatch = headText.match(
      /size\s*[:：]?\s*(\d{1,2}(?:\.\d)?)\s*[*x×]\s*(\d{1,2}(?:\.\d)?)(?:\s*\/\s*(\d{1,2}(?:\.\d)?))?/i
    );
    if (realBagMatch) {
      const bagWidth = Number(realBagMatch[1]);
      const bagHeight = Number(realBagMatch[2]);
      const bagStrap = realBagMatch[3] ? Number(realBagMatch[3]) : undefined;
      const size = bagStrap
        ? `${bagWidth}×${bagHeight} / สาย ${bagStrap}"`
        : `${bagWidth}×${bagHeight}"`;
      const shortSize = `${bagWidth}×${bagHeight}"`;
      const measurements = bagStrap
        ? `กระเป๋า ${bagWidth}×${bagHeight}" · สายรวม ${bagStrap}"`
        : `กระเป๋า ${bagWidth}×${bagHeight}"`;
      const fitOrCapacity = /สายปรับได้/.test(headText)
        ? "สายปรับระดับได้ · นายแบบสูง 176 cm."
        : /หลายแบบ/.test(headText)
        ? "สะพายได้หลายแบบ · นายแบบสูง 176 cm."
        : "สะพายคล่องตัว · นายแบบสูง 176 cm.";
      const maxDim = Math.max(bagWidth, bagHeight);
      const bagBucket = maxDim >= 19 ? "L" : maxDim >= 15 ? "M" : "S";
      return {
        size,
        shortSize,
        measurements,
        fitOrCapacity,
        numeric: {
          bagWidth,
          bagHeight,
          bagStrap,
          standardSizes: [bagBucket],
        },
      };
    }

    return {
      size: "สะพายได้หลายแบบ",
      shortSize: "หลายแบบ",
      measurements: "สะพายได้หลายแบบ (ดูเทียบสัดส่วนนายแบบ 176 cm.)",
      fitOrCapacity: "สะพายได้หลายแบบ · นายแบบสูง 176 cm.",
      numeric: { standardSizes: ["M"] },
    };
  }

  if (group === "pants") {
    // Pattern 1: Size: 28-48 / 36 ( รอบเอว / ยาว )
    const waistRangeSlash = headText.match(
      /size\s*[:：]?\s*(\d{2})\s*[-–]\s*(\d{2})\s*\/\s*(\d{2}(?:\.\d)?)/i
    );
    // Pattern 2: เอว 30-33 ยาว 30 or เอว 32 ยาว 40
    const explicitThaiWaist = headText.match(
      /เอว\s*[:：]?\s*(\d{2})(?:\s*[-–]\s*(\d{2}))?(?:\s*[\s/]+\s*ยาว\s*[:：]?\s*(\d{2}(?:\.\d)?))?/i
    );
    // Pattern 3: Size: 32 / 38 (fixed waist / length)
    const fixedSlash = headText.match(/size\s*[:：]?\s*(\d{2})\s*\/\s*(\d{2}(?:\.\d)?)/i);

    let waistMin: number | undefined;
    let waistMax: number | undefined;
    let garmentLength: number | undefined;

    if (waistRangeSlash) {
      waistMin = Number(waistRangeSlash[1]);
      waistMax = Number(waistRangeSlash[2]);
      garmentLength = Number(waistRangeSlash[3]);
    } else if (explicitThaiWaist) {
      waistMin = Number(explicitThaiWaist[1]);
      waistMax = explicitThaiWaist[2] ? Number(explicitThaiWaist[2]) : waistMin;
      garmentLength = explicitThaiWaist[3] ? Number(explicitThaiWaist[3]) : undefined;
    } else if (fixedSlash) {
      waistMin = Number(fixedSlash[1]);
      waistMax = waistMin;
      garmentLength = Number(fixedSlash[2]);
    }

    if (waistMin !== undefined && waistMax !== undefined) {
      const waistLabel =
        waistMin === waistMax ? `เอว ${waistMin}` : `เอว ${waistMin}-${waistMax}`;
      const size = garmentLength ? `${waistLabel} ยาว ${garmentLength}` : `${waistLabel}"`;
      const shortSize = waistLabel;
      const measurements = garmentLength
        ? `${waistLabel}" / ยาว ${garmentLength}"`
        : `${waistLabel}"`;
      const fitOrCapacity = /เชือกผูกเอว/.test(headText)
        ? "เอวยืดมีเชือกผูกปรับได้ · นายแบบสูง 176 cm."
        : /ขาบาน/.test(headText)
        ? "ทรงขาบานเอวยืด ใส่สบาย · นายแบบสูง 176 cm."
        : "ทรงสวยผ้าใส่สบาย · นายแบบสูง 176 cm.";

      // AI maps exact waist range [waistMin, waistMax] into ALL fitting standard S/M/L/XL/XXL/Freesize filter buckets!
      const standardSizes: string[] = [];
      if (waistMin <= 28 && waistMax >= 24) standardSizes.push("S");
      if (waistMin <= 31 && waistMax >= 29) standardSizes.push("M");
      if (waistMin <= 34 && waistMax >= 32) standardSizes.push("L");
      if (waistMin <= 38 && waistMax >= 35) standardSizes.push("XL");
      if (waistMax >= 39) standardSizes.push("XXL");
      if (waistMax - waistMin >= 10) standardSizes.push("Freesize");
      if (standardSizes.length === 0) standardSizes.push("Freesize");

      return {
        size,
        shortSize,
        measurements,
        fitOrCapacity,
        numeric: { waistMin, waistMax, garmentLength, standardSizes },
      };
    }

    return {
      size: "สอบถามขนาดทาง DM",
      shortSize: "DM",
      measurements: "สอบถามรอบเอว/ความยาวทาง DM",
      fitOrCapacity: "ทรงวินเทจ ใส่สบาย",
      numeric: { standardSizes: ["Freesize"] },
    };
  }

  // Shirts: อก XX ยาว YY or Size: 46/29 ( รอบอก / ยาว )
  const chestMatch = headText.match(/(?:อก|chest)\s*[:：]?\s*(\d{2}(?:\.\d)?)/i);
  const lengthMatch = headText.match(/(?:ยาว|length)\s*[:：]?\s*(\d{2}(?:\.\d)?)/i);
  const slashMatch = headText.match(/size\s*[:：]?\s*(\d{2})\s*\/\s*(\d{2}(?:\.\d)?)/i);

  const chest = chestMatch
    ? Number(chestMatch[1])
    : slashMatch
    ? Number(slashMatch[1])
    : undefined;
  const garmentLength = lengthMatch
    ? Number(lengthMatch[1])
    : slashMatch
    ? Number(slashMatch[2])
    : undefined;

  if (chest !== undefined) {
    const size = garmentLength ? `อก ${chest} ยาว ${garmentLength}` : `อก ${chest}"`;
    const shortSize = `อก ${chest}"`;
    const measurements = garmentLength
      ? `อก ${chest}" / ยาว ${garmentLength}"`
      : `อก ${chest}"`;
    const fitOrCapacity =
      /oversize|โอเวอร์ไซส์/i.test(headText) || chest >= 46
        ? "ทรง Oversize ใส่หลวมสวย · นายแบบสูง 176 cm."
        : "ทรงวินเทจคัดสรร ใส่สบาย · นายแบบสูง 176 cm.";
    const standardSizes: string[] = [];
    if (chest <= 38) standardSizes.push("S");
    else if (chest <= 42) standardSizes.push("M");
    else if (chest <= 46) standardSizes.push("L");
    else if (chest <= 50) standardSizes.push("XL");
    else standardSizes.push("XXL");
    if (chest >= 44) standardSizes.push("Freesize");

    return {
      size,
      shortSize,
      measurements,
      fitOrCapacity,
      numeric: { chest, garmentLength, standardSizes },
    };
  }

  return {
    size: "สอบถามขนาดทาง DM",
    shortSize: "DM",
    measurements: "สอบถามอก/ยาวเพิ่มเติมทาง DM",
    fitOrCapacity: "ทรงวินเทจคัดสรร ใส่สบาย",
    numeric: { standardSizes: ["Freesize"] },
  };
}

export function detectSubAttributes(
  caption: string,
  group: ProductGroup,
  category: string,
  numeric: StructuredMeasurements
): {
  sleeveLength?: SleeveLength;
  pantsLength?: PantsLength;
  bagCarryType?: BagCarryType;
} {
  const headText = caption.split(/\r?\n/).slice(0, 5).join(" ").toLowerCase();
  const withoutPockets = headText.replace(
    /กระเป๋า(?:หน้า|ข้าง|เสื้อ|หลัง|อก|ลับ|เจาะ|แปะ)/g,
    ""
  );

  if (group === "shirt") {
    if (
      category === "เสื้อกั๊ก / แขนกุด" ||
      /แขนกุด|เสื้อกั๊ก|กั๊ก|vest|sleeveless|tank/.test(headText)
    ) {
      return { sleeveLength: "แขนกุด" };
    }
    if (/แขนสั้น|short\s*sleeve|ฮาวาย|hawaii|aloha/.test(headText)) {
      return { sleeveLength: "แขนสั้น" };
    }
    if (
      /แขนยาว|long\s*sleeve|แจ็คเก็ต|แจ็กเก็ต|jacket|เสื้อคลุม|โค้ท|coat|สูท|สเวตเตอร์|sweatshirt|hoodie|คาร์ดิแกน|cardigan|ฟลีซ|fleece/.test(
        headText
      ) ||
      category === "แจ็คเก็ต / เสื้อคลุม" ||
      category === "สเวตเตอร์"
    ) {
      return { sleeveLength: "แขนยาว" };
    }
    if (category === "เสื้อยืด" || category === "เสื้อโปโล") {
      return { sleeveLength: "แขนสั้น" };
    }
    // Most vintage shirts / mandarin-collar shirts in this shop without "แขนสั้น" are long-sleeve
    return { sleeveLength: "แขนยาว" };
  }

  if (group === "pants") {
    const len = numeric.garmentLength;
    if (
      category === "กางเกงขาสั้น" ||
      /ขาสั้น|\bshorts\b|short\s*pants/.test(headText) ||
      (len !== undefined && len > 0 && len <= 24)
    ) {
      return { pantsLength: "ขาสั้น" };
    }
    if (
      /สามส่วน|3\s*ส่วน|สี่ส่วน|4\s*ส่วน|ห้าส่วน|5\s*ส่วน|6\s*ส่วน|เจ็ดส่วน|7\s*ส่วน|cropped|capri/.test(
        headText
      ) ||
      (len !== undefined && len >= 25 && len <= 32)
    ) {
      return { pantsLength: "สามส่วน / ห้าส่วน" };
    }
    return { pantsLength: "ขายาว" };
  }

  if (group === "bag") {
    if (
      category === "กระเป๋าเป้ / หูรูด" ||
      /สะพายหลัง|กระเป๋าเป้|เป้|backpack|rucksack|หูรูด/.test(withoutPockets)
    ) {
      return { bagCarryType: "สะพายหลัง" };
    }
    if (
      category === "กระเป๋าคาดอก / เอว" ||
      /คาดอก|คาดเอว|waist\s*bag|fanny|body\s*bag|sling/.test(withoutPockets)
    ) {
      return { bagCarryType: "คาดอก / เอว" };
    }
    if (
      category === "กระเป๋าโท้ท" ||
      (/โท้ท|tote|ถุงผ้า|กระเป๋าถือ|handbag/.test(withoutPockets) &&
        !/สะพายข้าง|crossbody|เมสเซนเจอร์/.test(withoutPockets))
    ) {
      return { bagCarryType: "ถือ / โท้ท" };
    }
    return { bagCarryType: "สะพายข้าง" };
  }

  return {};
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
  if (group === "bag" || group === "hat" || /unisex|ทรงกระบอก/.test(headText)) styles.add("Unisex");
  if (group === "hat") {
    styles.add("ใส่เที่ยว");
    styles.add("คาเฟ่");
  }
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
      .replace(/^HAT\s*#\d{1,3}\s*/i, "")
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
  const { codeHint, lotCode } = extractLotAndItemCode(caption);
  const price = extractPrice(caption);
  const defectNote = extractDefectNote(caption);
  const { group, category } = detectCategoryAndGroup(caption);
  const { color, colorHex } = detectColor(caption, visualColorHint);
  const { size, shortSize, measurements, fitOrCapacity, numeric } = extractRealMeasurements(
    caption,
    group
  );
  const subAttrs = detectSubAttributes(caption, group, category, numeric);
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
      shortSize: "-",
      measurements: "-",
      fitOrCapacity: "-",
      styles: [],
      price: null,
      status: "available",
      statusSource: "default",
    };
  }

  const title = extractTitle(caption, category);
  const groupTh =
    group === "hat"
      ? "หมวก"
      : group === "bag"
      ? "กระเป๋า"
      : group === "pants"
      ? "กางเกง"
      : "เสื้อ";

  return {
    isProduct: true,
    confidence: 95,
    reason: `จำแนกเป็น ${groupTh} (${category}) สี${color} · ${size}${
      price ? ` · ฿${price.toLocaleString()}` : ""
    }${statusInfo.status !== "available" ? ` · ${statusInfo.statusEvidence}` : ""}`,
    provider: "local-ai",
    codeHint,
    lotCode,
    ...numeric,
    ...subAttrs,
    title,
    group,
    category,
    color,
    colorHex,
    size,
    shortSize,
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
  skipGemini?: boolean;
}): Promise<AiClassificationResult> {
  const comments = params.comments ?? [];
  const local = classifyLocally(
    params.caption,
    comments,
    params.igUsername,
    params.config,
    params.visualColorHint
  );

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (params.skipGemini || !apiKey) {
    return local;
  }

  try {
    const client = new GoogleGenAI({ apiKey });
    const promptText = `คุณคือระบบ AI คัดกรองสินค้าสำหรับร้าน @${params.igUsername} (สภาพสุภาพ.สโตร์) ซึ่งขายเสื้อ กางเกง กระเป๋า และหมวกมือสอง
ดูรูปภาพจริง (เพื่อระบุโทนสีจริงของสินค้า) และอ่านแคปชันด้านล่าง แล้วส่งผลลัพธ์เป็น JSON ตาม Schema เท่านั้น:

กฎสำคัญ:
1. ถ้าเป็นโพสต์แจ้งจัดส่ง / รีวิว / โพสต์สรุปล็อตลงครบแล้ว / Teaser ให้ตั้ง isProduct = false
2. group: "shirt" (เสื้อ), "pants" (กางเกง), "bag" (กระเป๋า), "hat" (หมวก), หรือ "other"
3. category เลือกจาก: ${ALL_CATEGORIES.join(", ")}
4. color ดูจากรูปภาพจริง เลือกจาก: ${COLOR_PALETTE.map((c) => c.name).join(", ")}
5. styles เลือก 1-4 ค่า จาก: ${ALL_STYLES.join(", ")}
6. status: ถ้ามี ▪️ราคา❌SOLD❌ หรือ SOLD / ขายแล้ว -> "sold", ติดจอง -> "reserved", นอกนั้น -> "available"

แคปชันโพสต์ IG:
"""
${params.caption}
"""`;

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
        group: { type: "string", enum: ["shirt", "pants", "bag", "hat", "other"] },
        category: { type: "string" },
        color: { type: "string" },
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
    const validGroup: ProductGroup =
      parsed.group === "hat" ||
      parsed.group === "bag" ||
      parsed.group === "pants" ||
      parsed.group === "shirt"
        ? parsed.group
        : "other";
    const paletteMatch = COLOR_PALETTE.find((c) => c.name === parsed.color);
    const matchedColor = paletteMatch
      ? { color: paletteMatch.name, colorHex: paletteMatch.hex }
      : { color: local.color, colorHex: local.colorHex };

    // Always extract deterministic exact measurements in store's format (เอว 30-33 ยาว 30, อก 44 ยาว 28, etc.)
    const realMeas = extractRealMeasurements(params.caption, validGroup);
    const resolvedCategory = String(parsed.category || local.category);
    const subAttrs = detectSubAttributes(
      params.caption,
      validGroup,
      resolvedCategory,
      realMeas.numeric
    );

    const finalStatus: StockStatus =
      local.status !== "available" ? local.status : parsed.status || "available";

    return {
      ...local,
      isProduct: Boolean(parsed.isProduct),
      confidence: Math.min(100, Math.max(50, Number(parsed.confidence) || 94)),
      reason: String(parsed.reason || "วิเคราะห์รูปและแคปชันด้วย Gemini 4 Hydrogen"),
      provider: "gemini",
      title: String(parsed.title || local.title),
      group: validGroup,
      category: resolvedCategory,
      color: matchedColor.color,
      colorHex: matchedColor.colorHex,
      size: realMeas.size,
      shortSize: realMeas.shortSize,
      measurements: realMeas.measurements,
      fitOrCapacity: realMeas.fitOrCapacity,
      ...realMeas.numeric,
      ...subAttrs,
      styles: Array.isArray(parsed.styles) ? parsed.styles.slice(0, 4) : local.styles,
      price: typeof parsed.price === "number" ? parsed.price : local.price,
      status: finalStatus,
    };
  } catch (err) {
    console.warn("[AI Classifier] Gemini API fallback to local classifier:", err);
    return local;
  }
}
