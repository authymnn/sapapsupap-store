import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { deleteIgBotComments, postIgBotSoldComments } from "@/lib/ig-comment-bot";
import { sendWebOrderSummaryToCustomerIgDm } from "@/lib/ig-customer-dm";
import { expireStalePendingOrders } from "@/lib/order-expiry";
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
  type WebOrderRecord,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function revalidateStorefrontCatalog(): void {
  try {
    revalidateTag("ig-catalog");
    revalidateTag("web-stock-locks");
    revalidatePath("/");
    revalidatePath("/api/catalog");
  } catch {
    // safe outside request context
  }
}

export async function GET(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    // Always release any stale 10-minute pending_payment orders before loading Admin Orders
    await expireStalePendingOrders({ force: true }).catch(() => {});

    const [orders, customers, totalCustomers] = await Promise.all([
      listWebOrders(100),
      listCustomers(4000),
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
      action?: "confirm_sold" | "cancel_release" | "resend_ig_dm";
    };

    const orderId = String(body.orderId || "").trim();
    const action = body.action;
    if (
      !orderId ||
      (action !== "confirm_sold" && action !== "cancel_release" && action !== "resend_ig_dm")
    ) {
      return NextResponse.json({ ok: false, error: "ข้อมูลคำขอไม่ถูกต้อง" }, { status: 400 });
    }

    const order = await getWebOrder(orderId);
    if (!order) {
      return NextResponse.json({ ok: false, error: "ไม่พบออเดอร์นี้ในระบบ" }, { status: 404 });
    }

    const nowIso = new Date().toISOString();

    if (action === "resend_ig_dm") {
      const dmMode = order.status === "confirmed" ? "confirmed" : "pending_review";
      const dmRes = await sendWebOrderSummaryToCustomerIgDm(order, dmMode);
      const updated: WebOrderRecord = {
        ...order,
        updatedAt: nowIso,
        ...(order.slip
          ? {
              slip: {
                ...order.slip,
                ...(dmRes.sent ? { igDmConfirmedAt: nowIso } : {}),
                ...(dmRes.resolvedIgHandle ? { igDmConfirmedHandle: dmRes.resolvedIgHandle } : {}),
                igDmLastReason: dmRes.reason,
              },
            }
          : {}),
      };
      await saveWebOrder(updated);
      return NextResponse.json({
        ok: true,
        order: updated,
        igDmConfirmed: dmRes.sent,
        igDmReason: dmRes.reason,
        igDmHandle: dmRes.resolvedIgHandle,
        igDmError: dmRes.error,
      });
    }

    if (action === "confirm_sold") {
      const existingSold = order.slip?.igBotSoldComments ?? [];

      // 1. Delete old "🤖 ติดจองแล้ว" comment(s) on IG first so post stays clean
      const deleteRes = await deleteIgBotComments(
        order.slip?.igBotComments,
        existingSold.length === 0 ? order.items : undefined,
        order.orderId
      );

      // 2. Post "🤖 ❌SOLD❌ (#orderId)" on each item's IG post (skip if already posted)
      const alreadySoldCodes = new Set(existingSold.map((c) => c.code));
      const itemsToPostSold = order.items.filter((it) => !alreadySoldCodes.has(it.code));
      const soldRes =
        itemsToPostSold.length > 0
          ? await postIgBotSoldComments(itemsToPostSold, order.orderId)
          : { posted: [], errors: [] };
      const mergedSoldComments = [...existingSold, ...soldRes.posted];

      // 3. Send exact shop-style confirmation + packing block to customer's IG DM (resolves by @igHandle + live inbox!)
      const dmRes = await sendWebOrderSummaryToCustomerIgDm(
        { ...order, status: "confirmed", updatedAt: nowIso },
        "confirmed"
      );

      const updated: WebOrderRecord = {
        ...order,
        status: "confirmed",
        updatedAt: nowIso,
        ...(order.slip
          ? {
              slip: {
                ...order.slip,
                igBotCommentsDeletedAt:
                  deleteRes.deleted.length > 0 || deleteRes.alreadyGone.length > 0
                    ? nowIso
                    : order.slip.igBotCommentsDeletedAt,
                igBotSoldComments: mergedSoldComments.length > 0 ? mergedSoldComments : undefined,
                igBotSoldCommentErrors: soldRes.errors.length > 0 ? soldRes.errors : undefined,
                ...(dmRes.sent ? { igDmConfirmedAt: nowIso } : {}),
                ...(dmRes.resolvedIgHandle ? { igDmConfirmedHandle: dmRes.resolvedIgHandle } : {}),
                igDmLastReason: dmRes.reason,
              },
            }
          : {}),
      };

      await Promise.all([
        saveWebOrder(updated),
        setWebStockLocksForOrder(
          order.items.map((it) => ({ id: it.id, code: it.code })),
          "sold",
          order.orderId,
          `🤖 ❌SOLD❌ (#${order.orderId})`
        ),
      ]);
      revalidateStorefrontCatalog();

      return NextResponse.json({
        ok: true,
        order: updated,
        igDmConfirmed: dmRes.sent,
        igDmReason: dmRes.reason,
        igDmHandle: dmRes.resolvedIgHandle,
        igDmError: dmRes.error,
        igBotDeletedCount: deleteRes.deleted.length,
        igBotSoldPostedCodes: soldRes.posted.map((p) => p.code),
        igBotErrors: [...deleteRes.errors, ...soldRes.errors],
      });
    }

    // cancel_release -> delete bot IG comment(s), cancel order, release web stock & refresh catalog
    const allStoredBotComments = [
      ...(order.slip?.igBotComments ?? []),
      ...(order.slip?.igBotSoldComments ?? []),
    ];
    const deleteRes = await deleteIgBotComments(
      allStoredBotComments,
      order.items,
      order.orderId
    );

    const updated: WebOrderRecord = {
      ...order,
      status: "cancelled",
      updatedAt: nowIso,
      ...(order.slip
        ? {
            slip: {
              ...order.slip,
              igBotCommentsDeletedAt:
                deleteRes.errors.length === 0 ? nowIso : order.slip.igBotCommentsDeletedAt,
              igBotSoldComments:
                deleteRes.errors.length === 0 ? undefined : order.slip.igBotSoldComments,
            },
          }
        : {}),
    };
    await Promise.all([
      saveWebOrder(updated),
      removeWebStockLocksForOrder(order.orderId),
    ]);
    revalidateStorefrontCatalog();

    return NextResponse.json({
      ok: true,
      order: updated,
      igBotDeletedCount: deleteRes.deleted.length,
      igBotAlreadyGoneCount: deleteRes.alreadyGone.length,
      igBotErrors: deleteRes.errors,
    });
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
