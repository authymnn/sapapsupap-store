import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { sendShippedNotificationToCustomerIgDm } from "@/lib/ig-customer-dm";
import {
  deleteShippingDispatch,
  listShippingDispatches,
  upsertShippingDispatch,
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

    for (let i = 0; i < orders.length; i += 4) {
      const slice = orders.slice(i, i + 4);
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

export async function DELETE(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const { searchParams } = new URL(req.url);
    const entryId = (searchParams.get("entryId") || "").trim();
    if (!entryId) {
      return NextResponse.json({ ok: false, error: "ไม่พบรหัสออเดอร์" }, { status: 400 });
    }
    await deleteShippingDispatch(entryId);
    return NextResponse.json({ ok: true, entryId });
  } catch (err) {
    console.error("[Shipping Confirm DELETE] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ย้ายกลับรอจัดส่งไม่สำเร็จ" },
      { status: 500 }
    );
  }
}
