import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { scanConfirmedIgDmOrdersForBatch } from "@/lib/ig-dm-importer";
import { sendTelegramBatchSummary } from "@/lib/telegram";
import { formatShopPackingLabel, listWebOrders } from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export interface ShippingBatchEntry {
  id: string;
  source: "web" | "ig_dm";
  orderRef: string;
  confirmedAt: string;
  customerName: string;
  phone: string;
  igHandle?: string;
  itemCodes: string[];
  grandTotal?: number;
  packingBlock: string;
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

    const [webOrders, igOrders] = await Promise.all([
      listWebOrders(100),
      includeIg ? scanConfirmedIgDmOrdersForBatch(hours) : Promise.resolve([]),
    ]);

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
      const dedupKey = `${o.customer.phone}:${[...codes].sort().join(",")}`;
      seenKeys.add(dedupKey);
      // Also mark phone+each code so the IG DM confirmation bubble we sent for this web order isn't double-counted
      for (const c of codes) seenKeys.add(`${o.customer.phone}:${c}`);

      entries.push({
        id: `web_${o.orderId}`,
        source: "web",
        orderRef: `#${o.orderId}`,
        confirmedAt: o.updatedAt || o.createdAt,
        customerName: o.customer.name,
        phone: o.customer.phone,
        igHandle: o.customer.igHandle?.replace(/^@/, "") || o.slip?.igDmConfirmedHandle,
        itemCodes: codes,
        grandTotal: o.grandTotal,
        packingBlock: formatShopPackingLabel(o),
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

      entries.push({
        id: ig.id,
        source: "ig_dm",
        orderRef: ig.igHandle ? `@${ig.igHandle}` : "แชท IG",
        confirmedAt: ig.confirmedAt,
        customerName: ig.customerName,
        phone: ig.phone,
        igHandle: ig.igHandle,
        itemCodes: codes,
        packingBlock: ig.packingBlock,
      });
    }

    entries.sort(
      (a, b) => new Date(b.confirmedAt).getTime() - new Date(a.confirmedAt).getTime()
    );

    return NextResponse.json({
      ok: true,
      hours,
      entries,
    });
  } catch (err) {
    console.error("[Shipping Batch GET] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถดึงรายการสรุปรอบจัดส่งได้" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      title?: string;
      count?: number;
      batchText?: string;
    };

    const batchText = String(body.batchText || "").trim();
    if (!batchText) {
      return NextResponse.json({ ok: false, error: "ยังไม่มีรายการออเดอร์ที่จะส่ง" }, { status: 400 });
    }

    const title = String(body.title || "สรุปรอบจัดส่ง สภาพสุภาพ.สโตร์").trim();
    const count = Math.max(1, Number(body.count || 1));

    const res = await sendTelegramBatchSummary({ title, count, batchText });
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.error }, { status: 502 });
    }

    return NextResponse.json({
      ok: true,
      message: `ส่งสรุปรอบจัดส่ง (${count} ออเดอร์) เข้ากลุ่ม Telegram แล้ว!`,
    });
  } catch (err) {
    console.error("[Shipping Batch POST] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ส่งสรุปรอบจัดส่งไม่สำเร็จ" },
      { status: 500 }
    );
  }
}
