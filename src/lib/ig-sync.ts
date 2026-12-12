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

async function fetchMediaComments(
  mediaId: string,
  token: string
): Promise<IgComment[]> {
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

  // Instagram API with Instagram Login supports `me` directly if IG_USER_ID is omitted
  const userId = process.env.IG_USER_ID?.trim() || "me";
  const fields =
    "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}";
  const url = `https://graph.instagram.com/v22.0/${encodeURIComponent(
    userId
  )}/media?fields=${encodeURIComponent(fields)}&limit=25&access_token=${encodeURIComponent(
    token
  )}`;

  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Instagram Graph API error (${res.status}): ${errText.slice(0, 220)}`
    );
  }

  const json = (await res.json()) as { data?: GraphIgMediaNode[] };
  const rows = (json.data ?? []).filter((item) => item.media_url || item.thumbnail_url);

  const posts = await Promise.all(
    rows.map(async (item): Promise<RawIgPost> => {
      const comments = includeComments
        ? await fetchMediaComments(item.id, token)
        : [];
      const shortcodeMatch = item.permalink?.match(/\/p\/([^/]+)/);
      const childImages = (item.children?.data ?? [])
        .map((ch) => ch.media_url || ch.thumbnail_url)
        .filter((u): u is string => Boolean(u));
      const primaryImage =
        childImages[0] ||
        item.media_url ||
        item.thumbnail_url ||
        "/products/vintage-black-tee.jpg";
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

  return posts;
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

  const liveFeed = await fetchLiveInstagramFeed(db.config.syncSoldFromOwnerComment);
  if (liveFeed) {
    feed = liveFeed;
    mode = "live-ig";
  }

  let newProductsCount = 0;
  let filteredOutNonProductCount = 0;
  let statusUpdatedCount = 0;
  let usedEngine: "gemini" | "local-ai" = "local-ai";

  for (const post of feed) {
    const payloadHash = simpleHash(post.caption + JSON.stringify(post.comments));
    const existing = db.products.find((p) => p.igPostId === post.id);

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
        measurements: ai.measurements,
        fitOrCapacity: ai.fitOrCapacity,
        defectNote: ai.defectNote,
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
        details.push(
          `+ เพิ่มสินค้าใหม่ [${code}] ${record.title} → ${record.category} / สี${record.color} / ไซส์ ${record.size}`
        );
      } else {
        filteredOutNonProductCount++;
        details.push(`× คัดกรองออก (ไม่ใช่สินค้า): "${record.title}"`);
      }
      continue;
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
              `↻ อัปเดตสถานะ [${existing.code}] ${existing.title}: ${prevStatus} → ${detected.status} (${
                detected.statusEvidence || "จาก IG"
              })`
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
      details.length > 0 ? details : ["ตรวจสอบครบทุกโพสต์และคอมเมนต์ของเจ้าของร้านแล้ว"],
  };

  db.syncLogs.unshift(log);
  db.syncLogs = db.syncLogs.slice(0, 20);
  writeStore(db);

  return { log, db };
}
