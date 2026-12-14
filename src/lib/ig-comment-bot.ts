import type { WebOrderItem } from "./web-orders";

export interface IgBotCommentRef {
  code: string;
  igPostId: string;
  commentId: string;
}

export interface IgBotCommentOutcome {
  posted: IgBotCommentRef[];
  errors: Array<{ code: string; error: string }>;
}

export interface IgBotDeleteOutcome {
  deleted: Array<{ code: string; commentId: string }>;
  alreadyGone: Array<{ code: string; commentId: string }>;
  errors: Array<{ code: string; error: string }>;
}

function getIgGraphConfig(): { token: string; baseHost: string; ownerHandle: string } | null {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return null;
  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";
  const ownerHandle = (process.env.IG_USERNAME || "sapapsupap.store")
    .replace(/^@/, "")
    .toLowerCase();
  return { token, baseHost, ownerHandle };
}

function isBotCommentText(text: string): boolean {
  const trimmed = text.trim();
  return /^🤖/u.test(trimmed) || trimmed.includes("[บอทเว็บ]");
}

/**
 * Extracts raw numeric Instagram Media ID from a ProductRecord id
 * (handles both normal "prod_181183..." and multi-hat "prod_181183..._hat_18").
 */
export function extractIgPostIdFromProductId(productId: string): {
  igPostId: string | null;
  hatNumber: string | null;
} {
  const hatMatch = productId.match(/^prod_(\d+)_hat_(\d+)$/);
  if (hatMatch) {
    return { igPostId: hatMatch[1], hatNumber: hatMatch[2] };
  }
  const normalMatch = productId.match(/^prod_(\d+)$/);
  if (normalMatch) {
    return { igPostId: normalMatch[1], hatNumber: null };
  }
  if (/^\d+$/.test(productId)) {
    return { igPostId: productId, hatNumber: null };
  }
  return { igPostId: null, hatNumber: null };
}

async function postCommentsForItems(
  items: WebOrderItem[],
  buildMessage: (hatNumber: string | null) => string
): Promise<IgBotCommentOutcome> {
  const cfg = getIgGraphConfig();
  if (!cfg) {
    return {
      posted: [],
      errors: [{ code: "SYSTEM", error: "IG_ACCESS_TOKEN ไม่พร้อมใช้งาน" }],
    };
  }

  const posted: IgBotCommentRef[] = [];
  const errors: Array<{ code: string; error: string }> = [];

  await Promise.all(
    items.map(async (item) => {
      const { igPostId, hatNumber } = extractIgPostIdFromProductId(item.id);
      if (!igPostId) {
        errors.push({ code: item.code, error: "ไม่พบ IG Post ID" });
        return;
      }

      const message = buildMessage(hatNumber);

      try {
        const params = new URLSearchParams({
          message,
          access_token: cfg.token,
        });
        const res = await fetch(`${cfg.baseHost}/${encodeURIComponent(igPostId)}/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: params.toString(),
          signal: AbortSignal.timeout(9000),
        });
        const data = (await res.json().catch(() => null)) as {
          id?: string;
          error?: { message?: string };
        } | null;

        if (!res.ok || !data?.id) {
          errors.push({
            code: item.code,
            error: data?.error?.message || `IG API ${res.status}`,
          });
          return;
        }

        posted.push({
          code: item.code,
          igPostId,
          commentId: data.id,
        });
      } catch (err) {
        errors.push({
          code: item.code,
          error: err instanceof Error ? err.message : "คอมเมนต์ IG ไม่สำเร็จ",
        });
      }
    })
  );

  return { posted, errors };
}

/**
 * Posts a clearly identifiable Bot Comment on each ordered item's Instagram post
 * using @sapapsupap.store's Graph API token (instagram_manage_comments).
 *
 * IMPORTANT: Intentionally NEVER includes "ยืนยัน" or "SOLD" so it only triggers "reserved"
 * until the human admin confirms in /admin or replies "ยืนยัน" / "SOLD" on IG.
 */
export async function postIgBotReservedComments(
  items: WebOrderItem[],
  orderId: string
): Promise<IgBotCommentOutcome> {
  return postCommentsForItems(items, (hatNumber) =>
    hatNumber
      ? `🤖 หมวกใบที่ #${hatNumber} ติดจองแล้ว (#${orderId}) · รอแอดมินเช็กยอดครับ ⏳`
      : `🤖 ติดจองแล้ว (#${orderId}) · รอแอดมินเช็กยอดครับ ⏳`
  );
}

/**
 * Posts a Bot SOLD Comment on each ordered item's Instagram post when admin confirms
 * payment in /admin ("ยืนยันรับเงินแล้ว · ล็อก SOLD").
 */
export async function postIgBotSoldComments(
  items: WebOrderItem[],
  orderId: string
): Promise<IgBotCommentOutcome> {
  return postCommentsForItems(items, (hatNumber) =>
    hatNumber
      ? `🤖 หมวกใบที่ #${hatNumber} ❌SOLD❌ (#${orderId})`
      : `🤖 ❌SOLD❌ (#${orderId})`
  );
}

/**
 * Deletes previously posted Bot Comments on Instagram via DELETE /{commentId}.
 * If stored commentIds are missing for any item, scans recent comments on that IG post
 * for bot comments matching `#${orderId}` so legacy/partial orders still clean up cleanly.
 */
export async function deleteIgBotComments(
  storedComments: IgBotCommentRef[] | undefined,
  fallbackItems?: WebOrderItem[],
  orderId?: string
): Promise<IgBotDeleteOutcome> {
  const cfg = getIgGraphConfig();
  if (!cfg) {
    return {
      deleted: [],
      alreadyGone: [],
      errors: [{ code: "SYSTEM", error: "IG_ACCESS_TOKEN ไม่พร้อมใช้งาน" }],
    };
  }

  const targetsByCommentId = new Map<string, { code: string; commentId: string }>();
  const coveredPostIds = new Set<string>();

  for (const ref of storedComments ?? []) {
    if (!ref?.commentId) continue;
    targetsByCommentId.set(ref.commentId, {
      code: ref.code,
      commentId: ref.commentId,
    });
    if (ref.igPostId) {
      coveredPostIds.add(ref.igPostId);
    }
  }

  // Fallback scan: if an item wasn't covered by stored commentIds, inspect recent comments for #orderId
  if (fallbackItems && fallbackItems.length > 0 && orderId) {
    const orderTag = `#${orderId}`;
    const postToCode = new Map<string, string>();
    for (const item of fallbackItems) {
      const { igPostId } = extractIgPostIdFromProductId(item.id);
      if (igPostId && !coveredPostIds.has(igPostId) && !postToCode.has(igPostId)) {
        postToCode.set(igPostId, item.code);
      }
    }

    await Promise.all(
      Array.from(postToCode.entries()).map(async ([igPostId, code]) => {
        try {
          const url = `${cfg.baseHost}/${encodeURIComponent(
            igPostId
          )}/comments?fields=id,text,username&limit=25&access_token=${encodeURIComponent(
            cfg.token
          )}`;
          const res = await fetch(url, {
            cache: "no-store",
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) return;
          const json = (await res.json().catch(() => null)) as {
            data?: Array<{ id?: string; text?: string; username?: string }>;
          } | null;
          for (const c of json?.data ?? []) {
            if (!c.id || !c.text) continue;
            const handle = c.username?.replace(/^@/, "").toLowerCase();
            if (handle && handle !== cfg.ownerHandle) continue;
            if (isBotCommentText(c.text) && c.text.includes(orderTag)) {
              targetsByCommentId.set(c.id, { code, commentId: c.id });
            }
          }
        } catch {
          // non-fatal fallback scan error
        }
      })
    );
  }

  const deleted: Array<{ code: string; commentId: string }> = [];
  const alreadyGone: Array<{ code: string; commentId: string }> = [];
  const errors: Array<{ code: string; error: string }> = [];

  await Promise.all(
    Array.from(targetsByCommentId.values()).map(async ({ code, commentId }) => {
      try {
        // Safety guard: verify comment belongs to @sapapsupap.store and is a 🤖 bot comment before deleting
        const checkUrl = `${cfg.baseHost}/${encodeURIComponent(
          commentId
        )}?fields=id,text,username&access_token=${encodeURIComponent(cfg.token)}`;
        const checkRes = await fetch(checkUrl, {
          cache: "no-store",
          signal: AbortSignal.timeout(7000),
        });
        if (checkRes.ok) {
          const meta = (await checkRes.json().catch(() => null)) as {
            text?: string;
            username?: string;
          } | null;
          if (meta?.text && !isBotCommentText(meta.text)) {
            errors.push({ code, error: "ข้ามการลบ: ไม่ใช่คอมเมนต์ของบอท 🤖" });
            return;
          }
          const commentOwner = meta?.username?.replace(/^@/, "").toLowerCase();
          if (commentOwner && commentOwner !== cfg.ownerHandle) {
            errors.push({ code, error: "ข้ามการลบ: ไม่ใช่คอมเมนต์ของบัญชีร้าน" });
            return;
          }
        } else if (checkRes.status === 404) {
          alreadyGone.push({ code, commentId });
          return;
        }

        const url = `${cfg.baseHost}/${encodeURIComponent(
          commentId
        )}?access_token=${encodeURIComponent(cfg.token)}`;
        const res = await fetch(url, {
          method: "DELETE",
          signal: AbortSignal.timeout(9000),
        });
        const data = (await res.json().catch(() => null)) as {
          success?: boolean;
          error?: { message?: string; code?: number; error_subcode?: number };
        } | null;

        if (res.ok || data?.success) {
          deleted.push({ code, commentId });
          return;
        }

        const errMsg = data?.error?.message || `IG DELETE ${res.status}`;
        const isAlreadyDeleted =
          res.status === 404 ||
          data?.error?.code === 100 ||
          /does not exist|not found|deleted/i.test(errMsg);
        if (isAlreadyDeleted) {
          alreadyGone.push({ code, commentId });
          return;
        }

        errors.push({ code, error: errMsg });
      } catch (err) {
        errors.push({
          code,
          error: err instanceof Error ? err.message : "ลบคอมเมนต์ IG ไม่สำเร็จ",
        });
      }
    })
  );

  return { deleted, alreadyGone, errors };
}

export interface AdminManualIgCommentSyncResult {
  ok: boolean;
  action: "posted_sold" | "posted_reserved" | "deleted" | "noop";
  igPostId: string | null;
  commentId: string | null;
  deletedCount: number;
  message?: string;
  error?: string;
}

/**
 * Syncs an Instagram 🤖 bot comment for a product when an Admin explicitly confirms
 * "บันทึก + เม้นต์ลง IG ด้วย" in /admin -> จัดการสินค้า.
 *
 * Safety rules:
 * - Only touches @sapapsupap.store's own post & only deletes comments starting with 🤖.
 * - For multi-hat carousel posts, only touches comments matching "หมวกใบที่ #N".
 */
export async function syncAdminManualIgCommentForProduct(
  product: { id: string; code: string },
  targetStatus: "available" | "reserved" | "sold",
  knownCommentId?: string | null
): Promise<AdminManualIgCommentSyncResult> {
  const cfg = getIgGraphConfig();
  if (!cfg) {
    return {
      ok: false,
      action: "noop",
      igPostId: null,
      commentId: null,
      deletedCount: 0,
      error: "IG_ACCESS_TOKEN ไม่พร้อมใช้งาน",
    };
  }

  const { igPostId, hatNumber } = extractIgPostIdFromProductId(product.id);
  if (!igPostId) {
    return {
      ok: false,
      action: "noop",
      igPostId: null,
      commentId: null,
      deletedCount: 0,
      error: "ไม่พบ IG Post ID ของสินค้านี้",
    };
  }

  // 1. Collect known bot comment + scan recent 25 comments on this post for any old 🤖 bot comment
  const toDelete = new Map<string, IgBotCommentRef>();
  if (knownCommentId?.trim()) {
    toDelete.set(knownCommentId.trim(), {
      code: product.code,
      igPostId,
      commentId: knownCommentId.trim(),
    });
  }

  try {
    const listUrl = `${cfg.baseHost}/${encodeURIComponent(
      igPostId
    )}/comments?fields=id,text,username&limit=25&access_token=${encodeURIComponent(cfg.token)}`;
    const listRes = await fetch(listUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (listRes.ok) {
      const json = (await listRes.json().catch(() => null)) as {
        data?: Array<{ id?: string; text?: string; username?: string }>;
      } | null;
      const hatPrefix = hatNumber ? `หมวกใบที่ #${hatNumber}` : null;
      for (const c of json?.data ?? []) {
        if (!c.id || !c.text) continue;
        const handle = c.username?.replace(/^@/, "").toLowerCase();
        if (handle && handle !== cfg.ownerHandle) continue;
        if (!isBotCommentText(c.text)) continue;
        if (hatPrefix && !c.text.includes(hatPrefix)) continue;
        toDelete.set(c.id, {
          code: product.code,
          igPostId,
          commentId: c.id,
        });
      }
    }
  } catch {
    // non-fatal; proceed with knownCommentId if present
  }

  const delOutcome =
    toDelete.size > 0
      ? await deleteIgBotComments(Array.from(toDelete.values()))
      : { deleted: [], alreadyGone: [], errors: [] };

  // 2. If targetStatus is "available", deleting old 🤖 comments completes the sync!
  if (targetStatus === "available") {
    return {
      ok: delOutcome.errors.length === 0,
      action: "deleted",
      igPostId,
      commentId: null,
      deletedCount: delOutcome.deleted.length,
      error: delOutcome.errors[0]?.error,
    };
  }

  // 3. Otherwise post the clean 🤖 status comment on IG
  const message =
    targetStatus === "sold"
      ? hatNumber
        ? `🤖 หมวกใบที่ #${hatNumber} ❌SOLD❌`
        : `🤖 ❌SOLD❌`
      : hatNumber
      ? `🤖 หมวกใบที่ #${hatNumber} ติดจองแล้ว · รอแอดมินเช็กยอดครับ ⏳`
      : `🤖 ติดจองแล้ว · รอแอดมินเช็กยอดครับ ⏳`;

  try {
    const params = new URLSearchParams({
      message,
      access_token: cfg.token,
    });
    const postRes = await fetch(`${cfg.baseHost}/${encodeURIComponent(igPostId)}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      signal: AbortSignal.timeout(9000),
    });
    const postJson = (await postRes.json().catch(() => null)) as {
      id?: string;
      error?: { message?: string };
    } | null;

    if (!postRes.ok || !postJson?.id) {
      return {
        ok: false,
        action: targetStatus === "sold" ? "posted_sold" : "posted_reserved",
        igPostId,
        commentId: null,
        deletedCount: delOutcome.deleted.length,
        message,
        error: postJson?.error?.message || `IG API ${postRes.status}`,
      };
    }

    return {
      ok: true,
      action: targetStatus === "sold" ? "posted_sold" : "posted_reserved",
      igPostId,
      commentId: postJson.id,
      deletedCount: delOutcome.deleted.length,
      message,
    };
  } catch (err) {
    return {
      ok: false,
      action: targetStatus === "sold" ? "posted_sold" : "posted_reserved",
      igPostId,
      commentId: null,
      deletedCount: delOutcome.deleted.length,
      message,
      error: err instanceof Error ? err.message : "คอมเมนต์ IG ไม่สำเร็จ",
    };
  }
}
