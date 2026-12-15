import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";
import { classifyIgPostWithAI, detectStatusFromIg } from "./ai-classifier";
import { detectDominantGarmentColor, getCachedGarmentColor } from "./color-vision";
import { DEFAULT_CONFIG, simpleHash } from "./seed-data";
import { expireStalePendingOrders } from "./order-expiry";
import { readStore, writeStore } from "./store";
import type { IgComment, ProductRecord, RawIgPost, StoreDatabase, SyncLogEntry } from "./types";
import {
  getCachedCatalogFromDb,
  getCachedProductOverrides,
  getCachedWebStockLocks,
  listCatalogProductsFromDb,
  updateCatalogSyncMeta,
  upsertCatalogProductsToDb,
  type ProductOverrideRecord,
  type WebStockLock,
} from "./web-orders";

interface GraphIgCommentNode {
  id: string;
  text?: string;
  username?: string;
  timestamp?: string;
}

interface GraphIgMediaNode {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  comments?: { data?: GraphIgCommentNode[] };
}

interface BeholdChildNode {
  id?: string;
  mediaType?: string;
  mediaUrl?: string;
  sizes?: { large?: { mediaUrl?: string }; medium?: { mediaUrl?: string } };
}

interface BeholdPostNode {
  id?: string;
  caption?: string;
  permalink?: string;
  mediaUrl?: string;
  thumbnailUrl?: string;
  timestamp?: string;
  sizes?: { large?: { mediaUrl?: string }; medium?: { mediaUrl?: string } };
  children?: BeholdChildNode[];
}

interface ApifyPostNode {
  id?: string;
  shortCode?: string;
  url?: string;
  caption?: string;
  timestamp?: string;
  displayUrl?: string;
  images?: string[];
  childPosts?: { displayUrl?: string; url?: string }[];
}

const MAX_LIVE_IG_PAGES = 17; // 1,700 posts (~30 LOTs + multi-hat sale drops!)
const MAX_CATALOG_ITEMS = 800; // Hard safety cap — prioritizes STILL AVAILABLE items + all hat drops
const MAX_LIVE_COLOR_DECODES_PER_SYNC = 12; // Prevents cold-start timeout on brand-new LOTs
const LIVE_SCAN_TIME_BUDGET_MS = 18000; // Gracefully stop paging before serverless timeout!

let lastGoodLiveDb: StoreDatabase | null = null;

// ============================================================================
// Connector 1: Behold.so JSON Feed
// ============================================================================
export async function fetchBeholdFeed(feedUrl: string): Promise<RawIgPost[]> {
  const res = await fetch(feedUrl, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`Behold Feed error (${res.status}): ตรวจสอบลิงก์ feeds.behold.so อีกครั้ง`);
  }
  const json = await res.json();
  const rows: BeholdPostNode[] = Array.isArray(json)
    ? json
    : Array.isArray(json?.posts)
    ? json.posts
    : [];

  return rows
    .filter((item) => item.mediaUrl || item.thumbnailUrl || item.sizes?.large?.mediaUrl)
    .map((item, idx): RawIgPost => {
      const childUrls = (item.children ?? [])
        .map((c) => c.sizes?.large?.mediaUrl || c.mediaUrl)
        .filter((u): u is string => Boolean(u));
      const primary =
        childUrls[0] ||
        item.sizes?.large?.mediaUrl ||
        item.mediaUrl ||
        item.thumbnailUrl ||
        "/logo.jpg";
      const mediaUrls = childUrls.length > 0 ? childUrls : [primary];
      const shortcodeMatch = item.permalink?.match(/\/p\/([^/]+)/);
      const id = item.id || shortcodeMatch?.[1] || `behold_${idx}_${Date.now()}`;

      return {
        id,
        shortcode: shortcodeMatch?.[1] || id,
        permalink:
          item.permalink ||
          `https://www.instagram.com/${process.env.IG_USERNAME || "sapapsupap.store"}/`,
        mediaUrl: primary,
        mediaUrls,
        caption: item.caption || "",
        timestamp: item.timestamp || new Date().toISOString(),
        comments: [],
        isSimulated: false,
      };
    });
}

// ============================================================================
// Connector 2: Apify Instagram Post Scraper
// ============================================================================
export async function fetchApifyFeed(params: {
  token: string;
  username: string;
  resultsLimit?: number;
}): Promise<RawIgPost[]> {
  const limit = Math.min(200, Math.max(10, params.resultsLimit ?? 60));
  const endpoint = `https://api.apify.com/v2/acts/apify~instagram-post-scraper/run-sync-get-dataset-items?token=${encodeURIComponent(
    params.token
  )}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: [params.username.replace(/^@/, "")],
      resultsLimit: limit,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(90000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Apify API error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const rows = (await res.json()) as ApifyPostNode[];
  if (!Array.isArray(rows)) return [];

  return rows
    .filter((item) => item.displayUrl || (item.images && item.images.length > 0))
    .map((item, idx): RawIgPost => {
      const childImages = (item.childPosts ?? [])
        .map((c) => c.displayUrl)
        .filter((u): u is string => Boolean(u));
      const arrayImages = Array.isArray(item.images) ? item.images.filter(Boolean) : [];
      const merged = Array.from(
        new Set([
          ...childImages,
          ...arrayImages,
          ...(item.displayUrl ? [item.displayUrl] : []),
        ])
      );
      const primary = merged[0] || "/logo.jpg";
      const shortcode = item.shortCode || item.id || `apify_${idx}`;
      return {
        id: item.id || shortcode,
        shortcode,
        permalink:
          item.url ||
          `https://www.instagram.com/${params.username.replace(/^@/, "")}/p/${shortcode}/`,
        mediaUrl: primary,
        mediaUrls: merged.length > 0 ? merged : [primary],
        caption: item.caption || "",
        timestamp: item.timestamp || new Date().toISOString(),
        comments: [],
        isSimulated: false,
      };
    });
}

// ============================================================================
// Connector 3: Meta Official Instagram API — Multi-LOT Paginated Sync!
// Page 1 (latest 100): keeps ALL (available + sold)
// Pages 2..12 (posts 101..1,200): keeps ONLY STILL-AVAILABLE items!
// ============================================================================
async function resolveUnifiedIgUserId(token: string): Promise<string> {
  const configured = process.env.IG_USER_ID?.trim();
  if (configured && configured !== "me") return configured;

  const url = `https://graph.facebook.com/v22.0/me/assigned_instagram_accounts?fields=id,username&access_token=${encodeURIComponent(
    token
  )}`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new Error(`Failed to resolve assigned Instagram account (${res.status})`);
  }
  const json = (await res.json()) as { data?: { id: string; username?: string }[] };
  const firstId = json.data?.[0]?.id;
  if (!firstId) {
    throw new Error("No assigned Instagram professional account found on this token");
  }
  return firstId;
}

function isQuickSoldCaption(caption: string): boolean {
  return /ราคา\s*❌?\s*sold|❌\s*(sold|ขายแล้ว|ปิด)|sold\s*out|\bsold\b|ขายแล้ว|ปิดการขาย/i.test(
    caption
  );
}

function isQuickProductCaption(caption: string): boolean {
  const head = caption.split(/\r?\n/).slice(0, 4).join(" ");
  if (
    /จัดส่งให้แล้ว|เช็คเลขแทรค|new\s*arrivals\s*lot|ลงครบแล้ว|แวะมาดูกันได้เลย|ประกาศ|วันหยุดร้าน/i.test(
      head
    )
  ) {
    return false;
  }
  return /\bL\d{2,4}\.\d+/i.test(head) || /▪️\s*ราคา/.test(caption);
}

interface ParsedHatCarouselItem {
  itemNo: number;
  sold: boolean;
  price: number | null;
  featureNote?: string;
  defectNote?: string;
}

function isMultiHatCarouselCaption(caption: string): boolean {
  return /หมวก/.test(caption) && /รายละเอียดราคาแต่ละใบ|เอฟตามเลข/.test(caption);
}

function parseMultiHatCarouselItems(caption: string): ParsedHatCarouselItem[] {
  const items: ParsedHatCarouselItem[] = [];
  for (const rawLine of caption.split(/\r?\n/)) {
    const m = rawLine.trim().match(/^(\d{1,3})\s*[\.\):\-]\s*(.+)$/);
    if (!m) continue;
    const itemNo = Number(m[1]);
    const body = m[2].trim();
    if (/❌|\bsold\b|ขายแล้ว|ปิด/i.test(body)) {
      items.push({ itemNo, sold: true, price: null });
      continue;
    }
    const priceMatch = body.match(/(\d{2,4})\s*(?:฿|บาท)?/);
    const price = priceMatch ? Number(priceMatch[1]) : null;
    if (!price || price < 30 || price > 20000) continue;

    const parenMatch = body.match(/\(([^)]+)\)/);
    const note = parenMatch?.[1]?.trim();
    const isDefect = Boolean(
      note && /เปื้อน|ตำหนิ|ขาด|รู|สีตก|ซีด|ขุย|ด่าง|เหลือง|รอย/i.test(note)
    );
    items.push({
      itemNo,
      sold: false,
      price,
      featureNote: note && !isDefect ? note : undefined,
      defectNote: note && isDefect ? note : undefined,
    });
  }
  return items;
}

function trimBoilerplateCaption(caption: string): string {
  // Trim repeated store footer boilerplate so 550+ items stay compact (< 400KB) for fast global caching
  const cutoff = caption.indexOf("❗️โปรดอ่านก่อนสั่งซื้อ");
  if (cutoff > 40) {
    return caption.slice(0, cutoff).trim();
  }
  return caption.slice(0, 460).trim();
}

export async function fetchLiveInstagramFeed(maxPages = MAX_LIVE_IG_PAGES): Promise<{
  posts: RawIgPost[];
  totalScanned: number;
  skippedOldSold: number;
  igTotalMediaCount?: number;
} | null> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return null;

  const isUnifiedFacebookToken = token.startsWith("EAA");
  const baseHost = isUnifiedFacebookToken
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  const userId = isUnifiedFacebookToken
    ? await resolveUnifiedIgUserId(token)
    : process.env.IG_USER_ID?.trim() || "me";

  // Fetch exact real total post count (media_count) of @sapapsupap.store so sold counter reflects real IG history!
  let igTotalMediaCount: number | undefined;
  try {
    const profileRes = await fetch(
      `${baseHost}/${encodeURIComponent(userId)}?fields=media_count&access_token=${encodeURIComponent(
        token
      )}`,
      { cache: "no-store", signal: AbortSignal.timeout(6000) }
    );
    if (profileRes.ok) {
      const profileJson = (await profileRes.json()) as { media_count?: number };
      if (typeof profileJson.media_count === "number" && profileJson.media_count > 0) {
        igTotalMediaCount = profileJson.media_count;
      }
    }
  } catch {
    // non-fatal
  }

  // Fetch recent owner comments on Pages 1-3 so "⚠️1คิวDM⚠️" / "รับfครับ" immediately marks items as reserved!
  const ownerHandle = (process.env.IG_USERNAME || "sapapsupap.store")
    .replace(/^@/, "")
    .toLowerCase();
  const fieldsWithComments =
    "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments.limit(10){id,text,username,timestamp}";
  const lightFields = "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp";
  let nextUrl: string | null = `${baseHost}/${encodeURIComponent(
    userId
  )}/media?fields=${encodeURIComponent(fieldsWithComments)}&limit=100&access_token=${encodeURIComponent(
    token
  )}`;

  const kept: RawIgPost[] = [];
  const pendingMultiHatPosts: {
    item: GraphIgMediaNode;
    primaryImage: string;
    items: ParsedHatCarouselItem[];
  }[] = [];
  let totalScanned = 0;
  let skippedOldSold = 0;
  const scanStart = Date.now();

  for (let page = 1; page <= maxPages && nextUrl; page++) {
    if (kept.length >= MAX_CATALOG_ITEMS) break;
    if (page > 1 && Date.now() - scanStart > LIVE_SCAN_TIME_BUDGET_MS) break;

    let res: Response;
    try {
      res = await fetch(nextUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(page === 1 ? 10000 : 7500),
      });
    } catch (err) {
      if (page === 1) throw err;
      break; // Gracefully keep all pages already fetched instead of failing!
    }
    if (!res.ok) {
      if (page === 1) {
        const errText = await res.text();
        throw new Error(`Instagram Graph API error (${res.status}): ${errText.slice(0, 220)}`);
      }
      break;
    }

    const json = (await res.json()) as {
      data?: GraphIgMediaNode[];
      paging?: { next?: string };
    };
    const rows = json.data ?? [];
    totalScanned += rows.length;

    for (const item of rows) {
      if (kept.length >= MAX_CATALOG_ITEMS) break;

      const primaryImage =
        item.media_type === "VIDEO"
          ? item.thumbnail_url || item.media_url
          : item.media_url || item.thumbnail_url;
      if (!primaryImage) continue;

      const rawCap = item.caption || "";

      // Special handler: Multi-hat sale carousel posts ("~ sale🔥 หมวกหลากหลายแนว ~")
      // Each post has 1 cover collage slide + N individual hat slides (1 per numbered line)
      if (isMultiHatCarouselCaption(rawCap)) {
        const parsedHats = parseMultiHatCarouselItems(rawCap);
        const soldCount = parsedHats.filter((h) => h.sold).length;
        const availCount = parsedHats.filter((h) => !h.sold).length;
        skippedOldSold += soldCount;
        if (availCount > 0) {
          pendingMultiHatPosts.push({ item, primaryImage, items: parsedHats });
        }
        continue;
      }

      // Page 1 (latest 100 posts): keep ALL (available + sold + notices so Admin shows filtered notices)
      // Pages 2..17 (older LOTs): keep ONLY STILL-AVAILABLE product posts!
      if (page > 1) {
        if (!isQuickProductCaption(rawCap)) continue;
        if (isQuickSoldCaption(rawCap)) {
          skippedOldSold++;
          continue;
        }
      }

      const ownerComments: IgComment[] = (item.comments?.data ?? [])
        .filter((c) => c.username?.replace(/^@/, "").toLowerCase() === ownerHandle && c.text)
        .map((c) => ({
          id: c.id,
          username: c.username || ownerHandle,
          text: c.text || "",
          timestamp: c.timestamp || item.timestamp || new Date().toISOString(),
        }));

      const shortcodeMatch = item.permalink?.match(/\/(?:p|reel)\/([^/]+)/);
      kept.push({
        id: item.id,
        shortcode: shortcodeMatch?.[1] || item.id,
        permalink:
          item.permalink ||
          `https://www.instagram.com/${process.env.IG_USERNAME || "sapapsupap.store"}/`,
        mediaUrl: primaryImage,
        mediaUrls: [primaryImage],
        caption: trimBoilerplateCaption(rawCap),
        timestamp: item.timestamp || new Date().toISOString(),
        comments: ownerComments,
        isSimulated: false,
      });
    }

    let rawNext = json.paging?.next || null;
    // Strip heavy comments field after page 3 so older pages stay ultra-fast!
    if (rawNext && page >= 3 && rawNext.includes("comments")) {
      try {
        const u = new URL(rawNext);
        u.searchParams.set("fields", lightFields);
        rawNext = u.toString();
      } catch {
        // keep as-is
      }
    }
    nextUrl = rawNext;
  }

  // Expand available individual hats from multi-hat carousel posts (fetches children in fast parallel batches!)
  if (pendingMultiHatPosts.length > 0 && Date.now() - scanStart < LIVE_SCAN_TIME_BUDGET_MS + 8000) {
    const expandedGroups = await runInBatches(pendingMultiHatPosts, 10, async (entry) => {
      let childUrls: string[] = [];
      try {
        const childRes = await fetch(
          `${baseHost}/${encodeURIComponent(
            entry.item.id
          )}?fields=children%7Bid,media_url,thumbnail_url%7D&access_token=${encodeURIComponent(
            token
          )}`,
          { cache: "no-store", signal: AbortSignal.timeout(6000) }
        );
        if (childRes.ok) {
          const childJson = (await childRes.json()) as {
            children?: { data?: { id: string; media_url?: string; thumbnail_url?: string }[] };
          };
          childUrls = (childJson.children?.data ?? [])
            .map((c) => c.media_url || c.thumbnail_url)
            .filter((u): u is string => Boolean(u));
        }
      } catch {
        // Fallback to primaryImage if children call fails
      }

      const hasCoverSlide = childUrls.length === entry.items.length + 1;
      const coverUrl = hasCoverSlide ? childUrls[0] : undefined;
      const baseTime = new Date(entry.item.timestamp || Date.now()).getTime();
      const shortcodeMatch = entry.item.permalink?.match(/\/(?:p|reel)\/([^/]+)/);
      const baseShortcode = shortcodeMatch?.[1] || entry.item.id;
      const permalink =
        entry.item.permalink ||
        `https://www.instagram.com/${process.env.IG_USERNAME || "sapapsupap.store"}/`;

      const expanded: RawIgPost[] = [];
      entry.items.forEach((hat, idx) => {
        if (hat.sold) return;
        const slideUrl =
          (hasCoverSlide ? childUrls[idx + 1] : childUrls[idx]) || entry.primaryImage;
        const mediaUrls =
          coverUrl && coverUrl !== slideUrl ? [slideUrl, coverUrl] : [slideUrl];
        const titleSuffix = hat.featureNote ? ` (${hat.featureNote})` : "";
        const syntheticCaption = [
          `HAT #${hat.itemNo} หมวกวินเทจ ใบที่ ${hat.itemNo}${titleSuffix}`,
          `▪️Size: ดูรอบหัวบนรูป (cm)`,
          `( รอบหัว cm* )`,
          `▪️ตำหนิ: ${hat.defectNote || ""}`,
          `▪️ราคา: ${hat.price}฿`,
          `🌐 ค่าส่งเหมา 40฿ · เอฟตามเลข ${hat.itemNo} ใต้โพสต์หรือทักแชทได้เลย`,
        ].join("\n");

        expanded.push({
          id: `${entry.item.id}_hat_${hat.itemNo}`,
          shortcode: `${baseShortcode}_hat_${hat.itemNo}`,
          permalink,
          mediaUrl: slideUrl,
          mediaUrls,
          caption: syntheticCaption,
          timestamp: new Date(baseTime - idx * 1000).toISOString(),
          comments: [] as IgComment[],
          isSimulated: false,
        });
      });

      return expanded;
    });

    for (const group of expandedGroups) {
      for (const post of group) {
        kept.push(post);
      }
    }
  }

  // Keep newest posts + ALL multi-hat drops within safety cap
  kept.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const finalPosts = kept.slice(0, MAX_CATALOG_ITEMS);

  return { posts: finalPosts, totalScanned, skippedOldSold, igTotalMediaCount };
}

function nextProductCode(products: ProductRecord[]): string {
  const numbers = products
    .map((p) => {
      const m = p.code.match(/^SP-(\d+)$/);
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => n > 0);
  const max = numbers.length > 0 ? Math.max(...numbers) : 0;
  return `SP-${String(max + 1).padStart(3, "0")}`;
}

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkResults = await Promise.all(chunk.map(worker));
    results.push(...chunkResults);
  }
  return results;
}

export async function runInstagramSync(options?: {
  pullNextPendingDrop?: boolean;
  beholdFeedUrl?: string;
  apifyToken?: string;
  apifyResultsLimit?: number;
  replaceCatalog?: boolean;
  skipWriteStore?: boolean;
}): Promise<{ log: SyncLogEntry; db: StoreDatabase }> {
  const db: StoreDatabase = options?.skipWriteStore
    ? {
        config: { ...DEFAULT_CONFIG },
        products: [],
        simulatedIgFeed: [],
        pendingIgDrops: [],
        syncLogs: [],
      }
    : readStore();

  const nowIso = new Date().toISOString();
  const details: string[] = [];

  if (options?.pullNextPendingDrop && db.pendingIgDrops.length > 0) {
    const nextDrop = db.pendingIgDrops.shift()!;
    nextDrop.timestamp = nowIso;
    db.simulatedIgFeed.unshift(nextDrop);
    details.push(
      `พบโพสต์ใหม่เพิ่งลงบน IG: "${nextDrop.caption.split("\n")[0].slice(0, 48)}"`
    );
  }

  let feed: RawIgPost[] = db.simulatedIgFeed;
  let mode: SyncLogEntry["mode"] = "demo-simulator";
  let scannedTotal = feed.length;
  let skippedOldSold = 0;

  const beholdUrl =
    options?.beholdFeedUrl?.trim() ||
    db.config.beholdFeedUrl?.trim() ||
    process.env.BEHOLD_FEED_URL?.trim();
  const apifyToken = options?.apifyToken?.trim() || process.env.APIFY_API_TOKEN?.trim();

  let hasPersistentCatalog = false;
  if (options?.apifyToken?.trim()) {
    feed = await fetchApifyFeed({
      token: options.apifyToken.trim(),
      username: db.config.igUsername,
      resultsLimit: options.apifyResultsLimit ?? db.config.apifyResultsLimit ?? 60,
    });
    scannedTotal = feed.length;
    mode = "apify";
    details.push(`ดึงข้อมูลจาก Apify (@${db.config.igUsername}) ได้ ${feed.length} โพสต์`);
  } else if (options?.beholdFeedUrl?.trim()) {
    feed = await fetchBeholdFeed(options.beholdFeedUrl.trim());
    scannedTotal = feed.length;
    db.config.beholdFeedUrl = options.beholdFeedUrl.trim();
    mode = "behold";
    details.push(`ดึงข้อมูลจาก Behold.so JSON Feed ได้ ${feed.length} โพสต์`);
  } else if (process.env.IG_ACCESS_TOKEN?.trim()) {
    // If Supabase already holds the full historical catalog, only delta-sync newest 3 pages (~300 posts) for blazing speed!
    const existingDbCatalog = await listCatalogProductsFromDb({ limit: 3500 }).catch(() => null);
    hasPersistentCatalog = Boolean(existingDbCatalog && existingDbCatalog.products.length > 0);
    if (hasPersistentCatalog && existingDbCatalog) {
      db.products = existingDbCatalog.products;
      if (existingDbCatalog.meta.igTotalMediaCount > 0) {
        db.config.igTotalMediaCount = existingDbCatalog.meta.igTotalMediaCount;
      }
      if (existingDbCatalog.meta.igHistoricalSoldCount > 0) {
        db.config.igScannedSoldCount = existingDbCatalog.meta.igHistoricalSoldCount;
      }
    }
    const live = await fetchLiveInstagramFeed(hasPersistentCatalog ? 3 : MAX_LIVE_IG_PAGES);
    if (live) {
      feed = live.posts;
      scannedTotal = live.totalScanned;
      skippedOldSold = live.skippedOldSold;
      if (live.igTotalMediaCount) {
        db.config.igTotalMediaCount = live.igTotalMediaCount;
      }
      if (!hasPersistentCatalog) {
        db.config.igScannedSoldCount = live.skippedOldSold;
      }
      mode = "live-ig";
      details.push(
        hasPersistentCatalog
          ? `ซิงก์โพสต์ล่าสุด ${scannedTotal} โพสต์อัปเดตลงฐานข้อมูลสินค้า Supabase (เก็บล็อตเก่าที่ยังว่างครบทั้งหมด)`
          : `กวาดโพสต์ย้อนหลัง ${scannedTotal} โพสต์ (คัดเฉพาะตัวว่างจาก LOT เก่า · ข้ามตัวเก่าที่ขายแล้ว ${skippedOldSold} โพสต์)`
      );
    }
  } else if (beholdUrl) {
    feed = await fetchBeholdFeed(beholdUrl);
    scannedTotal = feed.length;
    mode = "behold";
  } else if (apifyToken) {
    feed = await fetchApifyFeed({
      token: apifyToken,
      username: db.config.igUsername,
      resultsLimit: options?.apifyResultsLimit ?? db.config.apifyResultsLimit ?? 60,
    });
    scannedTotal = feed.length;
    mode = "apify";
  }

  const isOnlyStaticSeed =
    db.products.length > 0 &&
    db.products.every(
      (p) => p.imageUrl.startsWith("/products/real/") || p.imageUrl === "/logo.jpg"
    );
  if (!hasPersistentCatalog && (options?.replaceCatalog || isOnlyStaticSeed) && mode !== "demo-simulator") {
    db.products = [];
  }

  let newProductsCount = 0;
  let filteredOutNonProductCount = 0;
  let statusUpdatedCount = 0;
  let usedEngine: "gemini" | "local-ai" = "local-ai";

  const newPosts: RawIgPost[] = [];
  const existingPairs: { post: RawIgPost; existing: ProductRecord; payloadHash: string }[] = [];

  for (const post of feed) {
    const payloadHash = simpleHash(post.caption + JSON.stringify(post.comments));
    const existing = db.products.find(
      (p) => p.igPostId === post.id || p.igPermalink === post.permalink
    );
    if (!existing) {
      newPosts.push(post);
    } else {
      existingPairs.push({ post, existing, payloadHash });
    }
  }

  for (const { post, existing, payloadHash } of existingPairs) {
    if (mode !== "demo-simulator" && post.mediaUrl) {
      existing.imageUrl = post.mediaUrl;
      if (post.mediaUrls && post.mediaUrls.length > 0) {
        existing.images = post.mediaUrls;
      }
    }

    existing.lastSyncedAt = nowIso;
    if (existing.lastCaptionHash !== payloadHash) {
      existing.rawCaption = post.caption;
      existing.igComments = post.comments;
      existing.lastCaptionHash = payloadHash;

      if (existing.isProduct) {
        if (existing.lockStatusFromIgSync) {
          details.push(`🔒 ข้ามการอัปเดตสถานะ [${existing.code}] เพราะแอดมินเปิดล็อกไว้`);
        } else {
          const detected = detectStatusFromIg(
            post.caption,
            post.comments,
            db.config.igUsername,
            db.config
          );
          if (
            detected.status !== existing.status ||
            detected.statusEvidence !== existing.statusEvidence
          ) {
            const prevStatus = existing.status;
            existing.status = detected.status;
            existing.statusSource = detected.statusSource;
            existing.statusEvidence = detected.statusEvidence;
            statusUpdatedCount++;
            details.push(
              `↻ อัปเดตสถานะ [${existing.code}] ${existing.title}: ${prevStatus} → ${detected.status}`
            );
          }
        }
      }
    }
  }

  // Cap live JPEG decodes per sync so brand-new uncached posts never trigger a serverless timeout
  let liveDecodesUsed = 0;
  const newRecords = await runInBatches(newPosts, 12, async (post): Promise<ProductRecord> => {
    const payloadHash = simpleHash(post.caption + JSON.stringify(post.comments));
    let visualColorHint = post.visualColorHint || getCachedGarmentColor(post.id) || undefined;

    if (
      !visualColorHint &&
      post.mediaUrl &&
      liveDecodesUsed < MAX_LIVE_COLOR_DECODES_PER_SYNC
    ) {
      liveDecodesUsed++;
      const detected = await detectDominantGarmentColor(post.mediaUrl, post.id);
      if (detected) visualColorHint = detected;
    }

    // Reserve GEMINI_API_KEY quota exclusively for real-time slip vision verification!
    const ai = await classifyIgPostWithAI({
      caption: post.caption,
      imageUrl: post.mediaUrl,
      comments: post.comments,
      igUsername: db.config.igUsername,
      config: db.config,
      visualColorHint,
      skipGemini: process.env.ENABLE_GEMINI_CATALOG_CLASSIFIER !== "true",
    });
    if (ai.provider === "gemini") usedEngine = "gemini";

    const code = ai.isProduct
      ? ai.codeHint || nextProductCode(db.products)
      : "NON-PROD";

    const isCompactCacheMode = Boolean(options?.skipWriteStore);
    const hasMultiSlides = Boolean(post.mediaUrls && post.mediaUrls.length > 1);

    return {
      id: `prod_${post.id}`,
      code,
      igPostId: post.id,
      igPermalink: post.permalink,
      igUsername: db.config.igUsername,
      imageUrl: post.mediaUrl,
      ...(hasMultiSlides
        ? { images: post.mediaUrls }
        : isCompactCacheMode
        ? {}
        : { images: [post.mediaUrl] }),
      rawCaption: isCompactCacheMode ? post.caption.slice(0, 180) : post.caption,
      igComments: isCompactCacheMode ? [] : post.comments,
      postedAt: post.timestamp,
      lastSyncedAt: isCompactCacheMode ? "" : nowIso,
      lastCaptionHash: isCompactCacheMode ? "" : payloadHash,

      isProduct: ai.isProduct,
      aiConfidence: ai.confidence,
      aiReason: isCompactCacheMode ? "" : ai.reason,
      aiProvider: ai.provider,

      title: ai.title,
      group: ai.group,
      category: ai.category,
      color: ai.color,
      colorHex: ai.colorHex,
      size: ai.size,
      shortSize: ai.shortSize,
      measurements: ai.measurements,
      fitOrCapacity: ai.fitOrCapacity,
      defectNote: ai.defectNote,
      lotCode: ai.lotCode,
      standardSizes: ai.standardSizes,
      waistMin: ai.waistMin,
      waistMax: ai.waistMax,
      chest: ai.chest,
      garmentLength: ai.garmentLength,
      bagWidth: ai.bagWidth,
      bagHeight: ai.bagHeight,
      bagStrap: ai.bagStrap,
      sleeveLength: ai.sleeveLength,
      pantsLength: ai.pantsLength,
      bagCarryType: ai.bagCarryType,
      styles: ai.styles,
      price: ai.price,

      status: ai.status,
      statusSource: ai.statusSource,
      statusEvidence: ai.statusEvidence,
      lockStatusFromIgSync: false,
      hiddenByAdmin: false,
      featured: false,
      adminEdited: false,
    };
  });

  if (newRecords.length > 0) {
    db.products = [...newRecords, ...db.products].sort(
      (a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime()
    );
    for (const r of newRecords) {
      if (r.isProduct) {
        newProductsCount++;
        if (details.length < 10) {
          details.push(`+ [${r.code}] ${r.title} → ${r.category} / สี${r.color} / ${r.size}`);
        }
      } else {
        filteredOutNonProductCount++;
      }
    }
  }

  db.config.lastSyncAt = nowIso;

  const summaryParts: string[] = [];
  if (newProductsCount > 0) summaryParts.push(`ดึงสินค้า ${newProductsCount} รายการ`);
  if (skippedOldSold > 0) summaryParts.push(`ข้ามตัวเก่าที่ขายแล้ว ${skippedOldSold} ชิ้น`);
  if (statusUpdatedCount > 0) summaryParts.push(`อัปเดตสถานะ ${statusUpdatedCount} รายการ`);
  if (filteredOutNonProductCount > 0)
    summaryParts.push(`คัดประกาศออก ${filteredOutNonProductCount} โพสต์`);
  if (summaryParts.length === 0)
    summaryParts.push("ข้อมูลทั้งหมดเป็นปัจจุบันแล้ว");

  const log: SyncLogEntry = {
    id: `log_${Date.now()}`,
    timestamp: nowIso,
    mode,
    aiEngine: usedEngine,
    fetchedCount: scannedTotal,
    newProductsCount,
    filteredOutNonProductCount,
    statusUpdatedCount,
    summary: summaryParts.join(" · "),
    details: details.length > 0 ? details : ["ตรวจสอบครบทุกโพสต์ล่าสุดจาก Instagram แล้ว"],
  };

  db.syncLogs.unshift(log);
  db.syncLogs = db.syncLogs.slice(0, 12);

  // Persist newly synced / updated items into Supabase catalog_products so older LOTs stay permanently fast & intact!
  if (mode === "live-ig") {
    const touchedIds = new Set(feed.map((p) => `prod_${p.id}`));
    const itemsToUpsert = db.products.filter((p) => touchedIds.has(p.id));
    if (itemsToUpsert.length > 0) {
      await upsertCatalogProductsToDb(itemsToUpsert).catch(() => {});
    }
    await updateCatalogSyncMeta({
      igTotalMediaCount: db.config.igTotalMediaCount,
      lastSyncAt: nowIso,
    }).catch(() => {});
  }

  if (!options?.skipWriteStore) {
    writeStore(db);
    try {
      revalidateTag("ig-catalog");
      revalidateTag("supabase-catalog");
      revalidatePath("/");
    } catch {
      // safe outside request context
    }
  }

  return { log, db };
}

// Global Vercel Data Cache (30-min revalidation; Admin manual sync can force refresh anytime!)
const getCachedLiveCatalog = unstable_cache(
  async (): Promise<StoreDatabase> => {
    const { db } = await runInstagramSync({
      replaceCatalog: true,
      skipWriteStore: true,
    });
    // Keep only 1 compact sync log inside the cached entry
    db.syncLogs = db.syncLogs.slice(0, 1);
    return db;
  },
  ["sapapsupap-live-ig-multi-lot-v8"],
  {
    revalidate: 1800,
    tags: ["ig-catalog"],
  }
);

async function applyOverridesAndLocks(db: StoreDatabase): Promise<StoreDatabase> {
  try {
    const [overrides, locks] = await Promise.all([
      getCachedProductOverrides().catch(() => ({}) as Record<string, ProductOverrideRecord>),
      getCachedWebStockLocks().catch(() => ({}) as Record<string, WebStockLock>),
    ]);

    if (Object.keys(overrides).length === 0 && Object.keys(locks).length === 0) {
      return db;
    }

    let changed = false;
    const nextProducts: ProductRecord[] = [];

    for (const product of db.products) {
      const ov = overrides[product.id];
      const lock = locks[product.id];

      if (!ov && !lock) {
        nextProducts.push(product);
        continue;
      }

      if (ov?.deletedByAdmin) {
        changed = true;
        continue;
      }

      let merged: ProductRecord = product;
      let adminStatusWinsOverLock = false;

      if (ov) {
        changed = true;
        merged = {
          ...merged,
          ...(ov.title !== undefined ? { title: ov.title } : {}),
          ...(ov.group !== undefined ? { group: ov.group } : {}),
          ...(ov.category !== undefined ? { category: ov.category } : {}),
          ...(ov.color !== undefined ? { color: ov.color } : {}),
          ...(ov.colorHex !== undefined ? { colorHex: ov.colorHex } : {}),
          ...(ov.size !== undefined ? { size: ov.size } : {}),
          ...(ov.shortSize !== undefined ? { shortSize: ov.shortSize } : {}),
          ...(ov.measurements !== undefined ? { measurements: ov.measurements } : {}),
          ...(ov.fitOrCapacity !== undefined ? { fitOrCapacity: ov.fitOrCapacity } : {}),
          ...(ov.defectNote !== undefined ? { defectNote: ov.defectNote || undefined } : {}),
          ...(ov.styles !== undefined ? { styles: ov.styles } : {}),
          ...(ov.priceOverridden ? { price: ov.price ?? null } : {}),
          ...(ov.hiddenByAdmin !== undefined ? { hiddenByAdmin: ov.hiddenByAdmin } : {}),
          ...(ov.isProduct !== undefined ? { isProduct: ov.isProduct } : {}),
          ...(ov.lockStatusFromIgSync !== undefined
            ? { lockStatusFromIgSync: ov.lockStatusFromIgSync }
            : {}),
          adminEdited: true,
        };

        if (ov.status) {
          // If unlocked and admin had only set "reserved", let a real IG SOLD upgrade it to sold
          const allowIgUpgradeToSold =
            !ov.lockStatusFromIgSync && ov.status === "reserved" && product.status === "sold";
          if (!allowIgUpgradeToSold) {
            merged.status = ov.status;
            merged.statusSource = "admin_override";
            merged.statusEvidence = ov.igBotCommentId
              ? ov.status === "sold"
                ? "🤖 ❌SOLD❌ (แอดมินยืนยัน + เม้นต์ IG แล้ว)"
                : ov.status === "reserved"
                ? "🤖 ติดจองแล้ว (แอดมินปรับ + เม้นต์ IG แล้ว)"
                : "แอดมินปรับเป็นพร้อมส่ง"
              : "แอดมินปรับสถานะถาวร (Supabase)";
          }

          if (lock) {
            const ovTime = Date.parse(ov.updatedAt) || 0;
            const lockTime = Date.parse(lock.lockedAt) || 0;
            if (ovTime >= lockTime) {
              adminStatusWinsOverLock = true;
            }
          }
        }
      }

      if (lock && !adminStatusWinsOverLock) {
        // Never downgrade an item that Instagram (caption or human admin "ยืนยัน"/"SOLD") already confirmed as SOLD
        const igAlreadySold = product.status === "sold" && lock.status !== "sold";
        // If human admin explicitly commented "หลุดจอง"/"ว่างครับ" on IG, allow unlocking a web-reserved item
        const igHumanReleased =
          lock.status === "reserved" &&
          product.status === "available" &&
          product.statusSource === "ig_owner_comment";

        if (!igAlreadySold && !igHumanReleased) {
          changed = true;
          merged = {
            ...merged,
            status: lock.status,
            statusSource: "admin_override" as const,
            statusEvidence: lock.reason,
            lockStatusFromIgSync: true,
          };
        }
      }

      nextProducts.push(merged);
    }

    if (!changed) return db;
    return {
      ...db,
      products: nextProducts,
    };
  } catch {
    return db;
  }
}

export async function ensureLiveStoreFresh(): Promise<StoreDatabase> {
  // Automatically release any 10-minute expired pending_payment web orders (throttled to 20s)
  await expireStalePendingOrders().catch(() => {});

  const hasLiveSource = Boolean(
    process.env.IG_ACCESS_TOKEN?.trim() || process.env.BEHOLD_FEED_URL?.trim()
  );
  if (!hasLiveSource) {
    return applyOverridesAndLocks(readStore());
  }

  // Primary path: Load full persistent historical catalog from Supabase Postgres (all unsold LOTs from LOT 1..latest!)
  try {
    const supaCatalog = await getCachedCatalogFromDb();
    if (supaCatalog && supaCatalog.products.length > 0) {
      const lastSyncMs = supaCatalog.meta.lastSyncAt
        ? Date.parse(supaCatalog.meta.lastSyncAt)
        : 0;
      const staleDelta = !lastSyncMs || Date.now() - lastSyncMs > 28 * 60 * 1000;

      if (staleDelta && process.env.IG_ACCESS_TOKEN?.trim()) {
        try {
          const { db: deltaDb } = await runInstagramSync({ skipWriteStore: true });
          if (deltaDb.products.length > 0) {
            lastGoodLiveDb = deltaDb;
            return applyOverridesAndLocks(deltaDb);
          }
        } catch (deltaErr) {
          console.warn("[Live Auto-Sync] Fast 3-page delta sync skipped, serving Supabase snapshot:", deltaErr);
        }
      }

      const dbFromSupa: StoreDatabase = {
        config: {
          ...DEFAULT_CONFIG,
          igTotalMediaCount: supaCatalog.meta.igTotalMediaCount || DEFAULT_CONFIG.igTotalMediaCount,
          igScannedSoldCount: supaCatalog.meta.igHistoricalSoldCount || 0,
          lastSyncAt: supaCatalog.meta.lastSyncAt || new Date().toISOString(),
        },
        products: supaCatalog.products,
        simulatedIgFeed: [],
        pendingIgDrops: [],
        syncLogs: [],
      };
      lastGoodLiveDb = dbFromSupa;
      return applyOverridesAndLocks(dbFromSupa);
    }
  } catch (err) {
    console.warn("[Live Auto-Sync] Supabase catalog read fallback:", err);
  }

  try {
    const cached = await getCachedLiveCatalog();
    if (cached.products.length > 0) {
      lastGoodLiveDb = cached;
    }
    return applyOverridesAndLocks(cached);
  } catch (err) {
    console.error("[Live Auto-Sync] Cache fetch failed, falling back:", err);
    if (lastGoodLiveDb) return applyOverridesAndLocks(lastGoodLiveDb);
    return applyOverridesAndLocks(readStore());
  }
}
