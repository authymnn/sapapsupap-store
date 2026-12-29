import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { sendShippedNotificationToCustomerIgDm } from "@/lib/ig-customer-dm";
import {
  deleteShippingDispatch,
  listShippingDispatches,
  markDispatchDeliveryStatus,
  upsertShippingDispatch,
  type DeliveryLifecycleStatus,
  type ShippingDispatchRecord,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export interface ConfirmShipOrderPayload {
  entryId: string;
  source: "web" | "ig_dm";
  orderRef: string;
  customerName: string;
  phone: string;
  igHandle?: string;
  igDisplayName?: string;
  igScopedId?: string;
  itemCodes: string[];
  trackingNumber?: string;
  carrier?: string;
}

export async function GET() {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const dispatches = await listShippingDispatches(300);
    return NextResponse.json({ ok: true, dispatches });
  } catch (err) {
    console.error("[Shipping Confirm GET] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถโหลดประวัติการจัดส่งได้" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => null)) as {
      orders?: ConfirmShipOrderPayload[];
      sendIgDm?: boolean;
      customDmBody?: string;
    } | null;

    const orders = Array.isArray(body?.orders) ? body.orders : [];
    if (orders.length === 0) {
      return NextResponse.json(
        { ok: false, error: "กรุณาเลือกอย่างน้อย 1 ออเดอร์ที่จะยืนยันจัดส่ง" },
        { status: 400 }
      );
    }

    const sendIgDm = body?.sendIgDm !== false;
    const customDmBody = typeof body?.customDmBody === "string" ? body.customDmBody : undefined;

    const results: Array<{
      entryId: string;
      customerName: string;
      igHandle?: string;
      trackingNumber?: string;
      sent: boolean;
      reason: string;
      messageText: string;
      error?: string;
      dispatch: ShippingDispatchRecord | null;
    }> = [];

    for (let i = 0; i < orders.length; i += 2) {
      if (i > 0 && sendIgDm) {
        // Gentle spacing between IG DM batches so bulk shipping alerts stay Human-Safe
        await new Promise((resolve) => setTimeout(resolve, 850));
      }
      const slice = orders.slice(i, i + 2);
      const part = await Promise.all(
        slice.map(async (ord) => {
          let sent = false;
          let reason = "skipped";
          let resolvedIgHandle = ord.igHandle?.replace(/^@/, "");
          let resolvedIgsid = ord.igScopedId;
          let messageText = "";
          let error: string | undefined;

          if (sendIgDm) {
            const dm = await sendShippedNotificationToCustomerIgDm({
              phone: ord.phone,
              igHandle: ord.igHandle,
              igScopedId: ord.igScopedId,
              orderRef: ord.orderRef,
              itemCodes: ord.itemCodes,
              trackingNumber: ord.trackingNumber,
              carrier: ord.carrier,
              customBody: customDmBody,
            });
            sent = dm.sent;
            reason = dm.reason;
            resolvedIgHandle = dm.resolvedIgHandle || resolvedIgHandle;
            resolvedIgsid = dm.resolvedIgsid || resolvedIgsid;
            messageText = dm.messageText;
            error = dm.error;
          }

          const dispatch = await upsertShippingDispatch({
            entryId: ord.entryId,
            source: ord.source,
            orderRef: ord.orderRef,
            customerName: ord.customerName,
            phone: ord.phone,
            igHandle: resolvedIgHandle,
            igDisplayName: ord.igDisplayName?.trim() || undefined,
            igScopedId: resolvedIgsid,
            itemCodes: ord.itemCodes || [],
            trackingNumber: ord.trackingNumber?.trim() || undefined,
            carrier: ord.carrier?.trim() || undefined,
            igDmSent: sent,
            igDmStatus: reason,
            igDmError: error,
            messageText,
          });

          return {
            entryId: ord.entryId,
            customerName: ord.customerName,
            igHandle: resolvedIgHandle,
            trackingNumber: ord.trackingNumber?.trim() || undefined,
            sent,
            reason,
            messageText,
            error,
            dispatch,
          };
        })
      );
      results.push(...part);
    }

    const sentCount = results.filter((r) => r.sent).length;
    const failedCount = results.filter((r) => !r.sent && sendIgDm).length;

    return NextResponse.json({
      ok: true,
      total: results.length,
      sentCount,
      failedCount,
      results,
    });
  } catch (err) {
    console.error("[Shipping Confirm POST] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ยืนยันการจัดส่งไม่สำเร็จ" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => null)) as {
      entryIds?: string[];
      entryId?: string;
      markManualSent?: boolean;
      deliveryStatus?: DeliveryLifecycleStatus;
      receivedNote?: string;
    } | null;

    const ids = Array.isArray(body?.entryIds)
      ? body.entryIds.map((x) => String(x || "").trim()).filter(Boolean)
      : body?.entryId
      ? [String(body.entryId).trim()]
      : [];

    if (ids.length === 0) {
      return NextResponse.json(
        { ok: false, error: "กรุณาระบุรายการที่ต้องการอัปเดตสถานะ" },
        { status: 400 }
      );
    }

    // Mode A: Update delivery lifecycle status ("in_transit" | "received" | "completed")
    if (
      body?.deliveryStatus &&
      ["in_transit", "received", "completed"].includes(body.deliveryStatus)
    ) {
      const updated: ShippingDispatchRecord[] = [];
      for (const id of ids) {
        const saved = await markDispatchDeliveryStatus({
          entryId: id,
          deliveryStatus: body.deliveryStatus,
          receivedNote:
            body.receivedNote ??
            (body.deliveryStatus === "received"
              ? "แอดมินติ๊กลูกค้ารับสินค้าแล้ว"
              : body.deliveryStatus === "completed"
              ? "แอดมินปิดงานเรียบร้อยแล้ว"
              : undefined),
        });
        if (saved) updated.push(saved);
      }
      return NextResponse.json({
        ok: true,
        updatedCount: updated.length,
        dispatches: updated,
      });
    }

    // Mode B: Mark manual IG DM sent
    const markSent = body?.markManualSent !== false;
    const existing = await listShippingDispatches(500);
    const byId = new Map(existing.map((d) => [d.entryId, d]));

    const updated: ShippingDispatchRecord[] = [];
    for (const id of ids) {
      const cur = byId.get(id);
      if (!cur) continue;
      const saved = await upsertShippingDispatch({
        entryId: cur.entryId,
        source: cur.source,
        orderRef: cur.orderRef,
        customerName: cur.customerName,
        phone: cur.phone,
        igHandle: cur.igHandle,
        igDisplayName: cur.igDisplayName,
        igScopedId: cur.igScopedId,
        itemCodes: cur.itemCodes || [],
        trackingNumber: cur.trackingNumber,
        carrier: cur.carrier,
        igDmSent: markSent,
        igDmStatus: markSent ? "manual_sent" : "pending",
        igDmError: markSent ? "" : cur.igDmError || "",
        messageText: cur.messageText,
        shippedAt: cur.shippedAt,
      });
      if (saved) updated.push(saved);
    }

    return NextResponse.json({
      ok: true,
      updatedCount: updated.length,
      dispatches: updated,
    });
  } catch (err) {
    console.error("[Shipping Confirm PATCH] Error:", err);
    return NextResponse.json(
      { ok: false, error: "อัปเดตสถานะไม่สำเร็จ" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const { searchParams } = new URL(req.url);
    const entryId = (searchParams.get("entryId") || "").trim();
    if (!entryId) {
      return NextResponse.json({ ok: false, error: "ไม่พบรหัสออเดอร์" }, { status: 400 });
    }
    const deleted = await deleteShippingDispatch(entryId);
    if (!deleted) {
      return NextResponse.json(
        { ok: false, error: "ลบสถานะจัดส่งในฐานข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง" },
        { status: 500 }
      );
    }
    return NextResponse.json({ ok: true, entryId });
  } catch (err) {
    console.error("[Shipping Confirm DELETE] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ย้ายกลับรอจัดส่งไม่สำเร็จ" },
      { status: 500 }
    );
  }
}
