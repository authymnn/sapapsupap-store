import sharp, { type OverlayOptions } from "sharp";
import { getCachedCatalogFromDb, refreshCatalogImageUrlInDb } from "./web-orders";

export interface PackingPhotoOrderInput {
  orderNumber: number; // 1, 2, 3... matching printed shipping label
  customerName: string;
  orderRef?: string;
  itemCodes: string[];
  itemImages?: Record<string, string>; // optional CODE -> imageUrl map (e.g. from web order)
}

export interface PackingSheetImage {
  pageIndex: number;
  totalPages: number;
  buffer: Buffer;
  caption: string;
  matchedCount: number;
  missingCodes: string[];
}

interface ResolvedGarmentTile {
  orderNumber: number;
  code: string;
  customerName: string;
  itemIndexInOrder: number;
  totalItemsInOrder: number;
  imageUrl?: string;
  igPostId?: string;
  sizeLabel?: string;
}

function normalizeCodeKey(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, " ");
}

/**
 * Fetches latest N pages (up to 500 posts) from IG Graph API to locate photos for recently SOLD
 * or missing-photo items (like L240.xx / L239.xx).
 */
async function fetchRecentIgCodePhotoMap(
  neededCodes: Set<string>,
  maxPages = 5
): Promise<Map<string, { imageUrl: string; igPostId: string }>> {
  const out = new Map<string, { imageUrl: string; igPostId: string }>();
  if (neededCodes.size === 0) return out;
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const igUserId = process.env.IG_USER_ID?.trim() || "17841464540746251";
  if (!token) return out;

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  let nextUrl: string | null = `${baseHost}/${encodeURIComponent(
    igUserId
  )}/media?fields=id,caption,media_type,media_url,thumbnail_url,children{media_type,media_url,thumbnail_url}&limit=100&access_token=${encodeURIComponent(
    token
  )}`;

  for (let page = 0; page < maxPages && nextUrl && out.size < neededCodes.size; page++) {
    try {
      const res = await fetch(nextUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) break;
      const json = (await res.json()) as {
        data?: Array<{
          id: string;
          caption?: string;
          media_type?: string;
          media_url?: string;
          thumbnail_url?: string;
          children?: {
            data?: Array<{ media_type?: string; media_url?: string; thumbnail_url?: string }>;
          };
        }>;
        paging?: { next?: string };
      };
      for (const post of json.data ?? []) {
        const cap = post.caption || "";
        const firstChild = post.children?.data?.find(
          (c) => (c.media_type === "VIDEO" ? c.thumbnail_url : c.media_url || c.thumbnail_url)
        );
        const childImg = firstChild
          ? firstChild.media_type === "VIDEO"
            ? firstChild.thumbnail_url
            : firstChild.media_url || firstChild.thumbnail_url
          : undefined;
        const img =
          post.media_type === "VIDEO"
            ? post.thumbnail_url || childImg
            : post.media_url || post.thumbnail_url || childImg;
        if (!img) continue;

        for (const m of cap.matchAll(/\b(L\d{1,4}\.\d{1,3})\b/gi)) {
          const codeKey = normalizeCodeKey(m[1]);
          if (neededCodes.has(codeKey) && !out.has(codeKey)) {
            out.set(codeKey, { imageUrl: img, igPostId: post.id });
          }
        }
      }
      nextUrl = json.paging?.next || null;
    } catch {
      break;
    }
  }

  return out;
}

const IMAGE_FETCH_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  Accept: "image/avif,image/webp,image/jpeg,image/*,*/*;q=0.8",
};

async function tryFetchImageBytes(url: string): Promise<Buffer | null> {
  if (!url || !url.startsWith("https://")) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, {
        signal: AbortSignal.timeout(attempt === 0 ? 6500 : 8500),
        headers: IMAGE_FETCH_HEADERS,
      });
      if (r.ok) {
        const ct = (r.headers.get("content-type") || "").toLowerCase();
        if (ct.startsWith("video/") || ct.startsWith("text/html")) return null;
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 500) return buf;
        return null;
      }
      // Permanent 4xx (e.g. expired IG CDN signature 403) -> don't retry same URL, move straight to heal!
      if (r.status >= 400 && r.status < 500 && r.status !== 429) {
        return null;
      }
    } catch {
      // retry once on timeout / transient network blip
    }
    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  return null;
}

async function fetchImageBytesWithHeal(
  imageUrl?: string,
  igPostId?: string
): Promise<Buffer | null> {
  if (imageUrl) {
    const b = await tryFetchImageBytes(imageUrl);
    if (b) return b;
  }

  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const hatMatch = igPostId?.match(/^(\d+)_hat_(\d+)$/);
  const baseId = hatMatch ? hatMatch[1] : igPostId;
  const hatIdx = hatMatch ? Number(hatMatch[2]) : null;
  if (token && baseId && /^\d{6,30}$/.test(baseId)) {
    try {
      const host = token.startsWith("EAA")
        ? "https://graph.facebook.com/v22.0"
        : "https://graph.instagram.com/v22.0";
      const r = await fetch(
        `${host}/${encodeURIComponent(
          baseId
        )}?fields=media_type,media_url,thumbnail_url,children{media_type,media_url,thumbnail_url}&access_token=${encodeURIComponent(
          token
        )}`,
        { cache: "no-store", signal: AbortSignal.timeout(6500) }
      );
      if (r.ok) {
        const j = (await r.json()) as {
          media_type?: string;
          media_url?: string;
          thumbnail_url?: string;
          children?: {
            data?: Array<{ media_type?: string; media_url?: string; thumbnail_url?: string }>;
          };
        };

        const candidates: string[] = [];
        if (hatIdx !== null && j.children?.data && j.children.data.length > 0) {
          const childImgs = j.children.data
            .map((c) => (c.media_type === "VIDEO" ? c.thumbnail_url : c.media_url || c.thumbnail_url))
            .filter((u): u is string => Boolean(u));
          const picked = childImgs[hatIdx] || childImgs[hatIdx - 1] || childImgs[0];
          if (picked) candidates.push(picked);
        }
        if (j.media_type === "VIDEO") {
          if (j.thumbnail_url) candidates.push(j.thumbnail_url);
        } else {
          if (j.thumbnail_url) candidates.push(j.thumbnail_url);
          if (j.media_url) candidates.push(j.media_url);
        }
        for (const c of j.children?.data ?? []) {
          const u = c.media_type === "VIDEO" ? c.thumbnail_url : c.media_url || c.thumbnail_url;
          if (u && !candidates.includes(u)) candidates.push(u);
        }

        for (const fresh of candidates) {
          const healed = await tryFetchImageBytes(fresh);
          if (healed) {
            if (igPostId) void refreshCatalogImageUrlInDb(igPostId, fresh);
            return healed;
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

// Font-free geometric vector stroke glyphs (viewBox unit height = 14)
// Guarantees razor-sharp rendering on Vercel Amazon Linux / librsvg where zero system fonts exist!
const VECTOR_GLYPHS: Record<string, { w: number; d: string }> = {
  "0": { w: 10, d: "M 5 1 C 2 1 1.5 3.5 1.5 7 C 1.5 10.5 2 13 5 13 C 8 13 8.5 10.5 8.5 7 C 8.5 3.5 8 1 5 1 Z" },
  "1": { w: 8.5, d: "M 2 3.5 L 5 1 L 5 13 M 2 13 L 8 13" },
  "2": { w: 10, d: "M 1.5 3.8 C 1.8 1.5 3.2 1 5 1 C 7.2 1 8.5 2.2 8.5 4.2 C 8.5 6.4 6.5 8 1.5 13 L 8.8 13" },
  "3": { w: 10, d: "M 1.8 2.8 C 2.3 1.4 3.6 1 5.2 1 C 7.2 1 8.4 2.1 8.4 3.8 C 8.4 5.5 7.2 6.6 4.8 6.8 C 7.5 7 8.8 8.2 8.8 10.1 C 8.8 12 7.2 13 5 13 C 3.1 13 2 12.2 1.5 11" },
  "4": { w: 10.5, d: "M 7.2 13 L 7.2 1 L 1.4 9.2 L 9.2 9.2" },
  "5": { w: 10, d: "M 8.2 1 L 2.2 1 L 1.8 6.4 C 2.8 5.6 4 5.3 5.2 5.3 C 7.4 5.3 8.7 6.8 8.7 9.1 C 8.7 11.6 7.2 13 4.9 13 C 3 13 1.9 12.2 1.5 11.1" },
  "6": { w: 10, d: "M 7.8 2.4 C 7 1.3 6 1 4.9 1 C 2.4 1 1.5 3.5 1.5 7.2 C 1.5 11 2.7 13 5.2 13 C 7.4 13 8.6 11.4 8.6 9.3 C 8.6 7.1 7.3 5.8 5.2 5.8 C 3.3 5.8 2.1 6.7 1.6 8" },
  "7": { w: 10, d: "M 1.5 1 L 8.8 1 L 4 13" },
  "8": { w: 10, d: "M 5 6.6 C 2.8 6.6 2 5.4 2 3.7 C 2 2 3.1 1 5 1 C 6.9 1 8 2 8 3.7 C 8 5.4 7.2 6.6 5 6.6 Z M 5 6.6 C 2.5 6.6 1.5 8 1.5 9.9 C 1.5 11.9 2.9 13 5 13 C 7.1 13 8.5 11.9 8.5 9.9 C 8.5 8 7.5 6.6 5 6.6 Z" },
  "9": { w: 10, d: "M 2.2 11.6 C 3 12.7 4 13 5.1 13 C 7.6 13 8.5 10.5 8.5 6.8 C 8.5 3 7.3 1 4.8 1 C 2.6 1 1.4 2.6 1.4 4.7 C 1.4 6.9 2.7 8.2 4.8 8.2 C 6.7 8.2 7.9 7.3 8.4 6" },
  "#": { w: 10.5, d: "M 3.8 1.5 L 2.5 12.5 M 7.8 1.5 L 6.5 12.5 M 1 4.8 L 9.5 4.8 M 0.5 9.2 L 9 9.2" },
  ".": { w: 4.5, d: "M 2.2 12.2 L 2.2 12.3" },
  "/": { w: 8.5, d: "M 7 1 L 1.8 13" },
  "-": { w: 8, d: "M 1.5 7 L 6.5 7" },
  "(": { w: 6.5, d: "M 5.2 0.8 C 2.5 3.5 2 5.5 2 7 C 2 8.5 2.5 10.5 5.2 13.2" },
  ")": { w: 6.5, d: "M 1.3 0.8 C 4 3.5 4.5 5.5 4.5 7 C 4.5 8.5 4 10.5 1.3 13.2" },
  " ": { w: 5.2, d: "" },
  A: { w: 10, d: "M 1.2 13 L 5 1 L 8.8 13 M 2.5 9.2 L 7.5 9.2" },
  B: { w: 10, d: "M 2 1 L 2 13 M 2 1 L 6 1 C 8 1 8.5 2.3 8.5 3.9 C 8.5 5.5 7.5 6.8 5.8 6.8 L 2 6.8 M 5.8 6.8 C 7.9 6.8 8.8 8.1 8.8 9.9 C 8.8 11.8 7.8 13 5.8 13 L 2 13" },
  C: { w: 10, d: "M 8.5 3.2 C 7.6 1.6 6.4 1 5 1 C 2.5 1 1.5 3.4 1.5 7 C 1.5 10.6 2.5 13 5 13 C 6.4 13 7.6 12.4 8.5 10.8" },
  D: { w: 10, d: "M 2 1 L 2 13 L 5.2 13 C 7.8 13 8.8 10.6 8.8 7 C 8.8 3.4 7.8 1 5.2 1 Z" },
  E: { w: 9.2, d: "M 8 1 L 2 1 L 2 13 L 8 13 M 2 6.8 L 7 6.8" },
  F: { w: 9, d: "M 8 1 L 2 1 L 2 13 M 2 6.8 L 7 6.8" },
  G: { w: 10.5, d: "M 8.5 3.2 C 7.6 1.6 6.4 1 5 1 C 2.5 1 1.5 3.4 1.5 7 C 1.5 10.6 2.5 13 5.2 13 C 7.4 13 8.8 11.5 8.8 9 L 8.8 7.5 L 5.5 7.5" },
  H: { w: 10, d: "M 2 1 L 2 13 M 8.5 1 L 8.5 13 M 2 6.8 L 8.5 6.8" },
  I: { w: 6.5, d: "M 3.2 1 L 3.2 13 M 1.5 1 L 5 1 M 1.5 13 L 5 13" },
  J: { w: 9, d: "M 7 1 L 7 9.5 C 7 11.8 5.8 13 4 13 C 2.5 13 1.5 12 1.2 10.6" },
  K: { w: 10, d: "M 2 1 L 2 13 M 8.5 1 L 2.2 7.2 L 8.8 13" },
  L: { w: 9, d: "M 2 1 L 2 13 L 8.2 13" },
  M: { w: 11.5, d: "M 1.5 13 L 1.5 1 L 5.8 9 L 10 1 L 10 13" },
  N: { w: 10, d: "M 2 13 L 2 1 L 8.5 13 L 8.5 1" },
  O: { w: 10.5, d: "M 5.2 1 C 2.4 1 1.5 3.5 1.5 7 C 1.5 10.5 2.4 13 5.2 13 C 8 13 8.9 10.5 8.9 7 C 8.9 3.5 8 1 5.2 1 Z" },
  P: { w: 9.8, d: "M 2 13 L 2 1 L 5.8 1 C 7.9 1 8.8 2.4 8.8 4.2 C 8.8 6 7.9 7.4 5.8 7.4 L 2 7.4" },
  Q: { w: 10.5, d: "M 5.2 1 C 2.4 1 1.5 3.5 1.5 7 C 1.5 10.5 2.4 13 5.2 13 C 8 13 8.9 10.5 8.9 7 C 8.9 3.5 8 1 5.2 1 Z M 6.4 10.4 L 9.2 13.4" },
  R: { w: 10, d: "M 2 13 L 2 1 L 5.8 1 C 7.9 1 8.8 2.4 8.8 4.2 C 8.8 6 7.9 7.2 5.8 7.2 L 2 7.2 M 5.8 7.2 L 8.8 13" },
  S: { w: 10, d: "M 8.2 3 C 7.6 1.5 6.4 1 4.8 1 C 2.6 1 1.6 2.2 1.6 3.8 C 1.6 5.8 3.2 6.4 5.2 7 C 7.4 7.6 8.6 8.5 8.6 10.3 C 8.6 12.1 7.2 13 4.9 13 C 3.1 13 2 12.2 1.4 10.8" },
  T: { w: 9.8, d: "M 1.2 1 L 8.6 1 M 4.9 1 L 4.9 13" },
  U: { w: 10, d: "M 2 1 L 2 9 C 2 11.6 3.2 13 5.2 13 C 7.2 13 8.5 11.6 8.5 9 L 8.5 1" },
  V: { w: 10, d: "M 1.4 1 L 5 13 L 8.6 1" },
  W: { w: 12, d: "M 1.2 1 L 3.4 13 L 6 5.5 L 8.6 13 L 10.8 1" },
  X: { w: 10, d: "M 1.6 1 L 8.4 13 M 8.4 1 L 1.6 13" },
  Y: { w: 10, d: "M 1.5 1 L 5 7.2 L 8.5 1 M 5 7.2 L 5 13" },
  Z: { w: 9.8, d: "M 1.6 1 L 8.4 1 L 1.6 13 L 8.4 13" },
};

function measureVectorText(text: string, heightPx: number, letterSpacing = 1.6): number {
  const scale = heightPx / 14;
  const upper = text.toUpperCase();
  let units = 0;
  for (let i = 0; i < upper.length; i++) {
    const g = VECTOR_GLYPHS[upper[i]] || VECTOR_GLYPHS[" "];
    units += g.w + (i < upper.length - 1 ? letterSpacing : 0);
  }
  return units * scale;
}

function renderVectorTextSvg(opts: {
  text: string;
  x: number;
  y: number;
  height: number;
  color: string;
  strokeWidth?: number;
  align?: "left" | "center" | "right";
  letterSpacing?: number;
}): string {
  const scale = opts.height / 14;
  const letterSpacing = opts.letterSpacing ?? 1.6;
  const totalWidth = measureVectorText(opts.text, opts.height, letterSpacing);
  const startX =
    opts.align === "center"
      ? opts.x - totalWidth / 2
      : opts.align === "right"
        ? opts.x - totalWidth
        : opts.x;
  const strokeW = opts.strokeWidth ?? 2.05;
  const upper = opts.text.toUpperCase();
  let cursor = 0;
  const parts: string[] = [];

  for (let i = 0; i < upper.length; i++) {
    const g = VECTOR_GLYPHS[upper[i]] || VECTOR_GLYPHS[" "];
    if (g.d) {
      const gx = startX + cursor * scale;
      parts.push(
        `<g transform="translate(${gx.toFixed(2)},${opts.y.toFixed(2)}) scale(${scale.toFixed(
          4
        )})"><path d="${g.d}" fill="none" stroke="${opts.color}" stroke-width="${strokeW}" stroke-linecap="round" stroke-linejoin="round"/></g>`
      );
    }
    cursor += g.w + letterSpacing;
  }
  return parts.join("");
}

/**
 * Generates crisp numbered Garment Packing Sheet JPEGs showing each ordered item's real photo
 * stamped with BIG order number (#1, #2, ...) + bold Lot/Item Code (L240.26) so the shop owner
 * can match every physical shirt directly to the printed shipping label number!
 *
 * Uses strictly ASCII in SVG overlays so Vercel Linux servers render zero tofu boxes, while
 * putting the full Thai customer legend cleanly in the Telegram photo caption.
 */
export async function generatePackingPhotoSheets(
  orders: PackingPhotoOrderInput[],
  batchTitle: string
): Promise<{
  sheets: PackingSheetImage[];
  resolvedItems: Array<{ orderNumber: number; code: string; imageUrl?: string; found: boolean }>;
}> {
  const tiles: ResolvedGarmentTile[] = [];
  for (const ord of orders) {
    const validCodes = ord.itemCodes
      .map((c) => normalizeCodeKey(c))
      .filter((c) => Boolean(c) && !c.includes("ดูรหัส"));
    validCodes.forEach((code, idx) => {
      tiles.push({
        orderNumber: ord.orderNumber,
        code,
        customerName: ord.customerName,
        itemIndexInOrder: idx + 1,
        totalItemsInOrder: validCodes.length,
        imageUrl: ord.itemImages?.[code],
      });
    });
  }

  if (tiles.length === 0) {
    return { sheets: [], resolvedItems: [] };
  }

  // 1. Lookup in Supabase catalog_products first
  const supaCatalog = await getCachedCatalogFromDb().catch(() => null);
  const catalogByCode = new Map<string, { imageUrl: string; igPostId: string; size?: string }>();
  for (const p of supaCatalog?.products ?? []) {
    const key = normalizeCodeKey(p.code);
    if (!catalogByCode.has(key)) {
      catalogByCode.set(key, {
        imageUrl: p.imageUrl,
        igPostId: p.igPostId,
        size: p.shortSize || p.size,
      });
    }
  }

  const missingFromCatalog = new Set<string>();
  for (const t of tiles) {
    const hit = catalogByCode.get(t.code);
    if (hit) {
      // ALWAYS attach igPostId even if client already sent imageUrl so CDN expiry healing always works!
      t.igPostId = hit.igPostId;
      t.sizeLabel = hit.size;
      if (hit.imageUrl) {
        t.imageUrl = hit.imageUrl;
      }
    } else if (!t.imageUrl) {
      missingFromCatalog.add(t.code);
    }
  }

  // 2. Fallback lookup in live IG recent 500 posts (catches already-SOLD items not in catalog)
  if (missingFromCatalog.size > 0) {
    const liveMap = await fetchRecentIgCodePhotoMap(missingFromCatalog, 5);
    for (const t of tiles) {
      const hit = liveMap.get(t.code);
      if (hit) {
        if (!t.imageUrl) t.imageUrl = hit.imageUrl;
        if (!t.igPostId) t.igPostId = hit.igPostId;
      }
    }
  }

  // 3. Download images in polite batches of 5 (prevents IG CDN throttling/timeouts when 15-30 tiles!)
  const rawBuffers: Array<Buffer | null> = new Array(tiles.length).fill(null);
  const CONCURRENCY = 5;
  for (let i = 0; i < tiles.length; i += CONCURRENCY) {
    const slice = tiles.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      slice.map((t) => fetchImageBytesWithHeal(t.imageUrl, t.igPostId))
    );
    for (let j = 0; j < results.length; j++) {
      rawBuffers[i + j] = results[j];
    }
  }

  // 3b. Pass-2 rescue: if ANY tile still failed (stale URL or missing igPostId), search live IG directly!
  const stillMissingCodes = new Set<string>();
  tiles.forEach((t, idx) => {
    if (!rawBuffers[idx]) stillMissingCodes.add(t.code);
  });
  if (stillMissingCodes.size > 0) {
    const rescueMap = await fetchRecentIgCodePhotoMap(stillMissingCodes, 5);
    for (let idx = 0; idx < tiles.length; idx++) {
      if (rawBuffers[idx]) continue;
      const hit = rescueMap.get(tiles[idx].code);
      if (!hit) continue;
      tiles[idx].imageUrl = hit.imageUrl;
      tiles[idx].igPostId = hit.igPostId;
      rawBuffers[idx] = await tryFetchImageBytes(hit.imageUrl);
      if (rawBuffers[idx] && hit.igPostId) {
        void refreshCatalogImageUrlInDb(hit.igPostId, hit.imageUrl);
      }
    }
  }

  const resolvedItems = tiles.map((t, i) => ({
    orderNumber: t.orderNumber,
    code: t.code,
    imageUrl: t.imageUrl,
    found: Boolean(rawBuffers[i]),
  }));

  // 4. Render up to 6 garments per page (3 cols x 2 rows) at crisp 340x430 each!
  const PER_PAGE = 6;
  const totalPages = Math.ceil(tiles.length / PER_PAGE);
  const sheets: PackingSheetImage[] = [];

  for (let p = 0; p < totalPages; p++) {
    const start = p * PER_PAGE;
    const pageTiles = tiles.slice(start, start + PER_PAGE);
    const pageBufs = rawBuffers.slice(start, start + PER_PAGE);

    const cols = pageTiles.length === 1 ? 1 : pageTiles.length === 2 ? 2 : 3;
    const rows = Math.ceil(pageTiles.length / cols);
    const cellW = 340;
    const headerBarH = 54;
    const photoH = 380;
    const cellH = headerBarH + photoH;
    const gap = 14;
    const pad = 16;
    const canvasW = pad * 2 + cols * cellW + (cols - 1) * gap;
    const canvasH = pad * 2 + rows * cellH + (rows - 1) * gap;

    const composites: OverlayOptions[] = [];
    const missingCodes: string[] = [];
    let matchedCount = 0;

    for (let i = 0; i < pageTiles.length; i++) {
      const tile = pageTiles[i];
      const raw = pageBufs[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const left = pad + col * (cellW + gap);
      const top = pad + row * (cellH + gap);

      const multiTag =
        tile.totalItemsInOrder > 1 ? `(${tile.itemIndexInOrder}/${tile.totalItemsInOrder})` : "";
      const orderNumLabel = `#${tile.orderNumber}`;
      const badgeWidth = Math.max(64, Math.ceil(measureVectorText(orderNumLabel, 22, 1.5)) + 24);
      const codeX = 12 + badgeWidth + 14;
      const maxCodeWidth = cellW - codeX - (multiTag ? 76 : 14);
      const rawCodeWidth = measureVectorText(tile.code, 22, 1.5);
      const codeHeight = rawCodeWidth > maxCodeWidth ? Math.max(15, (22 * maxCodeWidth) / rawCodeWidth) : 22;
      const codeY = Math.round((headerBarH - codeHeight) / 2);

      // Crisp dark header strip rendered with font-free vector paths (zero tofu on Vercel Linux!)
      const headerSvg = Buffer.from(
        `<svg width="${cellW}" height="${headerBarH}" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="0" width="${cellW}" height="${headerBarH}" rx="12" ry="12" fill="#181715"/>
          <rect x="0" y="34" width="${cellW}" height="20" fill="#181715"/>
          <rect x="10" y="9" width="${badgeWidth}" height="36" rx="10" fill="#10B981"/>
          ${renderVectorTextSvg({
            text: orderNumLabel,
            x: 10 + badgeWidth / 2,
            y: 16,
            height: 22,
            color: "#FFFFFF",
            strokeWidth: 2.15,
            align: "center",
            letterSpacing: 1.4,
          })}
          ${renderVectorTextSvg({
            text: tile.code,
            x: codeX,
            y: codeY,
            height: codeHeight,
            color: "#FAF8F4",
            strokeWidth: 2.1,
            align: "left",
            letterSpacing: 1.5,
          })}
          ${
            multiTag
              ? renderVectorTextSvg({
                  text: multiTag,
                  x: cellW - 12,
                  y: 19,
                  height: 16,
                  color: "#FCD34D",
                  strokeWidth: 2.0,
                  align: "right",
                  letterSpacing: 1.2,
                })
              : ""
          }
        </svg>`
      );
      composites.push({ input: headerSvg, left, top });

      if (raw) {
        try {
          const resizedPhoto = await sharp(raw, { failOn: "none" })
            .rotate()
            .resize(cellW, photoH, { fit: "cover", position: "centre" })
            .jpeg({ quality: 84 })
            .toBuffer();
          composites.push({ input: resizedPhoto, left, top: top + headerBarH });
          matchedCount++;
          continue;
        } catch {
          // fall through to placeholder card
        }
      }

      missingCodes.push(`#${tile.orderNumber} ${tile.code}`);
      const placeholderSvg = Buffer.from(
        `<svg width="${cellW}" height="${photoH}" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="0" width="${cellW}" height="${photoH}" fill="#EAE4D9"/>
          ${renderVectorTextSvg({
            text: tile.code,
            x: cellW / 2,
            y: photoH / 2 - 26,
            height: 28,
            color: "#233754",
            strokeWidth: 2.2,
            align: "center",
          })}
          ${renderVectorTextSvg({
            text: "NO PHOTO",
            x: cellW / 2,
            y: photoH / 2 + 16,
            height: 16,
            color: "#78716C",
            strokeWidth: 1.9,
            align: "center",
          })}
        </svg>`
      );
      composites.push({ input: placeholderSvg, left, top: top + headerBarH });
    }

    const sheetBuf = await sharp({
      create: {
        width: canvasW,
        height: canvasH,
        channels: 3,
        background: { r: 245, g: 242, b: 235 },
      },
    })
      .composite(composites)
      .jpeg({ quality: 85 })
      .toBuffer();

    const legendLines = pageTiles.map((t) => {
      const m = t.totalItemsInOrder > 1 ? ` (${t.itemIndexInOrder}/${t.totalItemsInOrder})` : "";
      return `#${t.orderNumber} · ${t.code}${m} — ${t.customerName}`;
    });
    const pageLabel = totalPages > 1 ? ` (แผ่น ${p + 1}/${totalPages})` : "";
    const caption = [
      `👕 รูปสินค้าสำหรับแพ็ค${pageLabel} — ${batchTitle}`,
      ...legendLines,
    ]
      .join("\n")
      .slice(0, 1000);

    sheets.push({
      pageIndex: p + 1,
      totalPages,
      buffer: sheetBuf,
      caption,
      matchedCount,
      missingCodes,
    });
  }

  return { sheets, resolvedItems };
}
