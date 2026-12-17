import sharp, { type OverlayOptions } from "sharp";
import { getCachedCatalogFromDb } from "./web-orders";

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
 * Fetches latest 2 pages (200 posts) from IG Graph API to locate photos for recently SOLD items
 * (like L240.xx / L239.xx) that may no longer be in the unsold catalog snapshot.
 */
async function fetchRecentIgCodePhotoMap(
  neededCodes: Set<string>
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
  )}/media?fields=id,caption,media_type,media_url,thumbnail_url&limit=100&access_token=${encodeURIComponent(
    token
  )}`;

  for (let page = 0; page < 3 && nextUrl && out.size < neededCodes.size; page++) {
    try {
      const res = await fetch(nextUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) break;
      const json = (await res.json()) as {
        data?: Array<{
          id: string;
          caption?: string;
          media_type?: string;
          media_url?: string;
          thumbnail_url?: string;
        }>;
        paging?: { next?: string };
      };
      for (const post of json.data ?? []) {
        const cap = post.caption || "";
        const img =
          post.media_type === "VIDEO"
            ? post.thumbnail_url || post.media_url
            : post.media_url || post.thumbnail_url;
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

async function fetchImageBytesWithHeal(
  imageUrl?: string,
  igPostId?: string
): Promise<Buffer | null> {
  const tryFetch = async (url: string): Promise<Buffer | null> => {
    try {
      const r = await fetch(url, {
        signal: AbortSignal.timeout(5500),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        },
      });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      return buf.length > 500 ? buf : null;
    } catch {
      return null;
    }
  };

  if (imageUrl && imageUrl.startsWith("https://")) {
    const b = await tryFetch(imageUrl);
    if (b) return b;
  }

  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const baseId = igPostId?.replace(/_hat_\d+$/, "");
  if (token && baseId && /^\d{6,30}$/.test(baseId)) {
    try {
      const host = token.startsWith("EAA")
        ? "https://graph.facebook.com/v22.0"
        : "https://graph.instagram.com/v22.0";
      const r = await fetch(
        `${host}/${baseId}?fields=media_url,thumbnail_url&access_token=${encodeURIComponent(
          token
        )}`,
        { signal: AbortSignal.timeout(4500) }
      );
      if (r.ok) {
        const j = (await r.json()) as { media_url?: string; thumbnail_url?: string };
        const fresh = j.media_url || j.thumbnail_url;
        if (fresh) return tryFetch(fresh);
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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
    if (!t.imageUrl) {
      const hit = catalogByCode.get(t.code);
      if (hit) {
        t.imageUrl = hit.imageUrl;
        t.igPostId = hit.igPostId;
        t.sizeLabel = hit.size;
      } else {
        missingFromCatalog.add(t.code);
      }
    }
  }

  // 2. Fallback lookup in live IG recent 300 posts (catches already-SOLD items in recent LOTs!)
  if (missingFromCatalog.size > 0) {
    const liveMap = await fetchRecentIgCodePhotoMap(missingFromCatalog);
    for (const t of tiles) {
      if (!t.imageUrl) {
        const hit = liveMap.get(t.code);
        if (hit) {
          t.imageUrl = hit.imageUrl;
          t.igPostId = hit.igPostId;
        }
      }
    }
  }

  // 3. Download all images in parallel (capped safely)
  const rawBuffers = await Promise.all(
    tiles.map((t) => fetchImageBytesWithHeal(t.imageUrl, t.igPostId))
  );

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
        tile.totalItemsInOrder > 1 ? ` (${tile.itemIndexInOrder}/${tile.totalItemsInOrder})` : "";
      const codeAscii = escapeXml(`${tile.code}${multiTag}`);
      const orderNumAscii = escapeXml(`#${tile.orderNumber}`);

      // Crisp dark header strip on top of each garment showing BIG #OrderNumber + Lot Code!
      const headerSvg = Buffer.from(
        `<svg width="${cellW}" height="${headerBarH}" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="0" width="${cellW}" height="${headerBarH}" rx="12" ry="12" fill="#181715"/>
          <rect x="0" y="34" width="${cellW}" height="20" fill="#181715"/>
          <rect x="10" y="9" width="66" height="36" rx="10" fill="#10B981"/>
          <text x="43" y="34" text-anchor="middle" font-family="DejaVu Sans, Liberation Sans, Arial, sans-serif" font-size="22" font-weight="bold" fill="#FFFFFF">${orderNumAscii}</text>
          <text x="90" y="35" font-family="DejaVu Sans, Liberation Sans, Arial, sans-serif" font-size="23" font-weight="bold" fill="#FAF8F4">${codeAscii}</text>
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
          <text x="${cellW / 2}" y="${photoH / 2 - 10}" text-anchor="middle" font-family="DejaVu Sans, Liberation Sans, Arial, sans-serif" font-size="26" font-weight="bold" fill="#233754">${codeAscii}</text>
          <text x="${cellW / 2}" y="${photoH / 2 + 24}" text-anchor="middle" font-family="DejaVu Sans, Liberation Sans, Arial, sans-serif" font-size="15" fill="#78716C">No photo found (check IG)</text>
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
