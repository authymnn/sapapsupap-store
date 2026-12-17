import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { sendShippedNotificationToCustomerIgDm } from "@/lib/ig-customer-dm";
import { scanConfirmedIgDmOrdersForBatch } from "@/lib/ig-dm-importer";
import { generatePackingPhotoSheets, type PackingPhotoOrderInput } from "@/lib/packing-sheet";
import { sendTelegramBatchSummary, sendTelegramPackingPhotoSheets } from "@/lib/telegram";
import {
  formatShopPackingLabel,
  getCachedCatalogFromDb,
  listShippingDispatches,
  listWebOrders,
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
  igScopedId?: string;
  itemCodes: string[];
  itemImages?: Record<string, string>;
  grandTotal?: number;
  packingBlock: string;
  dispatch?: ShippingDispatchRecord | null;
}

export async function GET(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const { searchParams } = new URL(req.url);
    const hours = Math.max(6, Math.min(Number(searchParams.get("hours") || 48), 168));
    const includeIg = searchParams.get("includeIg") !== "0";
    const includePending = searchParams.get("includePending") === "1";
    const cutoffMs = Date.now() - hours * 60 * 60 * 1000;

    const [webOrders, igOrders, dispatches, supaCatalog] = await Promise.all([
      listWebOrders(100),
      includeIg ? scanConfirmedIgDmOrdersForBatch(hours) : Promise.resolve([]),
      listShippingDispatches(300).catch(() => [] as ShippingDispatchRecord[]),
      getCachedCatalogFromDb().catch(() => null),
    ]);

    const dispatchById = new Map<string, ShippingDispatchRecord>();
    for (const d of dispatches) {
      dispatchById.set(d.entryId, d);
    }

    const catalogImageByCode = new Map<string, string>();
    for (const p of supaCatalog?.products ?? []) {
      const k = p.code.trim().toUpperCase().replace(/\s+/g, " ");
      if (!catalogImageByCode.has(k) && p.imageUrl) {
        catalogImageByCode.set(k, p.imageUrl);
      }
    }

    const entries: ShippingBatchEntry[] = [];
    const seenKeys = new Set<string>();

    // 1. Confirmed (and optionally pending) Web Orders within timeframe
    for (const o of webOrders) {
      const isPending =
        o.status === "paid_pending_review" ||
        o.status === "paid_verified" ||
        o.status === "pending_payment";
      if (o.status !== "confirmed" && !(includePending && isPending)) continue;
      const ts = new Date(o.updatedAt || o.createdAt).getTime();
      if (ts < cutoffMs) continue;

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
        dispatch: dispatchById.get(entryId) ?? null,
      });
    }

    // 2. Confirmed IG DM Orders within timeframe (deduplicated against Web Orders)
    for (const ig of igOrders) {
      const codes = ig.itemCodes.map((c) => c.toUpperCase());
      const exactKey = `${ig.phone}:${[...codes].sort().join(",")}`;
      const overlapsWeb =
        seenKeys.has(exactKey) ||
        (codes.length > 0 && codes.every((c) => seenKeys.has(`${ig.phone}:${c}`)));
      if (overlapsWeb) continue;

      const itemImages: Record<string, string> = {};
      for (const c of codes) {
        const url = catalogImageByCode.get(c);
        if (url) itemImages[c] = url;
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
        igScopedId: ig.igScopedId,
        itemCodes: codes,
        itemImages,
        packingBlock: ig.packingBlock,
        dispatch: dispatchById.get(ig.id) ?? null,
      });
    }

    entries.sort(
      (a, b) => new Date(b.confirmedAt).getTime() - new Date(a.confirmedAt).getTime()
    );

    return NextResponse.json({
      ok: true,
      hours,
      entries,
      dispatches,
    });
  } catch (err) {
    console.error("[Shipping Batch GET] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถดึงรายการสรุปรอบจัดส่งได้" },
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
