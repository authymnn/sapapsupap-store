import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { sendWebOrderSummaryToCustomerIgDm } from "@/lib/ig-customer-dm";
import { sendTelegramTestMessage } from "@/lib/telegram";
import {
  countTotalCustomers,
  getStorageBackendInfo,
  getWebOrder,
  listCustomers,
  listWebOrders,
  removeWebStockLocksForOrder,
  saveWebOrder,
  setWebStockLocksForOrder,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const [orders, customers, totalCustomers] = await Promise.all([
      listWebOrders(80),
      listCustomers(200),
      countTotalCustomers(),
    ]);
    return NextResponse.json({
      ok: true,
      backend: getStorageBackendInfo(req.headers.get("x-vercel-oidc-token")),
      orders,
      customers,
      totalCustomers,
    });
  } catch (err) {
    console.error("[Admin Orders GET] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถโหลดรายการออเดอร์ได้" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      orderId?: string;
      action?: "confirm_sold" | "cancel_release";
    };

    const orderId = String(body.orderId || "").trim();
    const action = body.action;
    if (!orderId || (action !== "confirm_sold" && action !== "cancel_release")) {
      return NextResponse.json({ ok: false, error: "ข้อมูลคำขอไม่ถูกต้อง" }, { status: 400 });
    }

    const order = await getWebOrder(orderId);
    if (!order) {
      return NextResponse.json({ ok: false, error: "ไม่พบออเดอร์นี้ในระบบ" }, { status: 404 });
    }

    const nowIso = new Date().toISOString();

    if (action === "confirm_sold") {
      const updated = {
        ...order,
        status: "confirmed" as const,
        updatedAt: nowIso,
      };
      const [, , dmRes] = await Promise.all([
        saveWebOrder(updated),
        setWebStockLocksForOrder(
          order.items.map((it) => ({ id: it.id, code: it.code })),
          "sold",
          order.orderId,
          `ยืนยันขายแล้วผ่านเว็บ (#${order.orderId})`
        ),
        sendWebOrderSummaryToCustomerIgDm(updated, "confirmed"),
      ]);
      return NextResponse.json({
        ok: true,
        order: updated,
        igDmConfirmed: dmRes.sent,
      });
    }

    // cancel_release -> cancel order and release stock back to available on storefront
    const updated = {
      ...order,
      status: "cancelled" as const,
      updatedAt: nowIso,
    };
    await Promise.all([
      saveWebOrder(updated),
      removeWebStockLocksForOrder(order.orderId),
    ]);
    return NextResponse.json({ ok: true, order: updated });
  } catch (err) {
    console.error("[Admin Orders PATCH] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถอัปเดตสถานะออเดอร์ได้" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { action?: string };
  if (body.action === "test_telegram") {
    const result = await sendTelegramTestMessage();
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 502 });
    }
    return NextResponse.json({ ok: true, message: "ส่งข้อความทดสอบเข้ากลุ่ม Telegram แล้ว!" });
  }

  return NextResponse.json({ ok: false, error: "ไม่รองรับคำสั่งนี้" }, { status: 400 });
}
