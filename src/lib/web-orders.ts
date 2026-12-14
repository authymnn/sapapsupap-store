import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { get as blobGet, list as blobList, put as blobPut } from "@vercel/blob";
import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";

export interface CustomerProfile {
  phone: string;
  name: string;
  address: string;
  igHandle?: string;
  orderCount: number;
  lastOrderAt: string;
  updatedAt: string;
}

export interface WebOrderItem {
  id: string;
  code: string;
  title: string;
  size: string;
  color?: string;
  price: number;
  imageUrl?: string;
  igPermalink: string;
}

export interface WebOrderSlipInfo {
  transRef: string;
  sendingBankCode: string;
  sendingBankName: string;
  verificationTier: "bank_api" | "local_mini_qr";
  bankApiProvider?: "easyslip" | "slipok";
  verifiedAmount?: number | null;
  receiverName?: string | null;
  slipDate?: string | null;
  submittedAt: string;
}

export type WebOrderStatus =
  | "pending_payment"
  | "paid_verified"
  | "paid_pending_review"
  | "confirmed"
  | "cancelled";

export interface WebOrderRecord {
  orderId: string;
  createdAt: string;
  updatedAt: string;
  status: WebOrderStatus;
  paymentMethod: "web_qr";
  customer: {
    phone: string;
    name: string;
    address: string;
    igHandle?: string;
    note?: string;
  };
  items: WebOrderItem[];
  subtotal: number;
  shippingFee: number;
  grandTotal: number;
  qrMode: "dynamic" | "original";
  slip?: WebOrderSlipInfo;
  telegramNotifiedAt?: string;
  telegramError?: string;
}

export interface UsedSlipRecord {
  slipKey: string;
  sendingBankCode: string;
  transRef: string;
  orderId: string;
  amount: number;
  usedAt: string;
}

export interface WebStockLock {
  productId: string;
  code: string;
  status: "reserved" | "sold";
  orderId: string;
  reason: string;
  lockedAt: string;
}

export type StorageBackendKind = "supabase" | "vercel-blob" | "local";

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const LOCAL_ROOT = IS_SERVERLESS
  ? path.join(os.tmpdir(), "sapapsupap-store", "web-commerce")
  : path.join(process.cwd(), "data", "web-commerce");

// In-memory warm caches (for local dev / resilient fallback)
const memCustomers = new Map<string, CustomerProfile>();
const memOrders = new Map<string, WebOrderRecord>();
const memUsedSlips = new Map<string, UsedSlipRecord>();
let memStockLocks: Record<string, WebStockLock> | null = null;

function getSupabaseConfig(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return { url, key };
}

function hasBlobStorage(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.BLOB_STORE_ID?.trim());
}

export function getStorageBackendInfo(): {
  kind: StorageBackendKind;
  label: string;
  hasTelegram: boolean;
  hasBankSlipApi: boolean;
  bankSlipProvider: "easyslip" | "slipok" | null;
} {
  const supa = getSupabaseConfig();
  const kind: StorageBackendKind = supa
    ? "supabase"
    : hasBlobStorage()
    ? "vercel-blob"
    : "local";
  const label =
    kind === "supabase"
      ? "Supabase Postgres (เชื่อมต่อแล้ว)"
      : kind === "vercel-blob"
      ? "Private Vercel Blob (เข้ารหัส · พร้อมใช้งาน)"
      : "Local Disk (โหมดทดสอบ)";

  const hasEasySlip = Boolean(process.env.EASYSLIP_API_KEY?.trim());
  const hasSlipOk = Boolean(
    process.env.SLIPOK_BRANCH_ID?.trim() && process.env.SLIPOK_API_KEY?.trim()
  );
  const bankSlipProvider = hasEasySlip ? "easyslip" : hasSlipOk ? "slipok" : null;

  return {
    kind,
    label,
    hasTelegram: Boolean(
      process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()
    ),
    hasBankSlipApi: Boolean(bankSlipProvider),
    bankSlipProvider,
  };
}

/**
 * Normalizes Thai mobile / phone number to strict 10-digit format (e.g. "0812345678").
 */
export function normalizeThaiPhone(raw: string): string | null {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("66") && digits.length === 11) {
    digits = "0" + digits.slice(2);
  }
  if (/^0\d{9}$/.test(digits)) {
    return digits;
  }
  return null;
}

export function generateWebOrderId(): string {
  const now = new Date();
  // Bangkok UTC+7 date prefix
  const bkk = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const yy = String(bkk.getUTCFullYear()).slice(-2);
  const mm = String(bkk.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(bkk.getUTCDate()).padStart(2, "0");
  const suffix = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `SP${yy}${mm}${dd}-${suffix}`;
}

export function makeSlipKey(sendingBankCode: string, transRef: string): string {
  const cleanBank = sendingBankCode.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12) || "UNK";
  const cleanRef = transRef.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return `${cleanBank}_${cleanRef}`;
}

// ==================== LOW-LEVEL STORAGE HELPERS ====================

async function supaFetch(
  subPath: string,
  init: RequestInit = {}
): Promise<Response | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  const headers = new Headers(init.headers);
  headers.set("apikey", cfg.key);
  headers.set("Authorization", `Bearer ${cfg.key}`);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${cfg.url}/rest/v1/${subPath}`, {
    ...init,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
}

async function readPrivateBlobJson<T>(pathname: string): Promise<T | null> {
  if (!hasBlobStorage()) return null;
  try {
    const res = await blobGet(pathname, { access: "private", useCache: false });
    if (res && res.statusCode === 200 && res.stream) {
      const text = await new Response(res.stream).text();
      return JSON.parse(text) as T;
    }
  } catch {
    // not found or transient error
  }
  return null;
}

async function writePrivateBlobJson(pathname: string, value: unknown): Promise<boolean> {
  if (!hasBlobStorage()) return false;
  try {
    await blobPut(pathname, JSON.stringify(value), {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: "application/json",
    });
    return true;
  } catch (err) {
    console.warn(`[WebOrders] Private blob write failed (${pathname}):`, err);
    return false;
  }
}

function readLocalJson<T>(relPath: string): T | null {
  try {
    const full = path.join(LOCAL_ROOT, relPath);
    if (!fs.existsSync(full)) return null;
    return JSON.parse(fs.readFileSync(full, "utf-8")) as T;
  } catch {
    return null;
  }
}

function writeLocalJson(relPath: string, value: unknown): void {
  try {
    const full = path.join(LOCAL_ROOT, relPath);
    const dir = path.dirname(full);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(full, JSON.stringify(value, null, 2), "utf-8");
  } catch {
    // ignore read-only fs errors
  }
}

// ==================== CUSTOMER PROFILES ====================

export async function getCustomerByPhone(rawPhone: string): Promise<CustomerProfile | null> {
  const phone = normalizeThaiPhone(rawPhone);
  if (!phone) return null;

  // 1. Supabase Postgres (if configured)
  if (getSupabaseConfig()) {
    try {
      const res = await supaFetch(
        `customers?phone=eq.${encodeURIComponent(phone)}&limit=1`
      );
      if (res?.ok) {
        const rows = (await res.json()) as Array<{
          phone: string;
          name: string;
          address: string;
          ig_handle?: string | null;
          order_count?: number;
          last_order_at?: string;
          updated_at?: string;
        }>;
        if (rows[0]) {
          const profile: CustomerProfile = {
            phone: rows[0].phone,
            name: rows[0].name,
            address: rows[0].address,
            igHandle: rows[0].ig_handle || undefined,
            orderCount: rows[0].order_count ?? 0,
            lastOrderAt: rows[0].last_order_at || new Date().toISOString(),
            updatedAt: rows[0].updated_at || new Date().toISOString(),
          };
          memCustomers.set(phone, profile);
          return profile;
        }
        return null;
      }
    } catch (err) {
      console.warn("[WebOrders] Supabase getCustomerByPhone error:", err);
    }
  }

  // 2. Private Vercel Blob
  const blobVal = await readPrivateBlobJson<CustomerProfile>(`customers/${phone}.json`);
  if (blobVal && blobVal.phone === phone) {
    memCustomers.set(phone, blobVal);
    return blobVal;
  }

  // 3. Memory / local fallback
  const mem = memCustomers.get(phone);
  if (mem) return mem;

  const local = readLocalJson<CustomerProfile>(`customers/${phone}.json`);
  if (local) {
    memCustomers.set(phone, local);
    return local;
  }
  return null;
}

export async function upsertCustomerProfile(input: {
  phone: string;
  name: string;
  address: string;
  igHandle?: string;
  incrementOrderCount?: boolean;
}): Promise<CustomerProfile> {
  const phone = normalizeThaiPhone(input.phone);
  if (!phone) {
    throw new Error("เบอร์โทรศัพท์ไม่ถูกต้อง");
  }
  const existing = await getCustomerByPhone(phone);
  const nowIso = new Date().toISOString();
  const profile: CustomerProfile = {
    phone,
    name: input.name.trim().slice(0, 120),
    address: input.address.trim().slice(0, 500),
    igHandle: input.igHandle?.trim().replace(/^@/, "").slice(0, 60) || existing?.igHandle,
    orderCount: (existing?.orderCount ?? 0) + (input.incrementOrderCount ? 1 : 0),
    lastOrderAt: input.incrementOrderCount ? nowIso : existing?.lastOrderAt || nowIso,
    updatedAt: nowIso,
  };

  memCustomers.set(phone, profile);

  if (getSupabaseConfig()) {
    try {
      await supaFetch("customers?on_conflict=phone", {
        method: "POST",
        headers: {
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify({
          phone: profile.phone,
          name: profile.name,
          address: profile.address,
          ig_handle: profile.igHandle ?? null,
          order_count: profile.orderCount,
          last_order_at: profile.lastOrderAt,
          updated_at: profile.updatedAt,
        }),
      });
      return profile;
    } catch (err) {
      console.warn("[WebOrders] Supabase upsertCustomerProfile fallback:", err);
    }
  }

  const savedBlob = await writePrivateBlobJson(`customers/${phone}.json`, profile);
  if (!savedBlob) {
    writeLocalJson(`customers/${phone}.json`, profile);
  }
  return profile;
}

export async function listCustomers(limit = 100): Promise<CustomerProfile[]> {
  if (getSupabaseConfig()) {
    try {
      const res = await supaFetch(
        `customers?select=*&order=updated_at.desc&limit=${Math.min(limit, 200)}`
      );
      if (res?.ok) {
        const rows = (await res.json()) as Array<{
          phone: string;
          name: string;
          address: string;
          ig_handle?: string | null;
          order_count?: number;
          last_order_at?: string;
          updated_at?: string;
        }>;
        return rows.map((r) => ({
          phone: r.phone,
          name: r.name,
          address: r.address,
          igHandle: r.ig_handle || undefined,
          orderCount: r.order_count ?? 0,
          lastOrderAt: r.last_order_at || r.updated_at || new Date().toISOString(),
          updatedAt: r.updated_at || new Date().toISOString(),
        }));
      }
    } catch (err) {
      console.warn("[WebOrders] Supabase listCustomers error:", err);
    }
  }

  if (hasBlobStorage()) {
    try {
      const listed = await blobList({ prefix: "customers/", limit: Math.min(limit, 150) });
      const results = await Promise.all(
        listed.blobs
          .filter((b) => b.pathname.endsWith(".json"))
          .map((b) => readPrivateBlobJson<CustomerProfile>(b.pathname))
      );
      return results
        .filter((c): c is CustomerProfile => Boolean(c && c.phone))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    } catch (err) {
      console.warn("[WebOrders] Blob listCustomers error:", err);
    }
  }

  return Array.from(memCustomers.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

// ==================== WEB ORDERS ====================

export async function saveWebOrder(order: WebOrderRecord): Promise<void> {
  memOrders.set(order.orderId, order);

  if (getSupabaseConfig()) {
    try {
      await supaFetch("web_orders?on_conflict=order_id", {
        method: "POST",
        headers: {
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify({
          order_id: order.orderId,
          status: order.status,
          payment_method: order.paymentMethod,
          customer_phone: order.customer.phone,
          customer: order.customer,
          items: order.items,
          subtotal: order.subtotal,
          shipping_fee: order.shippingFee,
          grand_total: order.grandTotal,
          qr_mode: order.qrMode,
          slip: order.slip ?? null,
          telegram_notified_at: order.telegramNotifiedAt ?? null,
          telegram_error: order.telegramError ?? null,
          created_at: order.createdAt,
          updated_at: order.updatedAt,
        }),
      });
      return;
    } catch (err) {
      console.warn("[WebOrders] Supabase saveWebOrder fallback:", err);
    }
  }

  const savedBlob = await writePrivateBlobJson(`web-orders/${order.orderId}.json`, order);
  if (!savedBlob) {
    writeLocalJson(`web-orders/${order.orderId}.json`, order);
  }
}

export async function getWebOrder(orderId: string): Promise<WebOrderRecord | null> {
  if (!/^SP\d{6}-[A-F0-9]{4,8}$/i.test(orderId)) return null;

  if (getSupabaseConfig()) {
    try {
      const res = await supaFetch(
        `web_orders?order_id=eq.${encodeURIComponent(orderId)}&limit=1`
      );
      if (res?.ok) {
        const rows = (await res.json()) as Array<{
          order_id: string;
          status: WebOrderStatus;
          payment_method: "web_qr";
          customer: WebOrderRecord["customer"];
          items: WebOrderItem[];
          subtotal: number;
          shipping_fee: number;
          grand_total: number;
          qr_mode: "dynamic" | "original";
          slip?: WebOrderSlipInfo | null;
          telegram_notified_at?: string | null;
          telegram_error?: string | null;
          created_at: string;
          updated_at: string;
        }>;
        const r = rows[0];
        if (!r) return null;
        const mapped: WebOrderRecord = {
          orderId: r.order_id,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          status: r.status,
          paymentMethod: r.payment_method || "web_qr",
          customer: r.customer,
          items: r.items,
          subtotal: r.subtotal,
          shippingFee: r.shipping_fee,
          grandTotal: r.grand_total,
          qrMode: r.qr_mode || "dynamic",
          slip: r.slip || undefined,
          telegramNotifiedAt: r.telegram_notified_at || undefined,
          telegramError: r.telegram_error || undefined,
        };
        memOrders.set(orderId, mapped);
        return mapped;
      }
    } catch (err) {
      console.warn("[WebOrders] Supabase getWebOrder error:", err);
    }
  }

  const blobVal = await readPrivateBlobJson<WebOrderRecord>(`web-orders/${orderId}.json`);
  if (blobVal && blobVal.orderId === orderId) {
    memOrders.set(orderId, blobVal);
    return blobVal;
  }

  const mem = memOrders.get(orderId);
  if (mem) return mem;

  const local = readLocalJson<WebOrderRecord>(`web-orders/${orderId}.json`);
  if (local) {
    memOrders.set(orderId, local);
    return local;
  }
  return null;
}

export async function listWebOrders(limit = 80): Promise<WebOrderRecord[]> {
  if (getSupabaseConfig()) {
    try {
      const res = await supaFetch(
        `web_orders?select=*&order=created_at.desc&limit=${Math.min(limit, 200)}`
      );
      if (res?.ok) {
        const rows = (await res.json()) as Array<{
          order_id: string;
          status: WebOrderStatus;
          payment_method: "web_qr";
          customer: WebOrderRecord["customer"];
          items: WebOrderItem[];
          subtotal: number;
          shipping_fee: number;
          grand_total: number;
          qr_mode: "dynamic" | "original";
          slip?: WebOrderSlipInfo | null;
          telegram_notified_at?: string | null;
          telegram_error?: string | null;
          created_at: string;
          updated_at: string;
        }>;
        return rows.map((r) => ({
          orderId: r.order_id,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          status: r.status,
          paymentMethod: r.payment_method || "web_qr",
          customer: r.customer,
          items: r.items,
          subtotal: r.subtotal,
          shippingFee: r.shipping_fee,
          grandTotal: r.grand_total,
          qrMode: r.qr_mode || "dynamic",
          slip: r.slip || undefined,
          telegramNotifiedAt: r.telegram_notified_at || undefined,
          telegramError: r.telegram_error || undefined,
        }));
      }
    } catch (err) {
      console.warn("[WebOrders] Supabase listWebOrders error:", err);
    }
  }

  if (hasBlobStorage()) {
    try {
      const listed = await blobList({ prefix: "web-orders/SP", limit: Math.min(limit, 120) });
      const sortedBlobs = [...listed.blobs].sort(
        (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
      );
      const results = await Promise.all(
        sortedBlobs
          .slice(0, limit)
          .filter((b) => b.pathname.endsWith(".json"))
          .map((b) => readPrivateBlobJson<WebOrderRecord>(b.pathname))
      );
      return results
        .filter((o): o is WebOrderRecord => Boolean(o && o.orderId))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } catch (err) {
      console.warn("[WebOrders] Blob listWebOrders error:", err);
    }
  }

  return Array.from(memOrders.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

// ==================== ANTI-DUPLICATE SLIP REGISTRY ====================

export async function getUsedSlip(
  sendingBankCode: string,
  transRef: string
): Promise<UsedSlipRecord | null> {
  const slipKey = makeSlipKey(sendingBankCode, transRef);

  if (getSupabaseConfig()) {
    try {
      const res = await supaFetch(
        `used_slips?slip_key=eq.${encodeURIComponent(slipKey)}&limit=1`
      );
      if (res?.ok) {
        const rows = (await res.json()) as Array<{
          slip_key: string;
          sending_bank_code: string;
          trans_ref: string;
          order_id: string;
          amount: number;
          used_at: string;
        }>;
        if (rows[0]) {
          return {
            slipKey: rows[0].slip_key,
            sendingBankCode: rows[0].sending_bank_code,
            transRef: rows[0].trans_ref,
            orderId: rows[0].order_id,
            amount: rows[0].amount,
            usedAt: rows[0].used_at,
          };
        }
        return null;
      }
    } catch {
      // fall through
    }
  }

  const blobVal = await readPrivateBlobJson<UsedSlipRecord>(`used-slips/${slipKey}.json`);
  if (blobVal) return blobVal;

  return memUsedSlips.get(slipKey) ?? readLocalJson<UsedSlipRecord>(`used-slips/${slipKey}.json`);
}

export async function markSlipUsed(record: UsedSlipRecord): Promise<void> {
  memUsedSlips.set(record.slipKey, record);

  if (getSupabaseConfig()) {
    try {
      await supaFetch("used_slips?on_conflict=slip_key", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          slip_key: record.slipKey,
          sending_bank_code: record.sendingBankCode,
          trans_ref: record.transRef,
          order_id: record.orderId,
          amount: record.amount,
          used_at: record.usedAt,
        }),
      });
      return;
    } catch {
      // fallback
    }
  }

  const ok = await writePrivateBlobJson(`used-slips/${record.slipKey}.json`, record);
  if (!ok) {
    writeLocalJson(`used-slips/${record.slipKey}.json`, record);
  }
}

// ==================== WEB STOCK LOCKS (PREVENT DOUBLE BUY) ====================

export async function getWebStockLocksLive(): Promise<Record<string, WebStockLock>> {
  if (getSupabaseConfig()) {
    try {
      const res = await supaFetch("web_stock_locks?select=*");
      if (res?.ok) {
        const rows = (await res.json()) as Array<{
          product_id: string;
          code: string;
          status: "reserved" | "sold";
          order_id: string;
          reason: string;
          locked_at: string;
        }>;
        const map: Record<string, WebStockLock> = {};
        for (const r of rows) {
          map[r.product_id] = {
            productId: r.product_id,
            code: r.code,
            status: r.status,
            orderId: r.order_id,
            reason: r.reason,
            lockedAt: r.locked_at,
          };
        }
        memStockLocks = map;
        return map;
      }
    } catch {
      // fall through
    }
  }

  const blobVal = await readPrivateBlobJson<Record<string, WebStockLock>>(
    "stock-locks/active.json"
  );
  if (blobVal && typeof blobVal === "object") {
    memStockLocks = blobVal;
    return blobVal;
  }

  if (memStockLocks) return memStockLocks;

  const local = readLocalJson<Record<string, WebStockLock>>("stock-locks/active.json");
  memStockLocks = local ?? {};
  return memStockLocks;
}

export const getCachedWebStockLocks = unstable_cache(
  async (): Promise<Record<string, WebStockLock>> => {
    return getWebStockLocksLive();
  },
  ["sapapsupap-web-stock-locks-v1"],
  {
    revalidate: 1800,
    tags: ["web-stock-locks"],
  }
);

function revalidateCatalogLocks(): void {
  try {
    revalidateTag("web-stock-locks");
    revalidatePath("/");
    revalidatePath("/api/catalog");
  } catch {
    // safe outside request context
  }
}

export async function setWebStockLocksForOrder(
  items: Array<{ id: string; code: string }>,
  status: "reserved" | "sold",
  orderId: string,
  reason: string
): Promise<void> {
  const nowIso = new Date().toISOString();

  if (getSupabaseConfig()) {
    try {
      await supaFetch("web_stock_locks?on_conflict=product_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(
          items.map((it) => ({
            product_id: it.id,
            code: it.code,
            status,
            order_id: orderId,
            reason,
            locked_at: nowIso,
          }))
        ),
      });
      revalidateCatalogLocks();
      return;
    } catch {
      // fallback to blob
    }
  }

  const current = await getWebStockLocksLive();
  const updated: Record<string, WebStockLock> = { ...current };
  for (const it of items) {
    updated[it.id] = {
      productId: it.id,
      code: it.code,
      status,
      orderId,
      reason,
      lockedAt: nowIso,
    };
  }
  memStockLocks = updated;
  const ok = await writePrivateBlobJson("stock-locks/active.json", updated);
  if (!ok) {
    writeLocalJson("stock-locks/active.json", updated);
  }
  revalidateCatalogLocks();
}

export async function removeWebStockLocksForOrder(orderId: string): Promise<void> {
  if (getSupabaseConfig()) {
    try {
      await supaFetch(`web_stock_locks?order_id=eq.${encodeURIComponent(orderId)}`, {
        method: "DELETE",
      });
      revalidateCatalogLocks();
      return;
    } catch {
      // fallback
    }
  }

  const current = await getWebStockLocksLive();
  const updated: Record<string, WebStockLock> = {};
  for (const [productId, lock] of Object.entries(current)) {
    if (lock.orderId !== orderId) {
      updated[productId] = lock;
    }
  }
  memStockLocks = updated;
  const ok = await writePrivateBlobJson("stock-locks/active.json", updated);
  if (!ok) {
    writeLocalJson("stock-locks/active.json", updated);
  }
  revalidateCatalogLocks();
}
