import { classifyIgPostWithAI, detectStatusFromIg } from "./ai-classifier";
import { simpleHash } from "./seed-data";
import { readStore, writeStore } from "./store";
import type { IgComment, ProductRecord, RawIgPost, SyncLogEntry } from "./types";

interface GraphIgCommentNode {
  id: string;
  username?: string;
  text?: string;
  timestamp?: string;
}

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

// ============================================================================
// Connector 1: Behold.so Free JSON Feed (https://feeds.behold.so/xxxxxxxx)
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
// Connector 2: Apify Instagram Post Scraper (Free $5/mo credit · Multi-LOT!)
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
// Connector 3: Meta Official Instagram API with Instagram Login
// ============================================================================
async function fetchMediaComments(mediaId: string, token: string): Promise<IgComment[]> {
  try {
    const url = `https://graph.instagram.com/v22.0/${encodeURIComponent(
      mediaId
    )}/comments?fields=id,username,text,timestamp&limit=20&access_token=${encodeURIComponent(
      token
    )}`;
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: GraphIgCommentNode[] };
    return (json.data ?? []).map((c) => ({
      id: c.id,
      username: c.username || "unknown",
      text: c.text || "",
      timestamp: c.timestamp || new Date().toISOString(),
    }));
  } catch {
    return [];
  }
}

export async function fetchLiveInstagramFeed(
  includeComments: boolean
): Promise<RawIgPost[] | null> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return null;

  const userId = process.env.IG_USER_ID?.trim() || "me";
  const fields =
    "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}";
  const url = `https://graph.instagram.com/v22.0/${encodeURIComponent(
    userId
  )}/media?fields=${encodeURIComponent(fields)}&limit=50&access_token=${encodeURIComponent(
    token
  )}`;

  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Instagram Graph API error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const json = (await res.json()) as { data?: GraphIgMediaNode[] };
  const rows = (json.data ?? []).filter((item) => item.media_url || item.thumbnail_url);

  return Promise.all(
    rows.map(async (item): Promise<RawIgPost> => {
      const comments = includeComments
        ? await fetchMediaComments(item.id, token)
        : [];
      const shortcodeMatch = item.permalink?.match(/\/p\/([^/]+)/);
      const childImages = (item.children?.data ?? [])
        .map((ch) => ch.media_url || ch.thumbnail_url)
        .filter((u): u is string => Boolean(u));
      const primaryImage =
        childImages[0] || item.media_url || item.thumbnail_url || "/logo.jpg";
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
        comments,
        isSimulated: false,
      };
    })
  );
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

export async function runInstagramSync(options?: {
  pullNextPendingDrop?: boolean;
  beholdFeedUrl?: string;
  apifyToken?: string;
  apifyResultsLimit?: number;
  replaceCatalog?: boolean;
}): Promise<{ log: SyncLogEntry; db: ReturnType<typeof readStore> }> {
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
    const liveFeed = await fetchLiveInstagramFeed(db.config.syncSoldFromOwnerComment);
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

  if (options?.replaceCatalog && mode !== "demo-simulator") {
    db.products = [];
  }

  let newProductsCount = 0;
  let filteredOutNonProductCount = 0;
  let statusUpdatedCount = 0;
  let usedEngine: "gemini" | "local-ai" = "local-ai";

  for (const post of feed) {
    const payloadHash = simpleHash(post.caption + JSON.stringify(post.comments));
    const existing = db.products.find(
      (p) => p.igPostId === post.id || p.igPermalink === post.permalink
    );

    if (!existing) {
      const ai = await classifyIgPostWithAI({
        caption: post.caption,
        imageUrl: post.mediaUrl,
        comments: post.comments,
        igUsername: db.config.igUsername,
        config: db.config,
        visualColorHint: post.visualColorHint,
      });
      if (ai.provider === "gemini") usedEngine = "gemini";

      const code = ai.isProduct
        ? ai.codeHint || nextProductCode(db.products)
        : "NON-PROD";

      const record: ProductRecord = {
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

      db.products.unshift(record);
      if (ai.isProduct) {
        newProductsCount++;
        if (details.length < 12) {
          details.push(
            `+ [${code}] ${record.title} → ${record.category} / สี${record.color} / ${record.size}`
          );
        }
      } else {
        filteredOutNonProductCount++;
      }
      continue;
    }

    // Refresh image URLs from fresh live feed (keeps carousel slides fresh)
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

  db.config.lastSyncAt = nowIso;

  const summaryParts: string[] = [];
  if (newProductsCount > 0) summaryParts.push(`เพิ่มสินค้าใหม่ ${newProductsCount} รายการ`);
  if (statusUpdatedCount > 0) summaryParts.push(`อัปเดตสถานะจาก IG ${statusUpdatedCount} รายการ`);
  if (filteredOutNonProductCount > 0)
    summaryParts.push(`คัดโพสต์ไม่ใช่สินค้าออก ${filteredOutNonProductCount} โพสต์`);
  if (summaryParts.length === 0)
    summaryParts.push("ข้อมูลทั้งหมดเป็นปัจจุบันแล้ว ไม่พบการเปลี่ยนแปลงใหม่");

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
    details:
      details.length > 0 ? details : ["ตรวจสอบครบทุกโพสต์แล้ว"],
  };

  db.syncLogs.unshift(log);
  db.syncLogs = db.syncLogs.slice(0, 20);
  writeStore(db);

  return { log, db };
}
