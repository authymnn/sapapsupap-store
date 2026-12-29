import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import {
  batchResolveIgDisplayNames,
  sendShippedNotificationToCustomerIgDm,
} from "@/lib/ig-customer-dm";
import { scanConfirmedIgDmOrdersForBatch } from "@/lib/ig-dm-importer";
import { generatePackingPhotoSheets, type PackingPhotoOrderInput } from "@/lib/packing-sheet";
import { sendTelegramBatchSummary, sendTelegramPackingPhotoSheets } from "@/lib/telegram";
import {
  formatShopPackingLabel,
  getCachedCatalogFromDb,
  listIgPulledOrders,
  listShippingDispatches,
  listWebOrders,
  markIgCommentQueuesPaid,
  patchIgPulledOrder,
  upsertIgPulledOrders,
  upsertShippingDispatch,
  type ShippingDispatchRecord,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export interface ShippingBatchEntry {
  id: string;
  source: "web" | "ig_dm";
  orderRef: string;
  confirmedAt: string;
  customerName: string;
  phone: string;
  address?: string;
  postalCode?: string;
  igHandle?: string;
  igDisplayName?: string;
  igScopedId?: string;
  itemCodes: string[];
  itemImages?: Record<string, string>;
  grandTotal?: number;
  packingBlock: string;
  dispatch?: ShippingDispatchRecord | null;
}

const AUTO_SYNC_IG_ORDERS_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes (matches catalog sync!)

export async function GET(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const { searchParams } = new URL(req.url);
    const hours = Math.max(6, Math.min(Number(searchParams.get("hours") || 48), 168));
    // syncIg=1 (or legacy includeIg=1) triggers live IG DM pull & persists into Supabase ig_pulled_orders
    const shouldSyncIg =
      searchParams.get("syncIg") === "1" || searchParams.get("includeIg") === "1";
    const includePendingWeb = searchParams.get("includePending") === "1";

    const supaCatalog = await getCachedCatalogFromDb().catch(() => null);
    const catalogImageByCode = new Map<string, string>();
    for (const p of supaCatalog?.products ?? []) {
      const k = p.code.trim().toUpperCase().replace(/\s+/g, " ");
      if (!catalogImageByCode.has(k) && p.imageUrl) {
        catalogImageByCode.set(k, p.imageUrl);
      }
    }

    let syncedNewCount = 0;
    if (shouldSyncIg) {
      const liveIgOrders = await scanConfirmedIgDmOrdersForBatch(hours);
      if (liveIgOrders.length > 0) {
        const toSave = liveIgOrders.map((ig) => {
          const codes = ig.itemCodes.map((c) => c.toUpperCase());
          const imgs: Record<string, string> = {};
          for (const c of codes) {
            const url = catalogImageByCode.get(c);
            if (url) imgs[c] = url;
          }
          return {
            id: ig.id,
            customerName: ig.customerName,
            phone: ig.phone,
            address: ig.address,
            postalCode: ig.postalCode,
            igHandle: ig.igHandle,
            igScopedId: ig.igScopedId,
            itemCodes: codes,
            itemImages: imgs,
            packingBlock: ig.packingBlock,
            confirmedAt: ig.confirmedAt,
          };
        });
        const saved = await upsertIgPulledOrders(toSave);
        syncedNewCount = saved.upserted;

        // Also mark matching ig_comment_queues as PAID so synced customers leave `2. รอโอน` automatically!
        await Promise.all(
          toSave.map((o) =>
            o.igScopedId || o.igHandle
              ? markIgCommentQueuesPaid({
                  commenterIgsid: o.igScopedId,
                  commenterUsername: o.igHandle,
                }).catch(() => {})
              : Promise.resolve()
          )
        );
      }
    }

    // Always load persistently from Supabase (instant <200ms on every visit!)
    const [webOrders, savedIgOrders, dispatches] = await Promise.all([
      listWebOrders(150),
      listIgPulledOrders({ limit: 300, includeDismissed: false }),
      listShippingDispatches(300).catch(() => [] as ShippingDispatchRecord[]),
    ]);

    const dispatchById = new Map<string, ShippingDispatchRecord>();
    for (const d of dispatches) {
      dispatchById.set(d.entryId, d);
    }

    const findMatchingDispatch = (order: {
      id: string;
      phone: string;
      igHandle?: string;
      itemCodes: string[];
      confirmedAt: string;
    }): ShippingDispatchRecord | null => {
      const exact = dispatchById.get(order.id);
      if (exact) return exact;
      const orderCodes = (order.itemCodes || []).map((c) => c.toUpperCase()).sort().join(",");
      const orderHandle = (order.igHandle || "").replace(/^@/, "").toLowerCase();
      const orderMs = Date.parse(order.confirmedAt) || 0;
      for (const d of dispatches) {
        const dMs = Date.parse(d.shippedAt) || 0;
        if (orderMs > 0 && dMs > 0 && dMs < orderMs - 10 * 60 * 1000) continue;
        const samePhone = Boolean(order.phone && d.phone && order.phone === d.phone);
        const sameHandle = Boolean(
          orderHandle && d.igHandle?.replace(/^@/, "").toLowerCase() === orderHandle
        );
        if (!samePhone && !sameHandle) continue;
        const dCodes = (d.itemCodes || []).map((c) => c.toUpperCase()).sort().join(",");
        if (orderCodes && dCodes && orderCodes === dCodes) return d;
      }
      return null;
    };

    const entries: ShippingBatchEntry[] = [];
    const seenKeys = new Set<string>();

    // 1. Confirmed (and optionally pending) Web Orders
    for (const o of webOrders) {
      const isPending =
        o.status === "paid_pending_review" ||
        o.status === "paid_verified" ||
        o.status === "pending_payment";
      if (o.status !== "confirmed" && !(includePendingWeb && isPending)) continue;

      const codes = o.items.map((it) => it.code.toUpperCase());
      const itemImages: Record<string, string> = {};
      for (const it of o.items) {
        const k = it.code.toUpperCase();
        const url = it.imageUrl || catalogImageByCode.get(k);
        if (url) itemImages[k] = url;
      }

      const dedupKey = `${o.customer.phone}:${[...codes].sort().join(",")}`;
      seenKeys.add(dedupKey);
      for (const c of codes) seenKeys.add(`${o.customer.phone}:${c}`);

      const entryId = `web_${o.orderId}`;
      entries.push({
        id: entryId,
        source: "web",
        orderRef: `#${o.orderId}`,
        confirmedAt: o.updatedAt || o.createdAt,
        customerName: o.customer.name,
        phone: o.customer.phone,
        address: o.customer.address,
        postalCode: o.customer.postalCode,
        igHandle: o.customer.igHandle?.replace(/^@/, "") || o.slip?.igDmConfirmedHandle,
        itemCodes: codes,
        itemImages,
        grandTotal: o.grandTotal,
        packingBlock: formatShopPackingLabel(o),
        dispatch: findMatchingDispatch({
          id: entryId,
          phone: o.customer.phone,
          igHandle: o.customer.igHandle?.replace(/^@/, "") || o.slip?.igDmConfirmedHandle,
          itemCodes: codes,
          confirmedAt: o.updatedAt || o.createdAt,
        }),
      });
    }

    // Pre-pass: track timestamps of all coded orders (web + saved IG) per customer
    // so an empty-code DM pull (`item_codes = []`, e.g. from a screenshot-only order)
    // never duplicates a coded order from the same customer within ±12 hours.
    const codedOrderTimesByKey = new Map<string, number[]>();
    const addCodedTime = (phone: string | undefined, igHandle: string | undefined, iso: string) => {
      const ms = Date.parse(iso) || 0;
      if (ms <= 0) return;
      const cleanPhone = (phone || "").trim();
      const cleanHandle = (igHandle || "").trim().replace(/^@/, "").toLowerCase();
      if (cleanPhone) {
        const list = codedOrderTimesByKey.get(`p:${cleanPhone}`) ?? [];
        list.push(ms);
        codedOrderTimesByKey.set(`p:${cleanPhone}`, list);
      }
      if (cleanHandle) {
        const list = codedOrderTimesByKey.get(`h:${cleanHandle}`) ?? [];
        list.push(ms);
        codedOrderTimesByKey.set(`h:${cleanHandle}`, list);
      }
    };
    for (const e of entries) {
      if (e.itemCodes.length > 0) addCodedTime(e.phone, e.igHandle, e.confirmedAt);
    }
    for (const ig of savedIgOrders) {
      if ((ig.itemCodes || []).length > 0) addCodedTime(ig.phone, ig.igHandle, ig.confirmedAt);
    }

    // 2. Persistent Saved IG DM Orders from Supabase (deduplicated against Web Orders)
    let latestPullMs = 0;
    for (const ig of savedIgOrders) {
      const pulledMs = new Date(ig.pulledAt || ig.updatedAt || 0).getTime();
      if (pulledMs > latestPullMs) latestPullMs = pulledMs;

      const codes = (ig.itemCodes || []).map((c) => c.toUpperCase());
      if (codes.length === 0) {
        const igMs = Date.parse(ig.confirmedAt) || 0;
        const cleanPhone = (ig.phone || "").trim();
        const cleanHandle = (ig.igHandle || "").trim().replace(/^@/, "").toLowerCase();
        const nearTimes = [
          ...(cleanPhone ? codedOrderTimesByKey.get(`p:${cleanPhone}`) ?? [] : []),
          ...(cleanHandle ? codedOrderTimesByKey.get(`h:${cleanHandle}`) ?? [] : []),
        ];
        if (igMs > 0 && nearTimes.some((t) => Math.abs(igMs - t) <= 12 * 60 * 60 * 1000)) {
          continue;
        }
      }
      const exactKey = `${ig.phone}:${[...codes].sort().join(",")}`;
      const overlapsExisting =
        seenKeys.has(exactKey) ||
        (codes.length > 0 && codes.every((c) => seenKeys.has(`${ig.phone}:${c}`)));
      if (overlapsExisting) continue;

      // Also record this IG order in seenKeys so auto-summary + live DM sync never show duplicates!
      if (ig.phone) {
        seenKeys.add(exactKey);
        for (const c of codes) seenKeys.add(`${ig.phone}:${c}`);
      }

      const itemImages: Record<string, string> = { ...(ig.itemImages || {}) };
      for (const c of codes) {
        const freshUrl = catalogImageByCode.get(c);
        if (freshUrl) itemImages[c] = freshUrl;
      }

      entries.push({
        id: ig.id,
        source: "ig_dm",
        orderRef: ig.igHandle ? `@${ig.igHandle}` : "แชท IG",
        confirmedAt: ig.confirmedAt,
        customerName: ig.customerName,
        phone: ig.phone,
        address: ig.address,
        postalCode: ig.postalCode,
        igHandle: ig.igHandle,
        igDisplayName: ig.igDisplayName,
        igScopedId: ig.igScopedId,
        itemCodes: codes,
        itemImages,
        packingBlock: ig.packingBlock,
        dispatch: findMatchingDispatch({
          id: ig.id,
          phone: ig.phone,
          igHandle: ig.igHandle,
          itemCodes: codes,
          confirmedAt: ig.confirmedAt,
        }),
      });
    }

    entries.sort(
      (a, b) => new Date(b.confirmedAt).getTime() - new Date(a.confirmedAt).getTime()
    );

    // Enrich real Instagram Profile Display Names (via cached Graph API lookup) for ready-to-ship + recent shipped!
    const nameMap = await batchResolveIgDisplayNames([
      ...entries.filter((e) => !e.dispatch && e.igScopedId),
      ...dispatches.slice(0, 30).filter((d) => d.igScopedId),
    ]).catch(() => new Map<string, string>());

    for (const e of entries) {
      if (!e.igDisplayName && e.igScopedId && nameMap.has(e.igScopedId)) {
        e.igDisplayName = nameMap.get(e.igScopedId);
      }
      if (e.dispatch && !e.dispatch.igDisplayName && e.dispatch.igScopedId && nameMap.has(e.dispatch.igScopedId)) {
        e.dispatch = { ...e.dispatch, igDisplayName: nameMap.get(e.dispatch.igScopedId) };
      }
    }
    const enrichedDispatches = dispatches.map((d) =>
      !d.igDisplayName && d.igScopedId && nameMap.has(d.igScopedId)
        ? { ...d, igDisplayName: nameMap.get(d.igScopedId) }
        : d
    );

    const lastIgSyncAt = latestPullMs > 0 ? new Date(latestPullMs).toISOString() : null;
    const needsAutoSync =
      !shouldSyncIg &&
      (!latestPullMs || Date.now() - latestPullMs >= AUTO_SYNC_IG_ORDERS_INTERVAL_MS);

    return NextResponse.json({
      ok: true,
      hours,
      syncedIg: shouldSyncIg,
      syncedNewCount,
      lastIgSyncAt,
      needsAutoSync,
      entries,
      dispatches: enrichedDispatches,
    });
  } catch (err) {
    console.error("[Shipping Batch GET] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถดึงรายการรอบจัดส่งได้" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      id?: string;
      itemCodes?: string[];
      packingBlock?: string;
      dismissed?: boolean;
    };
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "ไม่พบรหัสออเดอร์" }, { status: 400 });
    }

    let itemImages: Record<string, string> | undefined;
    if (Array.isArray(body.itemCodes)) {
      const supaCatalog = await getCachedCatalogFromDb().catch(() => null);
      const map = new Map<string, string>();
      for (const p of supaCatalog?.products ?? []) {
        const k = p.code.trim().toUpperCase().replace(/\s+/g, " ");
        if (!map.has(k) && p.imageUrl) map.set(k, p.imageUrl);
      }
      itemImages = {};
      for (const raw of body.itemCodes) {
        const k = raw.trim().toUpperCase().replace(/\s+/g, " ");
        const u = map.get(k);
        if (u) itemImages[k] = u;
      }
    }

    const updated = await patchIgPulledOrder(id, {
      itemCodes: Array.isArray(body.itemCodes)
        ? body.itemCodes.map((c) => c.trim().toUpperCase()).filter(Boolean)
        : undefined,
      itemImages,
      packingBlock: body.packingBlock,
      dismissed: typeof body.dismissed === "boolean" ? body.dismissed : undefined,
    });

    return NextResponse.json({ ok: true, order: updated, itemImages });
  } catch (err) {
    console.error("[Shipping Batch PATCH] Error:", err);
    return NextResponse.json(
      { ok: false, error: "อัปเดตออเดอร์ไม่สำเร็จ" },
      { status: 500 }
    );
  }
}

interface BatchPostOrderInput {
  id: string;
  orderNumber: number;
  source: "web" | "ig_dm";
  orderRef: string;
  customerName: string;
  phone: string;
  igHandle?: string;
  igDisplayName?: string;
  igScopedId?: string;
  itemCodes: string[];
  itemImages?: Record<string, string>;
  trackingNumber?: string;
  carrier?: string;
}

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      title?: string;
      count?: number;
      batchText?: string;
      orders?: BatchPostOrderInput[];
      includePhotos?: boolean;
      previewPhotosOnly?: boolean;
      notifyCustomers?: boolean;
      customDmBody?: string;
    };

    const title = String(body.title || "สรุปรอบจัดส่ง สภาพสุภาพ.สโตร์").trim();
    const orders: BatchPostOrderInput[] = Array.isArray(body.orders) ? body.orders : [];

    // Preview-only mode: generate Packing Sheet JPEGs and return data URLs for admin screen
    if (body.previewPhotosOnly) {
      const photoInputs: PackingPhotoOrderInput[] = orders.map((o) => ({
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        orderRef: o.orderRef,
        itemCodes: o.itemCodes || [],
        itemImages: o.itemImages,
      }));
      const { sheets, resolvedItems } = await generatePackingPhotoSheets(photoInputs, title);
      return NextResponse.json({
        ok: true,
        sheets: sheets.map((s) => ({
          pageIndex: s.pageIndex,
          totalPages: s.totalPages,
          caption: s.caption,
          matchedCount: s.matchedCount,
          missingCodes: s.missingCodes,
          dataUrl: `data:image/jpeg;base64,${s.buffer.toString("base64")}`,
        })),
        resolvedCount: resolvedItems.filter((r) => r.found).length,
        totalItems: resolvedItems.length,
      });
    }

    const batchText = String(body.batchText || "").trim();
    if (!batchText) {
      return NextResponse.json({ ok: false, error: "ยังไม่มีรายการออเดอร์ที่จะส่ง" }, { status: 400 });
    }

    const count = Math.max(1, Number(body.count || orders.length || 1));

    // 1. Send numbered text summary to Telegram
    const textRes = await sendTelegramBatchSummary({ title, count, batchText });
    if (!textRes.ok) {
      return NextResponse.json({ ok: false, error: textRes.error }, { status: 502 });
    }

    // 2. Optionally generate & send Garment Packing Sheet photos (#orderNumber + Lot Code!) to Telegram
    let photoSheetsSent = 0;
    let photoItemsMatched = 0;
    let photoError: string | undefined;
    if (body.includePhotos && orders.length > 0) {
      const photoInputs: PackingPhotoOrderInput[] = orders.map((o) => ({
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        orderRef: o.orderRef,
        itemCodes: o.itemCodes || [],
        itemImages: o.itemImages,
      }));
      const { sheets, resolvedItems } = await generatePackingPhotoSheets(photoInputs, title);
      photoItemsMatched = resolvedItems.filter((r) => r.found).length;
      if (sheets.length > 0) {
        const photoRes = await sendTelegramPackingPhotoSheets(sheets);
        photoSheetsSent = photoRes.sentCount;
        if (!photoRes.ok) photoError = photoRes.error;
      }
    }

    // 3. Optionally auto-send "จัดส่งให้แล้วครับ📮 ... LINE OPEN CHAT" to every customer's IG DM!
    const dmResults: Array<{
      entryId: string;
      customerName: string;
      igHandle?: string;
      sent: boolean;
      reason: string;
      messageText: string;
      error?: string;
    }> = [];

    if (body.notifyCustomers && orders.length > 0) {
      for (let i = 0; i < orders.length; i += 4) {
        const slice = orders.slice(i, i + 4);
        const batchRes = await Promise.all(
          slice.map(async (ord) => {
            const dm = await sendShippedNotificationToCustomerIgDm({
              phone: ord.phone,
              igHandle: ord.igHandle,
              igScopedId: ord.igScopedId,
              orderRef: ord.orderRef,
              itemCodes: ord.itemCodes,
              trackingNumber: ord.trackingNumber,
              carrier: ord.carrier,
              customBody: body.customDmBody,
            });
            await upsertShippingDispatch({
              entryId: ord.id,
              source: ord.source,
              orderRef: ord.orderRef,
              customerName: ord.customerName,
              phone: ord.phone,
              igHandle: dm.resolvedIgHandle || ord.igHandle,
              igDisplayName: ord.igDisplayName,
              igScopedId: dm.resolvedIgsid || ord.igScopedId,
              itemCodes: ord.itemCodes,
              trackingNumber: ord.trackingNumber,
              carrier: ord.carrier,
              igDmSent: dm.sent,
              igDmStatus: dm.reason,
              igDmError: dm.error,
              messageText: dm.messageText,
            }).catch(() => {});

            return {
              entryId: ord.id,
              customerName: ord.customerName,
              igHandle: dm.resolvedIgHandle || ord.igHandle,
              sent: dm.sent,
              reason: dm.reason,
              messageText: dm.messageText,
              error: dm.error,
            };
          })
        );
        dmResults.push(...batchRes);
      }
    }

    const dmSentCount = dmResults.filter((r) => r.sent).length;
    const msgParts = [`ส่งสรุปรอบจัดส่ง (${count} ออเดอร์) เข้ากลุ่ม Telegram แล้ว`];
    if (photoSheetsSent > 0) {
      msgParts.push(`แนบรูปสินค้า ${photoItemsMatched} ตัว (${photoSheetsSent} แผ่น)`);
    }
    if (body.notifyCustomers && dmResults.length > 0) {
      msgParts.push(`แจ้งแชท IG ลูกค้าแล้ว ${dmSentCount}/${dmResults.length} ราย`);
    }

    return NextResponse.json({
      ok: true,
      message: msgParts.join(" · "),
      photoSheetsSent,
      photoItemsMatched,
      photoError,
      dmResults,
    });
  } catch (err) {
    console.error("[Shipping Batch POST] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ส่งสรุปรอบจัดส่งไม่สำเร็จ" },
      { status: 500 }
    );
  }
}
