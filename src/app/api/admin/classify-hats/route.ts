import { GoogleGenAI } from "@google/genai";
import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import sharp, { type OverlayOptions } from "sharp";
import { requireAdminAuth } from "@/lib/admin-auth";
import { COLOR_PALETTE, HAT_CATEGORIES } from "@/lib/constants";
import type { ProductRecord } from "@/lib/types";
import {
  invalidateSupabaseCatalogMemoryCache,
  listCatalogProductsFromDb,
  upsertCatalogProductsToDb,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const VALID_HAT_CATS = new Set<string>(HAT_CATEGORIES);
const COLOR_MAP = new Map(COLOR_PALETTE.map((c) => [c.name, c.hex]));

function parseJsonLoose(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  const slice = first >= 0 && last > first ? candidate.slice(first, last + 1) : candidate;
  return JSON.parse(slice) as Record<string, unknown>;
}

async function fetchImageBuffer(p: ProductRecord): Promise<Buffer | null> {
  const tryUrl = async (url: string): Promise<Buffer | null> => {
    try {
      const r = await fetch(url, {
        signal: AbortSignal.timeout(5000),
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      if (!r.ok) return null;
      const b = Buffer.from(await r.arrayBuffer());
      return b.length > 500 ? b : null;
    } catch {
      return null;
    }
  };

  if (p.imageUrl?.startsWith("https://")) {
    const b = await tryUrl(p.imageUrl);
    if (b) return b;
  }

  // Self-heal expired IG URL via Graph API
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const baseId = p.igPostId?.replace(/_hat_\d+$/, "");
  if (token && baseId && /^\d{6,30}$/.test(baseId)) {
    try {
      const host = token.startsWith("EAA")
        ? "https://graph.facebook.com/v22.0"
        : "https://graph.instagram.com/v22.0";
      const r = await fetch(
        `${host}/${baseId}?fields=media_url,thumbnail_url,children{media_url,thumbnail_url}&access_token=${encodeURIComponent(token)}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (r.ok) {
        const j = (await r.json()) as {
          media_url?: string;
          thumbnail_url?: string;
          children?: { data?: Array<{ media_url?: string; thumbnail_url?: string }> };
        };
        const fresh = j.media_url || j.thumbnail_url || j.children?.data?.[0]?.media_url;
        if (fresh) return tryUrl(fresh);
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ ok: false, error: "GEMINI_API_KEY not configured" }, { status: 500 });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      offset?: number;
      limit?: number;
      onlyGeneric?: boolean;
    };
    const offset = Math.max(0, Number(body.offset) || 0);
    const limit = Math.min(16, Math.max(1, Number(body.limit) || 12));
    const onlyGeneric = body.onlyGeneric !== false;

    const db = await listCatalogProductsFromDb({ limit: 4000 });
    if (!db) {
      return NextResponse.json({ ok: false, error: "Supabase catalog unavailable" }, { status: 500 });
    }

    const allHats = db.products.filter((p) => p.isProduct && p.group === "hat");
    const targets = onlyGeneric
      ? allHats.filter(
          (p) =>
            p.category === "หมวกวินเทจ / อื่นๆ" ||
            p.size.includes("ดูรอบหัว") ||
            p.headMinCm === undefined
        )
      : allHats;

    const batch = targets.slice(offset, offset + limit);
    if (batch.length === 0) {
      return NextResponse.json({
        ok: true,
        updated: 0,
        remaining: 0,
        totalTargets: targets.length,
        totalHats: allHats.length,
      });
    }

    // Build crisp 4-col high-res Contact Sheet (240x300 per tile so top header text "37 | 54-56CM" is crystal clear!)
    const cols = 4;
    const cellW = 240;
    const cellH = 300;
    const gap = 10;
    const rows = Math.ceil(batch.length / cols);
    const canvasW = cols * cellW + (cols + 1) * gap;
    const canvasH = rows * cellH + (rows + 1) * gap;

    const rawBuffers = await Promise.all(batch.map((p) => fetchImageBuffer(p)));
    const composites: OverlayOptions[] = [];
    const included: number[] = [];

    for (let i = 0; i < batch.length; i++) {
      const raw = rawBuffers[i];
      if (!raw) continue;
      try {
        const tile = await sharp(raw, { failOn: "none" })
          .rotate()
          .resize(cellW, cellH, { fit: "cover", position: "top" })
          .jpeg({ quality: 82 })
          .toBuffer();
        const col = i % cols;
        const row = Math.floor(i / cols);
        const left = gap + col * (cellW + gap);
        const top = gap + row * (cellH + gap);
        const idxLabel = i + 1;
        // Put badge at bottom-left so it NEVER covers the shop's "37 | 54-56CM" size text at the top!
        const badgeSvg = Buffer.from(
          `<svg width="78" height="28" xmlns="http://www.w3.org/2000/svg">
            <rect x="4" y="2" width="66" height="24" rx="12" fill="rgba(18,18,18,0.9)"/>
            <text x="16" y="19" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#FFFFFF">#${idxLabel}</text>
          </svg>`
        );
        composites.push({ input: tile, left, top });
        composites.push({ input: badgeSvg, left, top: top + cellH - 30 });
        included.push(idxLabel);
      } catch {
        // skip
      }
    }

    if (included.length === 0) {
      return NextResponse.json({
        ok: true,
        updated: 0,
        remaining: Math.max(0, targets.length - offset - batch.length),
        totalTargets: targets.length,
      });
    }

    const sheetBuf = await sharp({
      create: {
        width: canvasW,
        height: canvasH,
        channels: 3,
        background: { r: 244, g: 241, b: 235 },
      },
    })
      .composite(composites)
      .jpeg({ quality: 85 })
      .toBuffer();

    const prompt = `คุณคือผู้เชี่ยวชาญคัดแยกหมวกวินเทจสำหรับร้าน "สภาพสุภาพ.สโตร์"
ในตารางรูปภาพนี้มีหมวกทั้งหมด ${batch.length} ใบ แต่ละช่องมีป้ายหมายเลข #1 ถึง #${batch.length} อยู่ที่มุมซ้ายล่างของรูป
และด้านบนสุดของแต่ละรูปมักมีตัวเลขขนาดรอบหัวพิมพ์ไว้ เช่น "37 | 54-56CM" หรือ "38 | 52-58CM" หรือ "58CM"

จงวิเคราะห์หมวกทุกใบ (#1 ถึง #${batch.length}) และตอบเป็น JSON เท่านั้น:
{
  "hats": [
    {
      "index": 1,
      "category": "เลือก 1 ค่าจาก: หมวกบักเก็ต | หมวกแก๊ป / แฟลตแคป | หมวกเบเร่ต์ / ฟักทอง | หมวกไหมพรม | หมวกวินเทจ / อื่นๆ",
      "color": "เลือกสีหลักของตัวหมวก 1 ค่าจาก: ${COLOR_PALETTE.map((c) => c.name).join(" | ")}",
      "headMinCm": 54,
      "headMaxCm": 56,
      "shortTitleTh": "ชื่อสั้นภาษาไทยชัดเจน เช่น หมวกบักเก็ตผ้าคอตตอนสีดำ, หมวกไหมพรมสีเขียวขี้ม้า, หมวกเบเร่ต์ผ้าวูลสีน้ำตาล, หมวกแก๊ปวินเทจสีกรมท่า"
    }
  ]
}
กฎสำคัญ:
- ดูทรงหมวกให้แม่นยำ:
  * หมวกปีกรอบ/ทรงถัง/ทรงบักเก็ต/ทิวลิป/ซาฟารี = "หมวกบักเก็ต"
  * หมวกแก๊ปมีปีกหน้า, แฟลตแคป (flat cap), หมวกนักบิน, กะลาสีมีปีกหน้า = "หมวกแก๊ป / แฟลตแคป"
  * หมวกเบเร่ต์ (beret), หมวกฟักทอง, หมวกทรงกลมแบนไม่มีปีกรอบ = "หมวกเบเร่ต์ / ฟักทอง"
  * หมวกไหมพรม/บีนนี่ (beanie)/ถักโครเชต์/นิต = "หมวกไหมพรม"
  * ทรงอื่นๆ เช่น หมวกปีกกว้าง/ฟาง/ทรงแปลก = "หมวกวินเทจ / อื่นๆ"
- อ่านขนาดรอบหัว (CM) จากข้อความด้านบนสุดของแต่ละรูปอย่างละเอียด: ถ้าเห็น "54-56CM" ให้ตอบ headMinCm: 54, headMaxCm: 56; ถ้าเห็น "58CM" ตอบ 58, 58; ถ้าไม่เห็นหรืออ่านไม่ชัดให้ตอบ null`;

    const client = new GoogleGenAI({ apiKey });
    let parsed: Record<string, unknown> | null = null;
    for (const model of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]) {
      try {
        const interaction = await Promise.race([
          client.interactions.create({
            model,
            input: [
              { type: "image" as const, mime_type: "image/jpeg", data: sheetBuf.toString("base64") },
              { type: "text" as const, text: prompt },
            ],
            response_format: { type: "text", mime_type: "application/json" },
            store: false,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Timeout on ${model}`)), 18000)
          ),
        ]);
        if (interaction.output_text) {
          parsed = parseJsonLoose(interaction.output_text);
          break;
        }
      } catch (err) {
        console.warn(`[ClassifyHats] ${model} failed:`, err instanceof Error ? err.message : err);
      }
    }

    if (!parsed || !Array.isArray(parsed.hats)) {
      return NextResponse.json({ ok: false, error: "AI classification failed" }, { status: 500 });
    }

    const toUpsert: ProductRecord[] = [];
    const summary: Array<{ code: string; category: string; color: string; size: string }> = [];

    for (const row of parsed.hats) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const idx = Number(r.index);
      if (!Number.isInteger(idx) || idx < 1 || idx > batch.length) continue;
      const orig = batch[idx - 1];

      const rawCat = String(r.category || "").trim();
      const nextCat = VALID_HAT_CATS.has(rawCat) ? rawCat : orig.category;
      const rawColor = String(r.color || "").trim();
      const nextColor = COLOR_MAP.has(rawColor) ? rawColor : orig.color;
      const nextColorHex = COLOR_MAP.get(nextColor) ?? orig.colorHex;

      const hMinRaw = Number(r.headMinCm);
      const hMaxRaw = Number(r.headMaxCm);
      const hasValidHead = Number.isFinite(hMinRaw) && hMinRaw >= 46 && hMinRaw <= 68;
      const headMinCm = hasValidHead ? Math.round(hMinRaw) : orig.headMinCm;
      const headMaxCm = hasValidHead
        ? Number.isFinite(hMaxRaw) && hMaxRaw >= hMinRaw && hMaxRaw <= 68
          ? Math.round(hMaxRaw)
          : Math.round(hMinRaw)
        : orig.headMaxCm;

      let nextSize = orig.size;
      let nextShortSize = orig.shortSize;
      let nextMeasurements = orig.measurements;
      if (headMinCm !== undefined) {
        const rangeStr =
          headMaxCm && headMaxCm !== headMinCm ? `${headMinCm}-${headMaxCm} cm` : `${headMinCm} cm`;
        nextSize = `รอบหัว ${rangeStr}`;
        nextShortSize = rangeStr;
        nextMeasurements = `รอบหัว ${rangeStr}`;
      }

      // Preserve any special parenthetical feature note from original title like "(ใส่ได้สองด้าน)"
      const parenNote = orig.title.match(/\(([^)]+)\)/)?.[0] || "";
      const aiTitle =
        typeof r.shortTitleTh === "string" && r.shortTitleTh.trim().length >= 4
          ? r.shortTitleTh.trim().slice(0, 56)
          : orig.title;
      const isGenericOrigTitle = /^หมวกวินเทจ\s*ใบที่/i.test(orig.title);
      const nextTitle = isGenericOrigTitle
        ? parenNote && !aiTitle.includes(parenNote)
          ? `${aiTitle} ${parenNote}`
          : aiTitle
        : orig.title;

      toUpsert.push({
        ...orig,
        category: nextCat,
        color: nextColor,
        colorHex: nextColorHex,
        title: nextTitle,
        size: nextSize,
        shortSize: nextShortSize,
        measurements: nextMeasurements,
        ...(headMinCm !== undefined ? { headMinCm } : {}),
        ...(headMaxCm !== undefined ? { headMaxCm } : {}),
      });
      summary.push({ code: orig.code, category: nextCat, color: nextColor, size: nextSize });
    }

    if (toUpsert.length > 0) {
      await upsertCatalogProductsToDb(toUpsert);
      invalidateSupabaseCatalogMemoryCache();
      try {
        revalidateTag("ig-catalog");
        revalidatePath("/");
      } catch {
        // ignore
      }
    }

    return NextResponse.json({
      ok: true,
      updated: toUpsert.length,
      remaining: Math.max(0, targets.length - offset - batch.length),
      totalTargets: targets.length,
      totalHats: allHats.length,
      sample: summary,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Hat classification error" },
      { status: 500 }
    );
  }
}
