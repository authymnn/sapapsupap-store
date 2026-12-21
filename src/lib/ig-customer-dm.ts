import {
  findCustomerByIgHandle,
  formatShopPackingLabel,
  getCustomerByPhone,
  linkCustomerIgScopedId,
  saveCustomerIgDisplayName,
  type WebOrderRecord,
} from "./web-orders";

const igDisplayNameCache = new Map<
  string,
  { username?: string; displayName?: string; expiresAt: number }
>();
const IG_PROFILE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Fetches a user's REAL Instagram Profile Display Name & Username from Meta Graph API
 * (`GET /{IGSID}?fields=username,name`) with 6h in-memory caching.
 */
export async function fetchIgProfileDisplayName(
  igsid?: string
): Promise<{ username?: string; displayName?: string }> {
  const cleanId = String(igsid || "").trim();
  if (!cleanId) return {};

  const cached = igDisplayNameCache.get(cleanId);
  if (cached && cached.expiresAt > Date.now()) {
    return { username: cached.username, displayName: cached.displayName };
  }

  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return {};

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  try {
    const res = await fetch(
      `${baseHost}/${encodeURIComponent(cleanId)}?fields=username,name&access_token=${encodeURIComponent(
        token
      )}`,
      { cache: "no-store", signal: AbortSignal.timeout(4500) }
    );
    if (!res.ok) {
      igDisplayNameCache.set(cleanId, { expiresAt: Date.now() + 30 * 60 * 1000 });
      return {};
    }
    const json = (await res.json()) as { username?: string; name?: string };
    const username = json.username?.replace(/^@/, "").trim() || undefined;
    const displayName = json.name?.trim() || undefined;
    igDisplayNameCache.set(cleanId, {
      username,
      displayName,
      expiresAt: Date.now() + IG_PROFILE_CACHE_TTL_MS,
    });
    return { username, displayName };
  } catch {
    return {};
  }
}

/**
 * Batch-resolves missing Instagram Profile Display Names for a list of IGSIDs (max 25 uncached per call)
 * and persists newly discovered names into Supabase so future loads are instant.
 */
export async function batchResolveIgDisplayNames(
  items: Array<{ igScopedId?: string; igHandle?: string; igDisplayName?: string }>
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  const toFetch: Array<{ igScopedId: string; igHandle?: string }> = [];
  const seen = new Set<string>();

  for (const it of items) {
    const id = it.igScopedId?.trim();
    if (!id) continue;
    if (it.igDisplayName?.trim()) {
      resolved.set(id, it.igDisplayName.trim());
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    toFetch.push({ igScopedId: id, igHandle: it.igHandle });
  }

  const capped = toFetch.slice(0, 24);
  for (let i = 0; i < capped.length; i += 6) {
    const slice = capped.slice(i, i + 6);
    await Promise.all(
      slice.map(async (item) => {
        const prof = await fetchIgProfileDisplayName(item.igScopedId);
        if (prof.displayName) {
          resolved.set(item.igScopedId, prof.displayName);
          void saveCustomerIgDisplayName({
            igScopedId: item.igScopedId,
            igHandle: prof.username || item.igHandle,
            igDisplayName: prof.displayName,
          });
        }
      })
    );
  }

  return resolved;
}

interface GraphConversationNode {
  id: string;
  updated_time?: string;
  participants?: { data?: Array<{ id?: string; username?: string }> };
}

interface GraphMsgNode {
  id: string;
  message?: string;
  from?: { id?: string; username?: string };
}

export function buildShopOrderIgDmBubbles(
  order: WebOrderRecord,
  mode: "pending_review" | "confirmed"
): [string, string] {
  const greeting =
    mode === "confirmed"
      ? `รับยอดเรียบร้อย ขอบคุณที่อุดหนุนกันครับ\nจัดส่งแล้วจะแจ้งไปนะครับ💌\nออเดอร์ #${order.orderId} · ยอดรวม ฿${order.grandTotal.toLocaleString()}\n\nSAPAPSUPAP.STORE\nสภาพสุภาพ.สโตร์`
      : `รับยอดเบื้องต้นเรียบร้อย ขอบคุณที่อุดหนุนกันครับ\nรอแอดมินเช็กยอดและจัดส่งแล้วจะแจ้งไปนะครับ📩\nออเดอร์ #${order.orderId} · ยอดรวม ฿${order.grandTotal.toLocaleString()}\n\nSAPAPSUPAP.STORE\nสภาพสุภาพ.สโตร์`;

  const packingBlock = formatShopPackingLabel(order);
  const recapBubble = `ที่อยู่จัดส่ง:\n${packingBlock}`;
  return [greeting, recapBubble];
}

export async function sendIgDmTextToIgsid(
  recipientIgsid: string,
  text: string,
  overrideIgAccountId?: string
): Promise<{ ok: boolean; error?: string; outside24h?: boolean }> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return { ok: false, error: "Missing IG_ACCESS_TOKEN" };

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";
  const igUserId =
    process.env.IG_USER_ID?.trim() || overrideIgAccountId?.trim() || "me";

  try {
    const res = await fetch(`${baseHost}/${encodeURIComponent(igUserId)}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        recipient: { id: recipientIgsid },
        message: { text: text.slice(0, 950) },
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      const outside24h =
        errText.includes("2018278") ||
        errText.includes("outside the allowed window") ||
        errText.includes("(#10)");
      return {
        ok: false,
        outside24h,
        error: `Meta DM ${res.status}: ${errText.slice(0, 200)}`,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "ส่งแชท IG ไม่สำเร็จ",
    };
  }
}

/**
 * Resolves a customer's live Instagram Scoped ID (IGSID) by scanning recent @sapapsupap.store
 * DM threads (up to 60 recent chats) matching their entered @igHandle — or, as fallback,
 * matching their #orderId / phone number inside the top 10 most recent chat threads.
 */
export async function resolveCustomerIgsidFromLiveInbox(
  order: WebOrderRecord
): Promise<{ igsid: string; igHandle?: string } | null> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token) return null;

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";
  const igUserId = process.env.IG_USER_ID?.trim() || "17841464540746251";
  const ownerHandle = (process.env.IG_USERNAME || "sapapsupap.store")
    .replace(/^@/, "")
    .toLowerCase();

  const targetHandle = order.customer.igHandle
    ?.trim()
    .replace(/^@/, "")
    .toLowerCase();

  const listFields = "id,updated_time,participants";
  let nextUrl: string | null = `${baseHost}/${encodeURIComponent(
    igUserId
  )}/conversations?platform=instagram&fields=${encodeURIComponent(
    listFields
  )}&limit=30&access_token=${encodeURIComponent(token)}`;

  const recentConvs: GraphConversationNode[] = [];

  // Scan up to 2 pages (60 most recent DM threads — easily covers the entire 24-hour window)
  for (let page = 0; page < 2 && nextUrl; page++) {
    try {
      const res = await fetch(nextUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) break;
      const json = (await res.json()) as {
        data?: GraphConversationNode[];
        paging?: { next?: string };
      };
      const convs = json.data ?? [];
      for (const conv of convs) {
        recentConvs.push(conv);
        const custP = (conv.participants?.data ?? []).find(
          (p) => p.username?.replace(/^@/, "").toLowerCase() !== ownerHandle
        );
        const handleLower = custP?.username?.replace(/^@/, "").toLowerCase();
        if (targetHandle && handleLower && handleLower === targetHandle && custP?.id) {
          return {
            igsid: custP.id,
            igHandle: custP.username?.replace(/^@/, ""),
          };
        }
      }
      nextUrl = json.paging?.next || null;
    } catch {
      break;
    }
  }

  // Fallback: inspect latest messages of the top 10 most recent chats for #orderId or customer phone
  const orderNeedle = order.orderId.toUpperCase();
  const phoneNeedle = order.customer.phone;
  const topConvs = recentConvs.slice(0, 10);

  const checks = await Promise.all(
    topConvs.map(async (conv) => {
      const custP = (conv.participants?.data ?? []).find(
        (p) => p.username?.replace(/^@/, "").toLowerCase() !== ownerHandle
      );
      if (!custP?.id) return null;
      try {
        const res = await fetch(
          `${baseHost}/${encodeURIComponent(
            conv.id
          )}/messages?fields=id,message,from&limit=6&access_token=${encodeURIComponent(token)}`,
          { cache: "no-store", signal: AbortSignal.timeout(6000) }
        );
        if (!res.ok) return null;
        const json = (await res.json()) as { data?: GraphMsgNode[] };
        const matched = (json.data ?? []).some((m) => {
          const txt = m.message || "";
          return (
            txt.toUpperCase().includes(orderNeedle) ||
            (phoneNeedle && txt.replace(/[\s.-]/g, "").includes(phoneNeedle))
          );
        });
        if (!matched) return null;
        return {
          igsid: custP.id,
          igHandle: custP.username?.replace(/^@/, ""),
        };
      } catch {
        return null;
      }
    })
  );

  return checks.find((x): x is NonNullable<typeof x> => Boolean(x)) ?? null;
}

/**
 * Attempts to send the exact shop-style 2-bubble order summary directly into the customer's IG DM.
 * Resolution order:
 * 1) Explicit IGSID (if passed from webhook)
 * 2) Customer's entered @igHandle in Supabase DB -> Live IG Inbox lookup by @igHandle
 * 3) Customer's phone in Supabase DB
 * 4) Fallback live scan of top 10 recent IG chats matching #orderId / phone
 */
export async function sendWebOrderSummaryToCustomerIgDm(
  order: WebOrderRecord,
  mode: "pending_review" | "confirmed",
  explicitIgsid?: string | null
): Promise<{
  sent: boolean;
  reason: "sent" | "no_igsid" | "outside_24h" | "error";
  resolvedIgHandle?: string;
  error?: string;
}> {
  let igsid = explicitIgsid?.trim() || "";
  let resolvedIgHandle = order.customer.igHandle?.trim().replace(/^@/, "") || undefined;

  // 1. Prioritize customer's explicitly typed @igHandle in Supabase first
  if (!igsid && resolvedIgHandle) {
    const byIg = await findCustomerByIgHandle(resolvedIgHandle);
    if (byIg?.igScopedId) {
      igsid = byIg.igScopedId;
      resolvedIgHandle = byIg.igHandle || resolvedIgHandle;
    }
  }

  // 2. Check customer's phone in Supabase
  if (!igsid) {
    const byPhone = await getCustomerByPhone(order.customer.phone);
    if (byPhone?.igScopedId) {
      igsid = byPhone.igScopedId;
      resolvedIgHandle = byPhone.igHandle || resolvedIgHandle;
    }
  }

  // 3. Live IG Inbox resolution (matches @igHandle or recent #orderId/phone DM!)
  if (!igsid) {
    const liveMatch = await resolveCustomerIgsidFromLiveInbox(order);
    if (liveMatch?.igsid) {
      igsid = liveMatch.igsid;
      resolvedIgHandle = liveMatch.igHandle || resolvedIgHandle;
      // Save back to Supabase for instant future lookups
      await linkCustomerIgScopedId(order.customer.phone, igsid, resolvedIgHandle).catch(() => {});
    }
  }

  if (!igsid) {
    return {
      sent: false,
      reason: "no_igsid",
      resolvedIgHandle,
    };
  }

  const [bubble1, bubble2] = buildShopOrderIgDmBubbles(order, mode);
  const res1 = await sendIgDmTextToIgsid(igsid, bubble1);
  if (!res1.ok) {
    return {
      sent: false,
      reason: res1.outside24h ? "outside_24h" : "error",
      resolvedIgHandle,
      error: res1.error,
    };
  }

  await sendIgDmTextToIgsid(igsid, bubble2);
  return {
    sent: true,
    reason: "sent",
    resolvedIgHandle,
  };
}

export const SHOP_LINE_OPENCHAT_URL =
  "https://line.me/ti/g2/S7dUMvJhxJb4REdPgEg5Y2kVS_HOJSZqnhZm_g?utm_source=invitation&utm_medium=link_copy&utm_campaign=default";

export const DEFAULT_SHIPPED_MESSAGE_BODY = `จัดส่งให้แล้วครับ📮

เช็คได้ที่ ❗️โน้ต LINE OPEN CHAT❗️
👇🏻👇🏻👇🏻
${SHOP_LINE_OPENCHAT_URL}

🛋 รีวิวแล้วแท็กทางร้านรับสิทธิ ‘ส่งฟรี’ ในครั้งถัดไป
📍 ไม่ได้รับพัสดุภายใน 6 วันกรุณาติดต่อกลับ 📍
🤎ขอบคุณที่อุดหนุนกันนะครับ
_________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`;

/**
 * Builds the exact shop-style "จัดส่งให้แล้วครับ📮" notification for a customer,
 * automatically including Order Ref / Item Codes and Tracking Number whenever provided.
 */
export function buildShippedCustomerDmMessage(params: {
  orderRef?: string;
  itemCodes?: string[];
  trackingNumber?: string;
  carrier?: string;
  customBody?: string;
}): string {
  const baseBody = (params.customBody || DEFAULT_SHIPPED_MESSAGE_BODY).trim();
  const tracking = params.trackingNumber?.trim() || "";
  const carrier = params.carrier?.trim() || "";
  const codes = (params.itemCodes ?? []).filter((c) => Boolean(c) && !c.includes("ดูรหัส"));
  const orderRef = params.orderRef?.trim() || "";

  const extraLines: string[] = [];
  if (orderRef && orderRef.startsWith("#")) {
    extraLines.push(
      codes.length > 0 ? `🧾 ออเดอร์: ${orderRef} (${codes.join(", ")})` : `🧾 ออเดอร์: ${orderRef}`
    );
  } else if (codes.length > 0) {
    extraLines.push(`👕 รหัสสินค้า: ${codes.join(", ")}`);
  }
  if (tracking) {
    extraLines.push(
      carrier ? `📦 เลขพัสดุ (Tracking): ${tracking} (${carrier})` : `📦 เลขพัสดุ (Tracking): ${tracking}`
    );
  }

  if (extraLines.length === 0) return baseBody;

  // Insert Order/Tracking neatly right beneath the first line ("จัดส่งให้แล้วครับ📮")
  const lines = baseBody.split(/\r?\n/);
  if (lines.length >= 2) {
    return [lines[0], ...extraLines, ...lines.slice(1)].join("\n");
  }
  return `${baseBody}\n${extraLines.join("\n")}`;
}

/**
 * Resolves customer's IG Scoped ID (from explicit igScopedId -> Supabase handle -> Supabase phone -> live IG inbox)
 * and sends the shipped notification message directly into their Instagram DM!
 */
export async function sendShippedNotificationToCustomerIgDm(params: {
  phone: string;
  igHandle?: string;
  igScopedId?: string;
  orderRef?: string;
  itemCodes?: string[];
  trackingNumber?: string;
  carrier?: string;
  customBody?: string;
}): Promise<{
  sent: boolean;
  reason: "sent" | "no_igsid" | "outside_24h" | "error";
  resolvedIgHandle?: string;
  resolvedIgsid?: string;
  messageText: string;
  error?: string;
}> {
  const messageText = buildShippedCustomerDmMessage({
    orderRef: params.orderRef,
    itemCodes: params.itemCodes,
    trackingNumber: params.trackingNumber,
    carrier: params.carrier,
    customBody: params.customBody,
  });

  let igsid = params.igScopedId?.trim() || "";
  let resolvedIgHandle = params.igHandle?.trim().replace(/^@/, "") || undefined;

  if (!igsid && resolvedIgHandle) {
    const byIg = await findCustomerByIgHandle(resolvedIgHandle).catch(() => null);
    if (byIg?.igScopedId) {
      igsid = byIg.igScopedId;
      resolvedIgHandle = byIg.igHandle || resolvedIgHandle;
    }
  }

  if (!igsid && params.phone) {
    const byPhone = await getCustomerByPhone(params.phone).catch(() => null);
    if (byPhone?.igScopedId) {
      igsid = byPhone.igScopedId;
      resolvedIgHandle = byPhone.igHandle || resolvedIgHandle;
    }
  }

  // Fallback live inbox lookup by @igHandle or phone
  if (!igsid && (resolvedIgHandle || params.phone)) {
    const syntheticOrder = {
      orderId: (params.orderRef || "").replace(/^#/, ""),
      customer: {
        phone: params.phone,
        name: "",
        address: "",
        igHandle: resolvedIgHandle,
      },
    } as WebOrderRecord;
    const liveMatch = await resolveCustomerIgsidFromLiveInbox(syntheticOrder).catch(() => null);
    if (liveMatch?.igsid) {
      igsid = liveMatch.igsid;
      resolvedIgHandle = liveMatch.igHandle || resolvedIgHandle;
      if (params.phone) {
        await linkCustomerIgScopedId(params.phone, igsid, resolvedIgHandle).catch(() => {});
      }
    }
  }

  if (!igsid) {
    return {
      sent: false,
      reason: "no_igsid",
      resolvedIgHandle,
      messageText,
    };
  }

  const res = await sendIgDmTextToIgsid(igsid, messageText);
  if (!res.ok) {
    return {
      sent: false,
      reason: res.outside24h ? "outside_24h" : "error",
      resolvedIgHandle,
      resolvedIgsid: igsid,
      messageText,
      error: res.error,
    };
  }

  return {
    sent: true,
    reason: "sent",
    resolvedIgHandle,
    resolvedIgsid: igsid,
    messageText,
  };
}
