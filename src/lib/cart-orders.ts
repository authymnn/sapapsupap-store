import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { get as blobGet, put as blobPut } from "@vercel/blob";

export interface CartOrderItem {
  id: string;
  code: string;
  title: string;
  size: string;
  color?: string;
  price: number | null;
  igPermalink: string;
}

export interface StoredCartOrder {
  ref: string;
  createdAt: string;
  items: CartOrderItem[];
  subtotal: number;
  shippingFee: number;
  grandTotal: number;
  dispatchedSenders?: string[];
}

export interface WebhookLogEntry {
  at: string;
  type: "referral" | "postback" | "message" | "comment" | "dm_order" | "error";
  ref?: string;
  senderId?: string;
  ok: boolean;
  detail: string;
}

const FLAT_SHIPPING_FEE = 40;
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const LOCAL_ORDER_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), "sapapsupap-store", "orders")
  : path.join(process.cwd(), "data", "orders");

const memoryOrders = new Map<string, StoredCartOrder>();
const recentWebhookLogs: WebhookLogEntry[] = [];

function hasBlobStorage(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.BLOB_STORE_ID?.trim());
}

export function isValidCartRef(ref: string): boolean {
  return /^cart_[a-z0-9]{6,16}$/i.test(ref);
}

export function recordWebhookLog(entry: WebhookLogEntry): void {
  recentWebhookLogs.unshift(entry);
  if (recentWebhookLogs.length > 25) {
    recentWebhookLogs.length = 25;
  }
}

export function getRecentWebhookLogs(): WebhookLogEntry[] {
  return [...recentWebhookLogs];
}

export async function createStoredCartOrder(
  rawItems: CartOrderItem[]
): Promise<StoredCartOrder> {
  const cleanItems = rawItems.slice(0, 30).map((it) => ({
    id: String(it.id || "").slice(0, 80),
    code: String(it.code || "ITEM").slice(0, 32),
    title: String(it.title || "สินค้า").slice(0, 90),
    size: String(it.size || "-").slice(0, 48),
    color: it.color ? String(it.color).slice(0, 32) : undefined,
    price: typeof it.price === "number" && Number.isFinite(it.price) ? it.price : null,
    igPermalink: String(it.igPermalink || "").slice(0, 260),
  }));

  const subtotal = cleanItems.reduce((sum, it) => sum + (it.price ?? 0), 0);
  const ref = `cart_${crypto.randomBytes(5).toString("hex")}`;

  const order: StoredCartOrder = {
    ref,
    createdAt: new Date().toISOString(),
    items: cleanItems,
    subtotal,
    shippingFee: FLAT_SHIPPING_FEE,
    grandTotal: subtotal > 0 ? subtotal + FLAT_SHIPPING_FEE : 0,
    dispatchedSenders: [],
  };

  await saveStoredCartOrder(order);
  return order;
}

export async function saveStoredCartOrder(order: StoredCartOrder): Promise<void> {
  memoryOrders.set(order.ref, order);

  if (hasBlobStorage()) {
    try {
      await blobPut(`orders/${order.ref}.json`, JSON.stringify(order), {
        access: "private",
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: "application/json",
      });
      return;
    } catch (err) {
      console.warn("[CartOrder] Private blob write fallback:", err);
    }
  }

  try {
    if (!fs.existsSync(LOCAL_ORDER_DIR)) {
      fs.mkdirSync(LOCAL_ORDER_DIR, { recursive: true });
    }
    fs.writeFileSync(
      path.join(LOCAL_ORDER_DIR, `${order.ref}.json`),
      JSON.stringify(order),
      "utf-8"
    );
  } catch {
    // keep in-memory fallback
  }
}

export async function getStoredCartOrder(ref: string): Promise<StoredCartOrder | null> {
  if (!isValidCartRef(ref)) return null;

  if (hasBlobStorage()) {
    try {
      const res = await blobGet(`orders/${ref}.json`, {
        access: "private",
        useCache: false,
      });
      if (res && res.statusCode === 200 && res.stream) {
        const text = await new Response(res.stream).text();
        const parsed = JSON.parse(text) as StoredCartOrder;
        if (parsed && parsed.ref === ref && Array.isArray(parsed.items)) {
          memoryOrders.set(ref, parsed);
          return parsed;
        }
      }
    } catch {
      // fall through to memory/local
    }
  }

  const mem = memoryOrders.get(ref);
  if (mem) return mem;

  try {
    const filePath = path.join(LOCAL_ORDER_DIR, `${ref}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as StoredCartOrder;
      memoryOrders.set(ref, parsed);
      return parsed;
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * Formats an order into 1 or more Instagram DM messages (each strictly <= 950 chars
 * so Meta Send API's 1,000-character limit never rejects large multi-item carts!).
 */
export function formatOrderForIgDm(order: StoredCartOrder): string[] {
  const header = `🛍️ ได้รับรายการจากตะกร้าเว็บ สภาพสุภาพ.สโตร์ แล้วครับ (${order.items.length} ชิ้น)\n`;
  const hasUnpriced = order.items.some((i) => i.price === null);
  const footer =
    order.subtotal > 0
      ? hasUnpriced
        ? `\n💰 ยอดสินค้าที่มีราคา: ฿${order.subtotal.toLocaleString()} (+ค่าส่งเหมา ${order.shippingFee}฿)\n⏳ รอแอดมินเช็กสต็อกและสรุปยอดโอนให้สักครู่นะครับ 🙏`
        : `\n💰 รวมสินค้า ${order.items.length} ชิ้น: ฿${order.subtotal.toLocaleString()} (+ค่าส่งเหมา ${order.shippingFee}฿ = ฿${order.grandTotal.toLocaleString()})\n⏳ รอแอดมินเช็กสต็อกและสรุปยอดโอนให้สักครู่นะครับ 🙏`
      : `\n⏳ รอแอดมินเช็กสต็อกและแจ้งราคาให้สักครู่นะครับ 🙏`;

  const blocks = order.items.map((item, idx) => {
    const priceStr = item.price ? ` · ฿${item.price.toLocaleString()}` : "";
    return `${idx + 1}. [${item.code}] ${item.title} (${item.size}${priceStr})\n${item.igPermalink}`;
  });

  const fullSingle = `${header}\n${blocks.join("\n\n")}${footer}`;
  if (fullSingle.length <= 950) {
    return [fullSingle];
  }

  // Split cleanly across multiple messages if > 950 chars
  const chunks: string[] = [];
  let current = header;
  for (const block of blocks) {
    if ((current + "\n\n" + block).length > 900) {
      chunks.push(current.trim());
      current = block;
    } else {
      current += `\n\n${block}`;
    }
  }
  if ((current + footer).length <= 950) {
    chunks.push((current + footer).trim());
  } else {
    chunks.push(current.trim());
    chunks.push(footer.trim());
  }
  return chunks;
}
