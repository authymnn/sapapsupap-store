import { classifyIgPostWithAI, detectStatusFromIg } from "./ai-classifier";
import { detectDominantGarmentColor } from "./color-vision";
import { simpleHash } from "./seed-data";
import { readStore, writeStore } from "./store";
import type { IgComment, ProductRecord, RawIgPost, StoreDatabase, SyncLogEntry } from "./types";

interface GraphIgChildNode {
  id: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
}

interface GraphIgMediaNode {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  children?: { data?: GraphIgChildNode[] };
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

// Track live auto-sync freshness across requests in warm serverless instances
let lastLiveSyncMs = 0;
let hasCompletedLiveSync = false;
let inFlightSync: Promise<StoreDatabase> | null = null;
const LIVE_SYNC_TTL_MS = 3 * 60 * 1000; // 3 minutes near real-time refresh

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
// Connector 3: Meta Official Instagram API (Supports BOTH Unified Login EAA... & IG Login IGAA...)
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

export async function fetchLiveInstagramFeed(): Promise<RawIgPost[] | null> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return null;

  const isUnifiedFacebookToken = token.startsWith("EAA");
  const baseHost = isUnifiedFacebookToken
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  const userId = isUnifiedFacebookToken
    ? await resolveUnifiedIgUserId(token)
    : process.env.IG_USER_ID?.trim() || "me";

  const fields =
    "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}";
  const url = `${baseHost}/${encodeURIComponent(
    userId
  )}/media?fields=${encodeURIComponent(fields)}&limit=100&access_token=${encodeURIComponent(
    token
  )}`;

  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Instagram Graph API error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const json = (await res.json()) as { data?: GraphIgMediaNode[] };
  const rows = (json.data ?? []).filter((item) => item.media_url || item.thumbnail_url);

  return rows.map((item): RawIgPost => {
    const shortcodeMatch = item.permalink?.match(/\/(?:p|reel)\/([^/]+)/);
    const childImages = (item.children?.data ?? [])
      .map((ch) =>
        ch.media_type === "VIDEO"
          ? ch.thumbnail_url || ch.media_url
          : ch.media_url || ch.thumbnail_url
      )
      .filter((u): u is string => Boolean(u));

    const primaryImage =
      childImages[0] ||
      (item.media_type === "VIDEO"
        ? item.thumbnail_url || item.media_url
        : item.media_url || item.thumbnail_url) ||
      "/logo.jpg";
    const allImages = childImages.length > 0 ? childImages : [primaryImage];

    return {
      id: item.id,
      shortcode: shortcodeMatch?.[1] || item.id,
      permalink:
        item.permalink ||
        `https://www.instagram.com/${process.env.IG_USERNAME || "sapapsupap.store"}/`,
      mediaUrl: primaryImage,
      mediaUrls: allImages,
      caption: item.caption || "",
      timestamp: item.timestamp || new Date().toISOString(),
      comments: [] as IgComment[],
      isSimulated: false,
    };
  });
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
}): Promise<{ log: SyncLogEntry; db: StoreDatabase }> {
  const db = readStore();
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

  const beholdUrl =
    options?.beholdFeedUrl?.trim() ||
    db.config.beholdFeedUrl?.trim() ||
    process.env.BEHOLD_FEED_URL?.trim();
  const apifyToken = options?.apifyToken?.trim() || process.env.APIFY_API_TOKEN?.trim();

  if (options?.apifyToken?.trim()) {
    feed = await fetchApifyFeed({
      token: options.apifyToken.trim(),
      username: db.config.igUsername,
      resultsLimit: options.apifyResultsLimit ?? db.config.apifyResultsLimit ?? 60,
    });
    mode = "apify";
    details.push(`ดึงข้อมูลจาก Apify (@${db.config.igUsername}) ได้ ${feed.length} โพสต์`);
  } else if (options?.beholdFeedUrl?.trim()) {
    feed = await fetchBeholdFeed(options.beholdFeedUrl.trim());
    db.config.beholdFeedUrl = options.beholdFeedUrl.trim();
    mode = "behold";
    details.push(`ดึงข้อมูลจาก Behold.so JSON Feed ได้ ${feed.length} โพสต์`);
  } else if (process.env.IG_ACCESS_TOKEN?.trim()) {
    const liveFeed = await fetchLiveInstagramFeed();
    if (liveFeed) {
      feed = liveFeed;
      mode = "live-ig";
    }
  } else if (beholdUrl) {
    feed = await fetchBeholdFeed(beholdUrl);
    mode = "behold";
  } else if (apifyToken) {
    feed = await fetchApifyFeed({
      token: apifyToken,
      username: db.config.igUsername,
      resultsLimit: options?.apifyResultsLimit ?? db.config.apifyResultsLimit ?? 60,
    });
    mode = "apify";
  }

  // On first live API sync, replace static local seed records so only 100% live posts appear
  const isOnlyStaticSeed =
    db.products.length > 0 &&
    db.products.every(
      (p) => p.imageUrl.startsWith("/products/real/") || p.imageUrl === "/logo.jpg"
    );
  if ((options?.replaceCatalog || isOnlyStaticSeed) && mode !== "demo-simulator") {
    db.products = [];
  }

  let newProductsCount = 0;
  let filteredOutNonProductCount = 0;
  let statusUpdatedCount = 0;
  let usedEngine: "gemini" | "local-ai" = "local-ai";

  // Separate new posts vs existing posts so we can visually inspect colors for new posts in fast parallel batches!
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

  // Process existing posts (refresh fresh IG CDN image URLs + detect SOLD edits!)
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
          details.push(
            `🔒 ข้ามการอัปเดตสถานะ [${existing.code}] เพราะแอดมินเปิดล็อกสถานะไว้`
          );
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

  // Process new posts in concurrent batches of 14 (fast visual color analysis + AI categorization!)
  const newRecords = await runInBatches(newPosts, 14, async (post): Promise<ProductRecord> => {
    const payloadHash = simpleHash(post.caption + JSON.stringify(post.comments));
    let visualColorHint = post.visualColorHint;

    // Extract real garment color from the live Instagram photo when no Gemini key or color hint exists
    if (!visualColorHint && !process.env.GEMINI_API_KEY?.trim() && post.mediaUrl) {
      const detected = await detectDominantGarmentColor(post.mediaUrl, post.id);
      if (detected) visualColorHint = detected;
    }

    const ai = await classifyIgPostWithAI({
      caption: post.caption,
      imageUrl: post.mediaUrl,
      comments: post.comments,
      igUsername: db.config.igUsername,
      config: db.config,
      visualColorHint,
    });
    if (ai.provider === "gemini") usedEngine = "gemini";

    const code = ai.isProduct
      ? ai.codeHint || nextProductCode(db.products)
      : "NON-PROD";

    return {
      id: `prod_${post.id}`,
      code,
      igPostId: post.id,
      igPermalink: post.permalink,
      igUsername: db.config.igUsername,
      imageUrl: post.mediaUrl,
      images: post.mediaUrls && post.mediaUrls.length > 0 ? post.mediaUrls : [post.mediaUrl],
      rawCaption: post.caption,
      igComments: post.comments,
      postedAt: post.timestamp,
      lastSyncedAt: nowIso,
      lastCaptionHash: payloadHash,

      isProduct: ai.isProduct,
      aiConfidence: ai.confidence,
      aiReason: ai.reason,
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

  // Insert newly discovered records preserving Instagram reverse-chronological order
  if (newRecords.length > 0) {
    db.products = [...newRecords, ...db.products].sort(
      (a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime()
    );
    for (const r of newRecords) {
      if (r.isProduct) {
        newProductsCount++;
        if (details.length < 12) {
          details.push(`+ [${r.code}] ${r.title} → ${r.category} / สี${r.color} / ${r.size}`);
        }
      } else {
        filteredOutNonProductCount++;
      }
    }
  }

  db.config.lastSyncAt = nowIso;
  if (mode !== "demo-simulator") {
    lastLiveSyncMs = Date.now();
    hasCompletedLiveSync = true;
  }

  const summaryParts: string[] = [];
  if (newProductsCount > 0) summaryParts.push(`เพิ่มสินค้าใหม่ ${newProductsCount} รายการ`);
  if (statusUpdatedCount > 0) summaryParts.push(`อัปเดตสถานะจาก IG ${statusUpdatedCount} รายการ`);
  if (filteredOutNonProductCount > 0)
    summaryParts.push(`คัดโพสต์ไม่ใช่สินค้าออก ${filteredOutNonProductCount} โพสต์`);
  if (summaryParts.length === 0)
    summaryParts.push("ข้อมูลทั้งหมดเป็นปัจจุบันแล้ว (อัปเดตลิงก์รูปและสถานะล่าสุดแล้ว)");

  const log: SyncLogEntry = {
    id: `log_${Date.now()}`,
    timestamp: nowIso,
    mode,
    aiEngine: usedEngine,
    fetchedCount: feed.length,
    newProductsCount,
    filteredOutNonProductCount,
    statusUpdatedCount,
    summary: summaryParts.join(" · "),
    details: details.length > 0 ? details : ["ตรวจสอบครบทุกโพสต์ล่าสุดจาก Instagram แล้ว"],
  };

  db.syncLogs.unshift(log);
  db.syncLogs = db.syncLogs.slice(0, 20);
  writeStore(db);

  return { log, db };
}

/**
 * Automatically ensures the storefront always serves fresh live Instagram data
 * (on cold start & every 3 minutes) whenever IG_ACCESS_TOKEN or BEHOLD_FEED_URL is configured.
 */
export async function ensureLiveStoreFresh(): Promise<StoreDatabase> {
  const hasLiveSource = Boolean(
    process.env.IG_ACCESS_TOKEN?.trim() || process.env.BEHOLD_FEED_URL?.trim()
  );
  if (!hasLiveSource) {
    return readStore();
  }

  const age = Date.now() - lastLiveSyncMs;
  if (hasCompletedLiveSync && age < LIVE_SYNC_TTL_MS) {
    return readStore();
  }

  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = runInstagramSync()
    .then(({ db }) => db)
    .catch((err) => {
      console.error("[Live Auto-Sync] Failed, falling back to cached store:", err);
      return readStore();
    })
    .finally(() => {
      inFlightSync = null;
    });

  return inFlightSync;
}
