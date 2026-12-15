import { revalidatePath, revalidateTag } from "next/cache";
import { sendTelegramExpiredOrderAlert } from "./telegram";
import {
  getWebOrder,
  listExpiredPendingOrders,
  PENDING_ORDER_TTL_MS,
  removeWebStockLocksForOrder,
  saveWebOrder,
  type WebOrderRecord,
} from "./web-orders";

let lastSweepAtMs = 0;
let activeSweepPromise: Promise<string[]> | null = null;
const SWEEP_THROTTLE_MS = 20_000;

function revalidateAfterExpiry(): void {
  try {
    revalidateTag("web-stock-locks");
    revalidatePath("/");
    revalidatePath("/admin");
    revalidatePath("/api/catalog");
  } catch {
    // safe outside request context
  }
}

async function expireSingleOrder(order: WebOrderRecord): Promise<boolean> {
  // Re-read fresh status to prevent double-cancelling / duplicate Telegram alerts in concurrent requests
  const fresh = await getWebOrder(order.orderId);
  if (!fresh || fresh.status !== "pending_payment") {
    return false;
  }

  const nowIso = new Date().toISOString();
  const timeoutTag = "[ยกเลิกอัตโนมัติ: เกิน 10 นาทีไม่แนบสลิป]";
  const nextNote = fresh.customer.note?.includes(timeoutTag)
    ? fresh.customer.note
    : `${timeoutTag} ${fresh.customer.note || ""}`.trim();

  const cancelledOrder: WebOrderRecord = {
    ...fresh,
    status: "cancelled",
    updatedAt: nowIso,
    customer: {
      ...fresh.customer,
      note: nextNote,
    },
  };

  // Persist cancelled status FIRST so any racing request immediately sees it's cancelled
  await saveWebOrder(cancelledOrder);
  await removeWebStockLocksForOrder(fresh.orderId);
  await sendTelegramExpiredOrderAlert(cancelledOrder).catch((err) => {
    console.warn("[OrderExpiry] Telegram alert failed:", err);
  });

  return true;
}

/**
 * Cancels any `pending_payment` web orders older than 10 minutes, unlocks their items on the web,
 * and notifies Admin on Telegram.
 */
export async function expireStalePendingOrders(options?: {
  force?: boolean;
  specificOrderId?: string;
}): Promise<{ expiredOrderIds: string[] }> {
  const now = Date.now();

  // If targeting a specific order ID (e.g. client 10:00 countdown reached 00:00)
  if (options?.specificOrderId) {
    const order = await getWebOrder(options.specificOrderId);
    if (order && order.status === "pending_payment") {
      const createdMs = new Date(order.createdAt).getTime();
      // Allow 5-second grace tolerance for client clock skew
      if (Number.isFinite(createdMs) && now - createdMs >= PENDING_ORDER_TTL_MS - 5000) {
        const didExpire = await expireSingleOrder(order);
        if (didExpire) {
          revalidateAfterExpiry();
          return { expiredOrderIds: [order.orderId] };
        }
      }
    }
  }

  if (!options?.force && now - lastSweepAtMs < SWEEP_THROTTLE_MS) {
    return { expiredOrderIds: [] };
  }

  if (activeSweepPromise) {
    const ids = await activeSweepPromise;
    return { expiredOrderIds: ids };
  }

  lastSweepAtMs = now;
  activeSweepPromise = (async () => {
    try {
      const staleOrders = await listExpiredPendingOrders(PENDING_ORDER_TTL_MS);
      if (staleOrders.length === 0) return [];

      const expiredIds: string[] = [];
      for (const ord of staleOrders) {
        try {
          const ok = await expireSingleOrder(ord);
          if (ok) expiredIds.push(ord.orderId);
        } catch (err) {
          console.warn(`[OrderExpiry] Failed expiring ${ord.orderId}:`, err);
        }
      }
      if (expiredIds.length > 0) {
        revalidateAfterExpiry();
      }
      return expiredIds;
    } catch (err) {
      console.warn("[OrderExpiry] Sweep error:", err);
      return [];
    } finally {
      activeSweepPromise = null;
    }
  })();

  const expiredOrderIds = await activeSweepPromise;
  return { expiredOrderIds };
}
