import { GoogleGenAI } from "@google/genai";
import sharp, { type OverlayOptions } from "sharp";
import { COLOR_PALETTE } from "./constants";
import type { ProductGroup, ProductRecord } from "./types";

export interface VisualQueryAnalysis {
  group: ProductGroup;
  subCategory: string;
  primaryColor: string;
  secondaryColors: string[];
  sleeveLength: string | null;
  pantsLength: string | null;
  bagCarryType: string | null;
  pattern: string;
  brandOrText: string | null;
  keywords: string[];
  summaryTh: string;
}

export interface VisualSearchMatch {
  product: ProductRecord;
  confidence: number;
  reasonTh: string;
  stage: "vision_reranked" | "attribute_scored";
}

export interface VisualSearchResult {
  analysis: VisualQueryAnalysis;
  matches: VisualSearchMatch[];
  totalUnsoldScanned: number;
  shortlistCount: number;
  engine: string;
  elapsedMs: number;
}

const VALID_COLORS = COLOR_PALETTE.map((c) => c.name);

function parseJsonLoose(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  const slice =
    firstBrace >= 0 && lastBrace > firstBrace
      ? candidate.slice(firstBrace, lastBrace + 1)
      : candidate;
  return JSON.parse(slice) as Record<string, unknown>;
}

/**
 * Calls Gemini Vision using whichever credential is configured:
 * 1. Direct GEMINI_API_KEY (auto-detects Vertex Express `AQ.` keys vs standard AI Studio keys)
 * 2. Vercel AI Gateway (via OIDC header or AI_GATEWAY_API_KEY)
 */
async function callVisionJson(params: {
  imagesBase64: string[];
  prompt: string;
  oidcToken?: string | null;
}): Promise<{ json: Record<string, unknown>; engine: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (apiKey) {
    const isVertexExpress = apiKey.startsWith("AQ.");
    const attempts: Array<{ client: GoogleGenAI; model: string; label: string }> = isVertexExpress
      ? [
          { client: new GoogleGenAI({ vertexai: true, apiKey }), model: "gemini-2.5-flash", label: "vertex:gemini-2.5-flash" },
          { client: new GoogleGenAI({ vertexai: true, apiKey }), model: "gemini-2.0-flash", label: "vertex:gemini-2.0-flash" },
          { client: new GoogleGenAI({ apiKey }), model: "gemini-2.5-flash", label: "gemini:gemini-2.5-flash" },
        ]
      : [
          { client: new GoogleGenAI({ apiKey }), model: "gemini-2.5-flash", label: "gemini:gemini-2.5-flash" },
          { client: new GoogleGenAI({ apiKey }), model: "gemini-2.0-flash", label: "gemini:gemini-2.0-flash" },
        ];

    for (const attempt of attempts) {
      try {
        const parts: Array<
          | { inlineData: { mimeType: string; data: string } }
          | { text: string }
        > = params.imagesBase64.map((b64) => ({
          inlineData: { mimeType: "image/jpeg", data: b64 },
        }));
        parts.push({ text: params.prompt });

        const resp = await attempt.client.models.generateContent({
          model: attempt.model,
          contents: [{ role: "user", parts }],
          config: {
            temperature: 0.1,
            responseMimeType: "application/json",
          },
        });

        const text = resp.text;
        if (text && text.trim()) {
          return {
            json: parseJsonLoose(text),
            engine: attempt.label,
          };
        }
      } catch (err) {
        console.warn(
          `[VisualSearch] Direct ${attempt.label} failed:`,
          err instanceof Error ? err.message.slice(0, 140) : err
        );
      }
    }
  }

  // Fallback: Vercel AI Gateway (OIDC token on Vercel or explicit AI_GATEWAY_API_KEY)
  const gatewayToken =
    process.env.AI_GATEWAY_API_KEY?.trim() ||
    params.oidcToken?.trim() ||
    process.env.VERCEL_OIDC_TOKEN?.trim();

  if (gatewayToken) {
    const gatewayModels = [
      process.env.AI_GATEWAY_MODEL?.trim() || "google/gemini-2.5-flash",
      "google/gemini-3-flash",
    ];
    for (const model of Array.from(new Set(gatewayModels))) {
      try {
        const content: Array<
          { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
        > = [{ type: "text", text: params.prompt }];
        for (const b64 of params.imagesBase64) {
          content.push({
            type: "image_url",
            image_url: { url: `data:image/jpeg;base64,${b64}` },
          });
        }

        const res = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${gatewayToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            temperature: 0.1,
            response_format: { type: "json_object" },
            messages: [{ role: "user", content }],
          }),
          signal: AbortSignal.timeout(22000),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content;
        if (text && text.trim()) {
          return {
            json: parseJsonLoose(text),
            engine: `gateway:${model}`,
          };
        }
      } catch (err) {
        console.warn(`[VisualSearch] Gateway ${model} failed:`, err);
      }
    }
  }

  throw new Error("Vision AI ไม่พร้อมใช้งานชั่วคราว (ตรวจสอบ GEMINI_API_KEY)");
}

async function analyzeInStorePhoto(
  queryBase64: string,
  hints: { group?: string; color?: string; query?: string },
  oidcToken?: string | null
): Promise<{ analysis: VisualQueryAnalysis; engine: string }> {
  const prompt = `คุณคือผู้เชี่ยวชาญคัดแยกสินค้าแฟชั่นมือสองสำหรับร้าน "สภาพสุภาพ.สโตร์" (ขายเสื้อ กางเกง กระเป๋า หมวก)
จงวิเคราะห์สินค้าหลักในรูปถ่ายหน้าร้านนี้ และตอบกลับเป็น JSON เท่านั้น:
{
  "group": "shirt" | "pants" | "bag" | "hat" | "other",
  "subCategory": "ประเภทภาษาไทยสั้นๆ เช่น เสื้อเชิ้ต, แจ็คเก็ต, เสื้อยืด, เสื้อโปโล, สเวตเตอร์, กางเกงขาบาน, กางเกงทรงกระบอก, กางเกงขาสั้น, กางเกงยีนส์, กระเป๋าสะพาย, กระเป๋าเป้, กระเป๋าโท้ท, กระเป๋าย่าม, หมวกบักเก็ต, หมวกแก๊ป, หมวกเบเร่ต์",
  "primaryColor": "เลือก 1 ค่าจาก: ${VALID_COLORS.join(", ")}",
  "secondaryColors": ["เลือกสีรองถ้ามี จากรายการเดียวกัน สูงสุด 2 สี"],
  "sleeveLength": "แขนสั้น" | "แขนยาว" | "แขนกุด" | null,
  "pantsLength": "ขายาว" | "ขาสั้น" | "สามส่วน / ห้าส่วน" | null,
  "bagCarryType": "สะพายข้าง" | "สะพายหลัง" | "ถือ / โท้ท" | "คาดอก / เอว" | null,
  "pattern": "พื้นเรียบ | ลายสก๊อต | ลายทาง | ลายดอก | ลายพราง | ลายกราฟิก | ยีนส์ | ลูกฟูก | ผ้าถัก/ไหมพรม",
  "brandOrText": "ชื่อแบรนด์ ป้ายคอ หรือข้อความ/โลโก้ที่มองเห็นในภาพ (ถ้าไม่เห็นตอบ null)",
  "keywords": ["คำค้นหาสั้นๆ ภาษาไทยและอังกฤษ 5-10 คำ เช่น ปกเชิ้ต, กระเป๋าหน้าอก, ซิป, เชือกรูด, ผ้าลินิน, ลายตาราง, plaid, denim, leather"],
  "summaryTh": "สรุปลักษณะเด่นของสินค้าในรูปเป็นภาษาไทยสั้นๆ 1 ประโยค"
}
${hints.group ? `คำใบ้จากพนักงาน (หมวดสินค้า): ${hints.group}` : ""}
${hints.color ? `คำใบ้จากพนักงาน (สี): ${hints.color}` : ""}
${hints.query ? `คำใบ้เพิ่มเติมจากพนักงาน: ${hints.query}` : ""}`;

  const { json, engine } = await callVisionJson({
    imagesBase64: [queryBase64],
    prompt,
    oidcToken,
  });

  const rawGroup = String(json.group || "").toLowerCase();
  const group: ProductGroup =
    rawGroup === "shirt" || rawGroup === "pants" || rawGroup === "bag" || rawGroup === "hat"
      ? rawGroup
      : hints.group === "shirt" ||
        hints.group === "pants" ||
        hints.group === "bag" ||
        hints.group === "hat"
      ? (hints.group as ProductGroup)
      : "other";

  const rawColor = String(json.primaryColor || "").trim();
  const primaryColor = VALID_COLORS.includes(rawColor) ? rawColor : hints.color || "ดำ";

  const secondaryColors = Array.isArray(json.secondaryColors)
    ? json.secondaryColors.map(String).filter((c) => VALID_COLORS.includes(c))
    : [];

  const keywords = Array.isArray(json.keywords)
    ? json.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 12)
    : [];

  return {
    engine,
    analysis: {
      group,
      subCategory: String(json.subCategory || "").trim() || "สินค้า",
      primaryColor,
      secondaryColors,
      sleeveLength: typeof json.sleeveLength === "string" ? json.sleeveLength : null,
      pantsLength: typeof json.pantsLength === "string" ? json.pantsLength : null,
      bagCarryType: typeof json.bagCarryType === "string" ? json.bagCarryType : null,
      pattern: String(json.pattern || "พื้นเรียบ").trim(),
      brandOrText:
        typeof json.brandOrText === "string" &&
        json.brandOrText.trim() &&
        json.brandOrText.trim().toLowerCase() !== "null"
          ? json.brandOrText.trim()
          : null,
      keywords,
      summaryTh: String(json.summaryTh || `${primaryColor} ${json.subCategory || ""}`).trim(),
    },
  };
}

function normalizeColorFamily(color: string): string {
  if (color === "ครีม / เบจ" || color === "น้ำตาล") return "earth";
  if (color === "ฟ้า" || color === "กรมท่า") return "blue";
  if (color === "ดำ" || color === "เทา") return "dark_neutral";
  if (color === "ขาว") return "white";
  return color;
}

function scoreCandidateProduct(
  p: ProductRecord,
  analysis: VisualQueryAnalysis,
  hints: { group?: string; color?: string; query?: string }
): number {
  let score = 0;

  // 1. Group match (heaviest weight)
  const targetGroup =
    hints.group && hints.group !== "all" ? (hints.group as ProductGroup) : analysis.group;
  if (targetGroup !== "other") {
    if (p.group === targetGroup) score += 50;
    else score -= 45;
  }

  // 2. Color match (exact + close family)
  const targetColor = hints.color && hints.color !== "all" ? hints.color : analysis.primaryColor;
  if (p.color === targetColor) {
    score += 30;
  } else if (analysis.secondaryColors.includes(p.color)) {
    score += 18;
  } else if (normalizeColorFamily(p.color) === normalizeColorFamily(targetColor)) {
    score += 12;
  }

  // 3. Sub-attribute match
  if (p.group === "shirt" && analysis.sleeveLength && p.sleeveLength === analysis.sleeveLength) {
    score += 16;
  }
  if (p.group === "pants" && analysis.pantsLength && p.pantsLength === analysis.pantsLength) {
    score += 16;
  }
  if (p.group === "bag" && analysis.bagCarryType && p.bagCarryType === analysis.bagCarryType) {
    score += 18;
  }

  // 4. Text / Brand / Category / Pattern overlap
  const hay = `${p.code} ${p.title} ${p.category} ${p.color} ${p.size} ${p.styles.join(" ")} ${p.rawCaption || ""}`.toLowerCase();

  if (analysis.brandOrText) {
    const brandTokens = analysis.brandOrText
      .toLowerCase()
      .split(/[\s/&,-]+/)
      .filter((t) => t.length >= 2);
    for (const tok of brandTokens) {
      if (hay.includes(tok)) score += 38;
    }
  }

  if (hints.query && hints.query.trim()) {
    const qTokens = hints.query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    for (const tok of qTokens) {
      if (hay.includes(tok)) score += 35;
    }
  }

  if (analysis.subCategory) {
    const subTokens = analysis.subCategory
      .toLowerCase()
      .split(/[\s/]+/)
      .filter((t) => t.length >= 2);
    for (const tok of subTokens) {
      if (hay.includes(tok)) score += 12;
    }
  }

  if (analysis.pattern && analysis.pattern !== "พื้นเรียบ") {
    const patTokens = analysis.pattern
      .toLowerCase()
      .split(/[\s/]+/)
      .filter((t) => t.length >= 2);
    for (const tok of patTokens) {
      if (hay.includes(tok)) score += 14;
    }
  }

  for (const kw of analysis.keywords) {
    const k = kw.toLowerCase();
    if (k.length >= 2 && hay.includes(k)) score += 7;
  }

  // Slight recency tie-breaker (newer LOTs slightly more likely to be on the front rack)
  const ageDays = Math.max(0, (Date.now() - Date.parse(p.postedAt || "")) / 86400000);
  if (Number.isFinite(ageDays)) {
    score += Math.max(0, 6 - ageDays / 45);
  }

  return score;
}

async function fetchCandidateThumbBuffer(p: ProductRecord): Promise<Buffer | null> {
  const tryUrl = async (url: string): Promise<Buffer | null> => {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(4500),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        },
      });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > 500 ? buf : null;
    } catch {
      return null;
    }
  };

  if (p.imageUrl && p.imageUrl.startsWith("https://")) {
    const buf = await tryUrl(p.imageUrl);
    if (buf) return buf;
  }

  // Self-heal expired IG CDN URL on the fly via Graph API if needed
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const baseId = p.igPostId?.replace(/_hat_\d+$/, "");
  if (token && baseId && /^\d{6,30}$/.test(baseId)) {
    try {
      const host = token.startsWith("EAA")
        ? "https://graph.facebook.com/v22.0"
        : "https://graph.instagram.com/v22.0";
      const r = await fetch(
        `${host}/${baseId}?fields=media_url,thumbnail_url&access_token=${encodeURIComponent(token)}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (r.ok) {
        const j = (await r.json()) as { media_url?: string; thumbnail_url?: string };
        const fresh = j.thumbnail_url || j.media_url;
        if (fresh) return tryUrl(fresh);
      }
    } catch {
      // ignore
    }
  }
  return null;
}

/**
 * Stitches up to 16 candidate product photos into a crisp numbered 4x4 Contact Sheet JPEG
 * so Gemini Vision can compare the in-store photo visually against all 16 candidates in ONE single API call!
 */
async function buildNumberedContactSheet(
  candidates: ProductRecord[]
): Promise<{ base64: string; includedIndices: number[] } | null> {
  const cols = 4;
  const cellW = 190;
  const cellH = 230;
  const gap = 8;
  const rows = Math.ceil(candidates.length / cols);
  const canvasW = cols * cellW + (cols + 1) * gap;
  const canvasH = rows * cellH + (rows + 1) * gap;

  const rawBuffers = await Promise.all(
    candidates.map((c) => fetchCandidateThumbBuffer(c))
  );

  const composites: OverlayOptions[] = [];
  const includedIndices: number[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const raw = rawBuffers[i];
    if (!raw) continue;
    try {
      const tile = await sharp(raw, { failOn: "none" })
        .rotate()
        .resize(cellW, cellH, { fit: "cover", position: "centre" })
        .jpeg({ quality: 78 })
        .toBuffer();

      const col = i % cols;
      const row = Math.floor(i / cols);
      const left = gap + col * (cellW + gap);
      const top = gap + row * (cellH + gap);

      const numLabel = i + 1;
      const codeLabel = candidates[i].code.replace(/[<>&"]/g, "");
      const badgeSvg = Buffer.from(
        `<svg width="${cellW}" height="34" xmlns="http://www.w3.org/2000/svg">
          <rect x="6" y="6" width="118" height="24" rx="12" fill="rgba(18,18,18,0.88)"/>
          <text x="16" y="22" font-family="Arial, sans-serif" font-size="13" font-weight="bold" fill="#FFFFFF">#${numLabel} ${codeLabel}</text>
        </svg>`
      );

      composites.push({ input: tile, left, top });
      composites.push({ input: badgeSvg, left, top });
      includedIndices.push(numLabel);
    } catch {
      // skip corrupt image
    }
  }

  if (includedIndices.length === 0) return null;

  const sheetBuf = await sharp({
    create: {
      width: canvasW,
      height: canvasH,
      channels: 3,
      background: { r: 244, g: 241, b: 235 },
    },
  })
    .composite(composites)
    .jpeg({ quality: 82 })
    .toBuffer();

  return {
    base64: sheetBuf.toString("base64"),
    includedIndices,
  };
}

export async function visualSearchUnsoldProducts(params: {
  photoBuffer: Buffer;
  catalogProducts: ProductRecord[];
  hints?: { group?: string; color?: string; query?: string };
  oidcToken?: string | null;
}): Promise<VisualSearchResult> {
  const startedAt = Date.now();
  const hints = params.hints || {};

  // Filter strictly to unsold (available + reserved) real products not hidden by admin
  const unsoldPool = params.catalogProducts.filter(
    (p) => p.isProduct && !p.hiddenByAdmin && (p.status === "available" || p.status === "reserved")
  );

  // Normalize uploaded in-store photo to compact JPEG
  const queryJpeg = await sharp(params.photoBuffer, { failOn: "none" })
    .rotate()
    .resize({ width: 768, height: 960, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer();
  const queryBase64 = queryJpeg.toString("base64");

  // Stage 1: Gemini Vision extracts garment traits from in-store photo
  let analysis: VisualQueryAnalysis;
  let engine = "local-fallback";
  try {
    const stage1 = await analyzeInStorePhoto(queryBase64, hints, params.oidcToken);
    analysis = stage1.analysis;
    engine = stage1.engine;
  } catch (err) {
    console.warn("[VisualSearch] Stage 1 fallback:", err);
    analysis = {
      group: (hints.group && hints.group !== "all" ? hints.group : "other") as ProductGroup,
      subCategory: "สินค้า",
      primaryColor: hints.color && hints.color !== "all" ? hints.color : "ดำ",
      secondaryColors: [],
      sleeveLength: null,
      pantsLength: null,
      bagCarryType: null,
      pattern: "พื้นเรียบ",
      brandOrText: hints.query || null,
      keywords: hints.query ? hints.query.split(/\s+/) : [],
      summaryTh: "ค้นหาจากตัวกรองและลักษณะสินค้า",
    };
  }

  // Score all unsold items & select Top 16 shortlist
  const scored = unsoldPool
    .map((p) => ({
      product: p,
      score: scoreCandidateProduct(p, analysis, hints),
    }))
    .sort((a, b) => b.score - a.score);

  const shortlist = scored.slice(0, 16).map((s) => s.product);
  if (shortlist.length === 0) {
    return {
      analysis,
      matches: [],
      totalUnsoldScanned: unsoldPool.length,
      shortlistCount: 0,
      engine,
      elapsedMs: Date.now() - startedAt,
    };
  }

  // Stage 2: Build 4x4 numbered Contact Sheet & let Gemini Vision visually compare pixel-for-pixel!
  try {
    const sheet = await buildNumberedContactSheet(shortlist);
    if (sheet) {
      const legend = shortlist
        .map(
          (p, idx) =>
            `#${idx + 1} [${p.code}] ${p.title} | ${p.category} | สี${p.color} | ${p.size}${
              p.price ? ` | ฿${p.price}` : ""
            }`
        )
        .join("\n");

      const rerankPrompt = `คุณคือระบบ AI จับคู่สินค้าขายหน้าร้านสำหรับร้าน "สภาพสุภาพ.สโตร์"
รูปที่ 1 = รูปถ่ายสินค้าจริงหน้าร้านที่ลูกค้ากำลังจะซื้อ
รูปที่ 2 = ตารางรวมรูปสต็อกสินค้าที่ยังว่างในร้าน หมายเลข #1 ถึง #${shortlist.length} (มีป้ายหมายเลข #1..#${shortlist.length} มุมซ้ายบนของแต่ละรูป)

รายการข้อมูลแต่ละหมายเลข:
${legend}

คำสั่ง:
เปรียบเทียบรูปที่ 1 กับทุกรูปในรูปที่ 2 อย่างละเอียด (มองข้ามความต่างของแสง พื้นหลัง การแขวน/วางราบ หรือนายแบบสวมใส่ — ให้ดูที่ **เนื้อผ้า ลวดลาย ทรงปก กระเป๋าเสื้อ/กางเกง กระดุม ซิป สายกระเป๋า โลโก้ และโทนสีจริง**)
แล้วเลือกหมายเลขที่ **มีโอกาสเป็นสินค้าตัวเดียวกันมากที่สุด** สูงสุด 6 อันดับ (เรียงจากเหมือนที่สุดไปน้อยสุด) ตอบเป็น JSON เท่านั้น:
{
  "matches": [
    {
      "index": 1,
      "confidence": 94,
      "reasonTh": "อธิบายจุดที่เหมือนกันชัดเจนเป็นภาษาไทยสั้นๆ 1 ประโยค เช่น ลายสก๊อตโทนสีน้ำตาล-กรม ปกเชิ้ตและกระเป๋าอกตรงกัน"
    }
  ]
}
กฎสำคัญ:
- "index" ต้องเป็นตัวเลข 1 ถึง ${shortlist.length} เท่านั้น ห้ามซ้ำ
- "confidence" ให้คะแนนจริงใจ 0-100 (90+ คือมั่นใจมากว่าเป็นตัวเดียวกันเป๊ะ, 70-89 คือใกล้เคียงมาก, <60 คือคล้ายแค่โทนสี/ทรง)`;

      const stage2 = await callVisionJson({
        imagesBase64: [queryBase64, sheet.base64],
        prompt: rerankPrompt,
        oidcToken: params.oidcToken,
      });
      engine = stage2.engine;

      const rawMatches = Array.isArray(stage2.json.matches) ? stage2.json.matches : [];
      const seenIdx = new Set<number>();
      const reranked: VisualSearchMatch[] = [];

      for (const item of rawMatches) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const idx = Number(rec.index);
        if (!Number.isInteger(idx) || idx < 1 || idx > shortlist.length || seenIdx.has(idx)) {
          continue;
        }
        seenIdx.add(idx);
        const conf = Math.max(5, Math.min(100, Math.round(Number(rec.confidence) || 50)));
        const reasonTh =
          typeof rec.reasonTh === "string" && rec.reasonTh.trim()
            ? rec.reasonTh.trim()
            : "ลักษณะทรงและสีใกล้เคียงกับภาพถ่าย";
        reranked.push({
          product: shortlist[idx - 1],
          confidence: conf,
          reasonTh,
          stage: "vision_reranked",
        });
      }

      if (reranked.length > 0) {
        reranked.sort((a, b) => b.confidence - a.confidence);
        return {
          analysis,
          matches: reranked.slice(0, 6),
          totalUnsoldScanned: unsoldPool.length,
          shortlistCount: shortlist.length,
          engine,
          elapsedMs: Date.now() - startedAt,
        };
      }
    }
  } catch (err) {
    console.warn("[VisualSearch] Stage 2 contact-sheet rerank fallback:", err);
  }

  // Graceful fallback to Stage 1 top scored matches
  const fallbackMatches: VisualSearchMatch[] = scored.slice(0, 6).map((s, idx) => ({
    product: s.product,
    confidence: Math.max(35, Math.min(82, 78 - idx * 7)),
    reasonTh: `หมวด ${s.product.category} สี${s.product.color} ใกล้เคียงกับลักษณะที่ตรวจพบ`,
    stage: "attribute_scored",
  }));

  return {
    analysis,
    matches: fallbackMatches,
    totalUnsoldScanned: unsoldPool.length,
    shortlistCount: shortlist.length,
    engine,
    elapsedMs: Date.now() - startedAt,
  };
}
