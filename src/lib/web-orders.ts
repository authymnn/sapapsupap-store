import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { get as blobGet, list as blobList, put as blobPut } from "@vercel/blob";
import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";
import sharp from "sharp";
import type { ProductRecord } from "./types";

export const PENDING_ORDER_TTL_MS = 10 * 60 * 1000; // 10 minutes hold while waiting for slip

export interface CustomerIgOrderSession {
  codes: string[];
  confirmedAt: string;
  snippet: string;
  amount?: number;
}

export interface CustomerProfile {
  phone: string;
  name: string;
  address: string;
  postalCode?: string;
  igHandle?: string;
  igDisplayName?: string;
  igScopedId?: string;
  source?: "web" | "ig_dm";
  orderCount: number;
  itemCount: number;
  igItemCodes?: string[];
  igOrderHistory?: CustomerIgOrderSession[];
  igTotalSpent?: number;
  webTotalSpent?: number;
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
  verificationTier: "bank_api" | "ai_vision" | "local_mini_qr";
  bankApiProvider?: "easyslip" | "slipok";
  verifiedAmount?: number | null;
  receiverName?: string | null;
  slipDate?: string | null;
  submittedAt: string;
  aiProvider?: string;
  aiModel?: string;
  aiSenderName?: string | null;
  aiSummaryTh?: string | null;
  igBotComments?: Array<{ code: string; igPostId: string; commentId: string }>;
  igBotCommentErrors?: Array<{ code: string; error: string }>;
  igBotSoldComments?: Array<{ code: string; igPostId: string; commentId: string }>;
  igBotSoldCommentErrors?: Array<{ code: string; error: string }>;
  igBotCommentsDeletedAt?: string;
  igDmConfirmedAt?: string;
  igDmConfirmedHandle?: string;
  igDmLastReason?: string;
  hasSlipImage?: boolean;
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
    postalCode?: string;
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

interface SupabaseConfig {
  url: string;
  mode: "service_role" | "rpc_bridge";
  serviceRoleKey?: string;
  publishableKey?: string;
  bridgeSecret?: string;
}

interface RawCustomerRow {
  phone: string;
  name: string;
  address: string;
  postal_code?: string | null;
  ig_handle?: string | null;
  ig_display_name?: string | null;
  ig_scoped_id?: string | null;
  source?: "web" | "ig_dm" | null;
  order_count?: number;
  item_count?: number;
  ig_item_codes?: string[] | null;
  ig_order_history?: CustomerIgOrderSession[] | null;
  ig_total_spent?: number | null;
  web_total_spent?: number | null;
  last_order_at?: string;
  updated_at?: string;
}

interface RawOrderRow {
  order_id: string;
  status: WebOrderStatus;
  payment_method?: "web_qr";
  customer: WebOrderRecord["customer"];
  items: WebOrderItem[];
  subtotal: number;
  shipping_fee: number;
  grand_total: number;
  qr_mode?: "dynamic" | "original";
  slip?: WebOrderSlipInfo | null;
  telegram_notified_at?: string | null;
  telegram_error?: string | null;
  created_at: string;
  updated_at: string;
}

interface RawUsedSlipRow {
  slip_key: string;
  sending_bank_code: string;
  trans_ref: string;
  order_id: string;
  amount: number;
  used_at: string;
}

interface RawStockLockRow {
  product_id: string;
  code: string;
  status: "reserved" | "sold";
  order_id: string;
  reason: string;
  locked_at: string;
}

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const LOCAL_ROOT = IS_SERVERLESS
  ? path.join(os.tmpdir(), "sapapsupap-store", "web-commerce")
  : path.join(process.cwd(), "data", "web-commerce");

// In-memory warm caches (for local dev / resilient fallback)
const memCustomers = new Map<string, CustomerProfile>();
const memOrders = new Map<string, WebOrderRecord>();
const memUsedSlips = new Map<string, UsedSlipRecord>();
let memStockLocks: Record<string, WebStockLock> | null = null;

function getSupabaseConfig(): SupabaseConfig | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  if (!url) return null;

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceRoleKey) {
    return { url, mode: "service_role", serviceRoleKey };
  }

  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  const bridgeSecret = process.env.SUPABASE_BRIDGE_SECRET?.trim();
  if (publishableKey && bridgeSecret) {
    return { url, mode: "rpc_bridge", publishableKey, bridgeSecret };
  }

  return null;
}

function hasBlobStorage(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.BLOB_STORE_ID?.trim());
}

export function getStorageBackendInfo(oidcToken?: string | null): {
  kind: StorageBackendKind;
  label: string;
  hasTelegram: boolean;
  hasBankSlipApi: boolean;
  bankSlipProvider: "easyslip" | "slipok" | null;
  hasAiVision: boolean;
  aiVisionProvider: string | null;
} {
  const supa = getSupabaseConfig();
  const kind: StorageBackendKind = supa
    ? "supabase"
    : hasBlobStorage()
    ? "vercel-blob"
    : "local";
  const label =
    kind === "supabase"
      ? "Supabase Postgres (สิงคโปร์ · เชื่อมต่อแล้ว)"
      : kind === "vercel-blob"
      ? "Private Vercel Blob (เข้ารหัส · พร้อมใช้งาน)"
      : "Local Disk (โหมดทดสอบ)";

  const hasEasySlip = Boolean(process.env.EASYSLIP_API_KEY?.trim());
  const hasSlipOk = Boolean(
    process.env.SLIPOK_BRANCH_ID?.trim() && process.env.SLIPOK_API_KEY?.trim()
  );
  const bankSlipProvider = hasEasySlip ? "easyslip" : hasSlipOk ? "slipok" : null;

  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasGateway = Boolean(
    process.env.AI_GATEWAY_API_KEY?.trim() ||
      oidcToken?.trim() ||
      process.env.VERCEL_OIDC_TOKEN?.trim()
  );
  const hasAiVision = hasGemini || hasGateway;
  const aiVisionProvider = hasGemini
    ? "Gemini 4 Vision"
    : hasGateway
    ? "Vercel AI Gateway (Gemini 3 Flash)"
    : null;

  return {
    kind,
    label,
    hasTelegram: Boolean(
      process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()
    ),
    hasBankSlipApi: Boolean(bankSlipProvider),
    bankSlipProvider,
    hasAiVision,
    aiVisionProvider,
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

export function normalizeThaiPostalCode(raw: string): string | null {
  const digits = String(raw || "").replace(/\D/g, "");
  if (/^[1-9]\d{4}$/.test(digits)) {
    return digits;
  }
  return null;
}

/**
 * Extracts a trailing 5-digit Thai postal code from a free-text address if present.
 */
export function extractPostalCodeFromAddress(address: string): {
  cleanAddress: string;
  postalCode: string | null;
} {
  const trimmed = String(address || "").trim();
  const matches = Array.from(trimmed.matchAll(/\b([1-9]\d{4})\b/g));
  const last = matches.length > 0 ? matches[matches.length - 1] : null;
  if (!last || !last[1]) {
    return { cleanAddress: trimmed, postalCode: null };
  }
  const code = last[1];
  const cleanAddress = trimmed
    .replace(new RegExp(`\\s*${code}\\.?\\s*$`), "")
    .replace(/[.,\s]+$/, "")
    .trim();
  return {
    cleanAddress: cleanAddress || trimmed,
    postalCode: code,
  };
}

/**
 * Formats an order into the shop's exact shipping label format for 1-tap copy into courier apps:
 *   บุณยลักษณ์ บุตรบุญชู
 *   263 ม.1 ต.ช้างเผือก อ.สุวรรณภูมิ จ.ร้อยเอ็ด 45130.  0866422247
 *
 *   L239.55
 */
export function formatShopPackingLabel(order: WebOrderRecord): string {
  const extracted = extractPostalCodeFromAddress(order.customer.address);
  const postal =
    normalizeThaiPostalCode(order.customer.postalCode || "") || extracted.postalCode || "";
  const baseAddr = (postal ? extracted.cleanAddress : order.customer.address.trim())
    .replace(/\s+(?:เบ|เบอร์|โทร)\.?\s*$/i, "")
    .trim();
  const addrWithPostal =
    postal && !baseAddr.includes(postal) ? `${baseAddr} ${postal}.` : `${baseAddr}.`;
  const codesLine = order.items.map((it) => it.code).join(", ");
  return `${order.customer.name.trim()}\n${addrWithPostal}  ${order.customer.phone}\n\n${codesLine}`;
}

export function makeSlipKey(sendingBankCode: string, transRef: string): string {
  const cleanBank = sendingBankCode.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12) || "UNK";
  const cleanRef = transRef.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return `${cleanBank}_${cleanRef}`;
}

// ==================== ROW MAPPERS ====================

function mapCustomerRow(row: RawCustomerRow): CustomerProfile {
  const extracted = extractPostalCodeFromAddress(row.address || "");
  return {
    phone: row.phone,
    name: row.name,
    address: row.postal_code ? row.address : extracted.cleanAddress,
    postalCode: row.postal_code || extracted.postalCode || undefined,
    igHandle: row.ig_handle || undefined,
    igDisplayName: row.ig_display_name || undefined,
    igScopedId: row.ig_scoped_id || undefined,
    source: row.source === "ig_dm" ? "ig_dm" : "web",
    orderCount: row.order_count ?? 0,
    itemCount: row.item_count ?? row.order_count ?? 0,
    igItemCodes: Array.isArray(row.ig_item_codes) ? row.ig_item_codes : [],
    igOrderHistory: Array.isArray(row.ig_order_history) ? row.ig_order_history : [],
    igTotalSpent: Math.max(0, Number(row.ig_total_spent ?? 0) || 0),
    webTotalSpent: Math.max(0, Number(row.web_total_spent ?? 0) || 0),
    lastOrderAt: row.last_order_at || row.updated_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

function mapOrderRow(row: RawOrderRow): WebOrderRecord {
  return {
    orderId: row.order_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status,
    paymentMethod: row.payment_method || "web_qr",
    customer: row.customer,
    items: row.items,
    subtotal: row.subtotal,
    shippingFee: row.shipping_fee,
    grandTotal: row.grand_total,
    qrMode: row.qr_mode || "dynamic",
    slip: row.slip || undefined,
    telegramNotifiedAt: row.telegram_notified_at || undefined,
    telegramError: row.telegram_error || undefined,
  };
}

// ==================== LOW-LEVEL STORAGE HELPERS ====================

async function supaDirectFetch(
  subPath: string,
  init: RequestInit = {}
): Promise<Response | null> {
  const cfg = getSupabaseConfig();
  if (!cfg || cfg.mode !== "service_role" || !cfg.serviceRoleKey) return null;
  const headers = new Headers(init.headers);
  headers.set("apikey", cfg.serviceRoleKey);
  if (cfg.serviceRoleKey.startsWith("eyJ")) {
    headers.set("Authorization", `Bearer ${cfg.serviceRoleKey}`);
  }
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

async function supaRpcCall<T>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<{ ok: true; data: T } | { ok: false }> {
  const cfg = getSupabaseConfig();
  if (!cfg || cfg.mode !== "rpc_bridge" || !cfg.publishableKey || !cfg.bridgeSecret) {
    return { ok: false };
  }
  try {
    const headers: Record<string, string> = {
      apikey: cfg.publishableKey,
      "Content-Type": "application/json",
    };
    if (cfg.publishableKey.startsWith("eyJ")) {
      headers.Authorization = `Bearer ${cfg.publishableKey}`;
    }

    const res = await fetch(`${cfg.url}/rest/v1/rpc/sapap_store_rpc`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_secret: cfg.bridgeSecret,
        p_action: action,
        p_payload: payload,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      console.warn(`[WebOrders] Supabase RPC (${action}) failed ${res.status}:`, txt.slice(0, 160));
      return { ok: false };
    }

    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch (err) {
    console.warn(`[WebOrders] Supabase RPC (${action}) error:`, err);
    return { ok: false };
  }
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

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawCustomerRow | null>("get_customer", { phone });
    if (rpc.ok) {
      if (!rpc.data) return null;
      const profile = mapCustomerRow(rpc.data);
      memCustomers.set(phone, profile);
      return profile;
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch(
        `customers?phone=eq.${encodeURIComponent(phone)}&limit=1`
      );
      if (res?.ok) {
        const rows = (await res.json()) as RawCustomerRow[];
        if (!rows[0]) return null;
        const profile = mapCustomerRow(rows[0]);
        memCustomers.set(phone, profile);
        return profile;
      }
    } catch (err) {
      console.warn("[WebOrders] Supabase getCustomerByPhone error:", err);
    }
  }

  const blobVal = await readPrivateBlobJson<CustomerProfile>(`customers/${phone}.json`);
  if (blobVal && blobVal.phone === phone) {
    memCustomers.set(phone, blobVal);
    return blobVal;
  }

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
  postalCode?: string;
  igHandle?: string;
  igScopedId?: string;
  source?: "web" | "ig_dm";
  incrementOrderCount?: boolean;
  incrementItemCount?: number;
  igItemCodes?: string[];
  igOrderHistory?: CustomerIgOrderSession[];
  igTotalSpent?: number;
  igTotalSpentExact?: boolean;
}): Promise<CustomerProfile> {
  const phone = normalizeThaiPhone(input.phone);
  if (!phone) {
    throw new Error("เบอร์โทรศัพท์ไม่ถูกต้อง");
  }
  const existing = await getCustomerByPhone(phone);
  const nowIso = new Date().toISOString();
  const extracted = extractPostalCodeFromAddress(input.address);
  const cleanPostal =
    normalizeThaiPostalCode(input.postalCode || "") ||
    extracted.postalCode ||
    existing?.postalCode;

  const mergedCodes = Array.from(
    new Set([...(existing?.igItemCodes ?? []), ...(input.igItemCodes ?? [])])
  );
  const nextHistory =
    input.igOrderHistory && input.igOrderHistory.length > 0
      ? input.igOrderHistory
      : existing?.igOrderHistory ?? [];

  const nextIgTotalSpent =
    input.igTotalSpentExact && typeof input.igTotalSpent === "number"
      ? Math.max(0, Math.round(input.igTotalSpent))
      : Math.max(
          existing?.igTotalSpent ?? 0,
          typeof input.igTotalSpent === "number" ? Math.max(0, Math.round(input.igTotalSpent)) : 0
        );

  const profile: CustomerProfile = {
    phone,
    name: input.name.trim().slice(0, 120),
    address: (cleanPostal ? extracted.cleanAddress : input.address.trim()).slice(0, 500),
    postalCode: cleanPostal,
    igHandle: input.igHandle?.trim().replace(/^@/, "").slice(0, 60) || existing?.igHandle,
    igScopedId: input.igScopedId?.trim() || existing?.igScopedId,
    source: input.source || "web",
    orderCount: (existing?.orderCount ?? 0) + (input.incrementOrderCount ? 1 : 0),
    itemCount: (existing?.itemCount ?? 0) + (input.incrementItemCount ?? 0),
    igItemCodes: mergedCodes,
    igOrderHistory: nextHistory,
    igTotalSpent: nextIgTotalSpent,
    webTotalSpent: existing?.webTotalSpent ?? 0,
    lastOrderAt: input.incrementOrderCount ? nowIso : existing?.lastOrderAt || nowIso,
    updatedAt: nowIso,
  };

  memCustomers.set(phone, profile);

  const rowPayload = {
    phone: profile.phone,
    name: profile.name,
    address: profile.address,
    postal_code: profile.postalCode ?? null,
    ig_handle: profile.igHandle ?? null,
    ig_scoped_id: profile.igScopedId ?? null,
    source: profile.source ?? "web",
    order_count: profile.orderCount,
    item_count: profile.itemCount,
    ig_item_codes: profile.igItemCodes ?? [],
    ig_order_history: profile.igOrderHistory ?? [],
    ig_total_spent: profile.igTotalSpent ?? 0,
    ...(input.igTotalSpentExact ? { ig_total_spent_exact: true } : {}),
    last_order_at: profile.lastOrderAt,
    updated_at: profile.updatedAt,
  };

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawCustomerRow>("upsert_customer", rowPayload);
    if (rpc.ok) return rpc.data ? mapCustomerRow(rpc.data) : profile;
  } else if (supa?.mode === "service_role") {
    try {
      const { ig_total_spent_exact: _ignoreExact, ...directPayload } = rowPayload as Record<string, unknown>;
      void _ignoreExact;
      const res = await supaDirectFetch("customers?on_conflict=phone", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(directPayload),
      });
      if (res?.ok) return profile;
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

export async function listCustomers(limit = 500): Promise<CustomerProfile[]> {
  const safeLimit = Math.min(limit, 4000);
  const supa = getSupabaseConfig();

  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawCustomerRow[]>("list_customers", { limit: safeLimit });
    if (rpc.ok && Array.isArray(rpc.data)) {
      return rpc.data.map(mapCustomerRow);
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch(
        `customers?select=*&order=updated_at.desc&limit=${safeLimit}`
      );
      if (res?.ok) {
        const rows = (await res.json()) as RawCustomerRow[];
        return rows.map(mapCustomerRow);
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

export async function findCustomerByIgHandle(
  rawHandle?: string,
  igScopedId?: string
): Promise<CustomerProfile | null> {
  const clean = String(rawHandle || "").trim().replace(/^@/, "").toLowerCase();
  const cleanIgsid = String(igScopedId || "").trim();
  if (!clean && !cleanIgsid) return null;

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawCustomerRow | null>("find_customer_by_ig", {
      ig_handle: clean || null,
      ig_scoped_id: cleanIgsid || null,
    });
    if (rpc.ok && rpc.data) return mapCustomerRow(rpc.data);
  } else if (supa?.mode === "service_role") {
    try {
      if (cleanIgsid) {
        const resById = await supaDirectFetch(
          `customers?ig_scoped_id=eq.${encodeURIComponent(cleanIgsid)}&order=updated_at.desc&limit=1`
        );
        if (resById?.ok) {
          const rows = (await resById.json()) as RawCustomerRow[];
          if (rows[0]) return mapCustomerRow(rows[0]);
        }
      }
      if (clean) {
        const res = await supaDirectFetch(
          `customers?ig_handle=ilike.${encodeURIComponent(clean)}&order=updated_at.desc&limit=1`
        );
        if (res?.ok) {
          const rows = (await res.json()) as RawCustomerRow[];
          if (rows[0]) return mapCustomerRow(rows[0]);
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function linkCustomerIgScopedId(
  phone: string,
  igScopedId: string,
  igHandle?: string
): Promise<void> {
  const norm = normalizeThaiPhone(phone);
  if (!norm || !igScopedId) return;

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    await supaRpcCall("link_customer_igsid", {
      phone: norm,
      ig_scoped_id: igScopedId,
      ig_handle: igHandle || null,
    });
  } else if (supa?.mode === "service_role") {
    await supaDirectFetch(`customers?phone=eq.${encodeURIComponent(norm)}`, {
      method: "PATCH",
      body: JSON.stringify({
        ig_scoped_id: igScopedId,
        ...(igHandle ? { ig_handle: igHandle.replace(/^@/, "") } : {}),
        updated_at: new Date().toISOString(),
      }),
    }).catch(() => {});
  }
}

export async function bulkImportIgCustomers(
  records: Array<{
    phone: string;
    name: string;
    address: string;
    postalCode?: string;
    igHandle?: string;
    igScopedId?: string;
    orderCount?: number;
    itemCount?: number;
    igItemCodes?: string[];
    igOrderHistory?: CustomerIgOrderSession[];
    igTotalSpent?: number;
    lastOrderAt?: string;
  }>
): Promise<{ imported: number }> {
  if (records.length === 0) return { imported: 0 };

  const nowIso = new Date().toISOString();
  const payloadRows = records.map((r) => ({
    phone: r.phone,
    name: r.name.slice(0, 120),
    address: r.address.slice(0, 500),
    postal_code: r.postalCode ?? null,
    ig_handle: r.igHandle ? r.igHandle.replace(/^@/, "").slice(0, 60) : null,
    ig_scoped_id: r.igScopedId ?? null,
    order_count: Math.max(1, r.orderCount ?? 1),
    item_count: Math.max(1, r.itemCount ?? r.orderCount ?? 1),
    ig_item_codes: Array.isArray(r.igItemCodes) ? r.igItemCodes.slice(0, 120) : [],
    ig_order_history: Array.isArray(r.igOrderHistory) ? r.igOrderHistory.slice(0, 25) : [],
    ig_total_spent: Math.max(0, Math.round(Number(r.igTotalSpent ?? 0) || 0)),
    last_order_at: r.lastOrderAt || nowIso,
    updated_at: r.lastOrderAt || nowIso,
  }));

  let imported = 0;
  const supa = getSupabaseConfig();

  // Chunk into batches of 50 for fast, reliable Supabase upserts
  for (let i = 0; i < payloadRows.length; i += 50) {
    const chunk = payloadRows.slice(i, i + 50);
    if (supa?.mode === "rpc_bridge") {
      const rpc = await supaRpcCall<{ ok: boolean; imported: number }>("bulk_import_customers", {
        customers: chunk,
      });
      if (rpc.ok) imported += rpc.data?.imported ?? chunk.length;
    } else if (supa?.mode === "service_role") {
      const res = await supaDirectFetch("customers?on_conflict=phone", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(chunk.map((c) => ({ ...c, source: "ig_dm" }))),
      });
      if (res?.ok) imported += chunk.length;
    } else {
      for (const c of chunk) {
        await upsertCustomerProfile({
          phone: c.phone,
          name: c.name,
          address: c.address,
          postalCode: c.postal_code ?? undefined,
          igHandle: c.ig_handle ?? undefined,
          igScopedId: c.ig_scoped_id ?? undefined,
          source: "ig_dm",
        });
        imported++;
      }
    }
  }

  return { imported };
}

export async function countTotalCustomers(): Promise<number> {
  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<{ count: number }>("count_customers");
    if (rpc.ok && typeof rpc.data?.count === "number") return rpc.data.count;
  }
  const list = await listCustomers(500);
  return list.length;
}

// ==================== WEB ORDERS ====================

export async function saveWebOrder(order: WebOrderRecord): Promise<void> {
  memOrders.set(order.orderId, order);

  const rowPayload = {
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
  };

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall("save_order", rowPayload);
    if (rpc.ok) return;
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch("web_orders?on_conflict=order_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(rowPayload),
      });
      if (res?.ok) return;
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

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawOrderRow | null>("get_order", { order_id: orderId });
    if (rpc.ok) {
      if (!rpc.data) return null;
      const mapped = mapOrderRow(rpc.data);
      memOrders.set(orderId, mapped);
      return mapped;
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch(
        `web_orders?order_id=eq.${encodeURIComponent(orderId)}&limit=1`
      );
      if (res?.ok) {
        const rows = (await res.json()) as RawOrderRow[];
        if (!rows[0]) return null;
        const mapped = mapOrderRow(rows[0]);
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
  const safeLimit = Math.min(limit, 200);
  const supa = getSupabaseConfig();

  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawOrderRow[]>("list_orders", { limit: safeLimit });
    if (rpc.ok && Array.isArray(rpc.data)) {
      return rpc.data.map(mapOrderRow);
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch(
        `web_orders?select=*&order=created_at.desc&limit=${safeLimit}`
      );
      if (res?.ok) {
        const rows = (await res.json()) as RawOrderRow[];
        return rows.map(mapOrderRow);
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
  const supa = getSupabaseConfig();

  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawUsedSlipRow | null>("get_used_slip", { slip_key: slipKey });
    if (rpc.ok) {
      if (!rpc.data) return null;
      return {
        slipKey: rpc.data.slip_key,
        sendingBankCode: rpc.data.sending_bank_code,
        transRef: rpc.data.trans_ref,
        orderId: rpc.data.order_id,
        amount: rpc.data.amount,
        usedAt: rpc.data.used_at,
      };
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch(
        `used_slips?slip_key=eq.${encodeURIComponent(slipKey)}&limit=1`
      );
      if (res?.ok) {
        const rows = (await res.json()) as RawUsedSlipRow[];
        if (!rows[0]) return null;
        return {
          slipKey: rows[0].slip_key,
          sendingBankCode: rows[0].sending_bank_code,
          transRef: rows[0].trans_ref,
          orderId: rows[0].order_id,
          amount: rows[0].amount,
          usedAt: rows[0].used_at,
        };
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

  const rowPayload = {
    slip_key: record.slipKey,
    sending_bank_code: record.sendingBankCode,
    trans_ref: record.transRef,
    order_id: record.orderId,
    amount: record.amount,
    used_at: record.usedAt,
  };

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall("mark_slip_used", rowPayload);
    if (rpc.ok) return;
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch("used_slips?on_conflict=slip_key", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(rowPayload),
      });
      if (res?.ok) return;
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
  const supa = getSupabaseConfig();

  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawStockLockRow[]>("get_stock_locks");
    if (rpc.ok && Array.isArray(rpc.data)) {
      const map: Record<string, WebStockLock> = {};
      for (const r of rpc.data) {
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
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch("web_stock_locks?select=*");
      if (res?.ok) {
        const rows = (await res.json()) as RawStockLockRow[];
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
  const lockRows = items.map((it) => ({
    product_id: it.id,
    code: it.code,
    status,
    order_id: orderId,
    reason,
    locked_at: nowIso,
  }));

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall("set_stock_locks", { items: lockRows });
    if (rpc.ok) {
      revalidateCatalogLocks();
      return;
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch("web_stock_locks?on_conflict=product_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(lockRows),
      });
      if (res?.ok) {
        revalidateCatalogLocks();
        return;
      }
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
  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall("remove_stock_locks", { order_id: orderId });
    if (rpc.ok) {
      revalidateCatalogLocks();
      return;
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch(
        `web_stock_locks?order_id=eq.${encodeURIComponent(orderId)}`,
        { method: "DELETE" }
      );
      if (res?.ok) {
        revalidateCatalogLocks();
        return;
      }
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

// ==================== PERMANENT ADMIN PRODUCT OVERRIDES ====================

export interface ProductOverrideRecord {
  productId: string;
  code?: string;
  title?: string;
  group?: "shirt" | "pants" | "bag" | "hat" | "other";
  category?: string;
  color?: string;
  colorHex?: string;
  size?: string;
  shortSize?: string;
  measurements?: string;
  fitOrCapacity?: string;
  defectNote?: string;
  styles?: string[];
  price?: number | null;
  priceOverridden?: boolean;
  status?: "available" | "reserved" | "sold";
  lockStatusFromIgSync?: boolean;
  hiddenByAdmin?: boolean;
  isProduct?: boolean;
  deletedByAdmin?: boolean;
  igBotCommentId?: string | null;
  igBotCommentStatus?: "reserved" | "sold" | null;
  igBotCommentPostId?: string | null;
  updatedAt: string;
}

interface RawProductOverrideRow {
  product_id: string;
  code?: string | null;
  title?: string | null;
  product_group?: "shirt" | "pants" | "bag" | "hat" | "other" | null;
  category?: string | null;
  color?: string | null;
  color_hex?: string | null;
  size?: string | null;
  short_size?: string | null;
  measurements?: string | null;
  fit_or_capacity?: string | null;
  defect_note?: string | null;
  styles?: string[] | null;
  price?: number | null;
  price_overridden?: boolean | null;
  status?: "available" | "reserved" | "sold" | null;
  lock_status_from_ig_sync?: boolean | null;
  hidden_by_admin?: boolean | null;
  is_product?: boolean | null;
  deleted_by_admin?: boolean | null;
  ig_bot_comment_id?: string | null;
  ig_bot_comment_status?: "reserved" | "sold" | null;
  ig_bot_comment_post_id?: string | null;
  updated_at: string;
}

let memProductOverrides: Record<string, ProductOverrideRecord> | null = null;

function mapProductOverrideRow(r: RawProductOverrideRow): ProductOverrideRecord {
  return {
    productId: r.product_id,
    code: r.code ?? undefined,
    title: r.title ?? undefined,
    group: r.product_group ?? undefined,
    category: r.category ?? undefined,
    color: r.color ?? undefined,
    colorHex: r.color_hex ?? undefined,
    size: r.size ?? undefined,
    shortSize: r.short_size ?? undefined,
    measurements: r.measurements ?? undefined,
    fitOrCapacity: r.fit_or_capacity ?? undefined,
    defectNote: r.defect_note ?? undefined,
    styles: Array.isArray(r.styles) ? r.styles : undefined,
    price: r.price_overridden ? (r.price ?? null) : undefined,
    priceOverridden: Boolean(r.price_overridden),
    status: r.status ?? undefined,
    lockStatusFromIgSync:
      typeof r.lock_status_from_ig_sync === "boolean" ? r.lock_status_from_ig_sync : undefined,
    hiddenByAdmin: typeof r.hidden_by_admin === "boolean" ? r.hidden_by_admin : undefined,
    isProduct: typeof r.is_product === "boolean" ? r.is_product : undefined,
    deletedByAdmin: Boolean(r.deleted_by_admin),
    igBotCommentId: r.ig_bot_comment_id || null,
    igBotCommentStatus:
      r.ig_bot_comment_status === "reserved" || r.ig_bot_comment_status === "sold"
        ? r.ig_bot_comment_status
        : null,
    igBotCommentPostId: r.ig_bot_comment_post_id || null,
    updatedAt: r.updated_at || new Date().toISOString(),
  };
}

export async function getProductOverridesLive(): Promise<Record<string, ProductOverrideRecord>> {
  const supa = getSupabaseConfig();

  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawProductOverrideRow[]>("get_product_overrides");
    if (rpc.ok && Array.isArray(rpc.data)) {
      const map: Record<string, ProductOverrideRecord> = {};
      for (const r of rpc.data) {
        map[r.product_id] = mapProductOverrideRow(r);
      }
      memProductOverrides = map;
      return map;
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch("product_overrides?select=*");
      if (res?.ok) {
        const rows = (await res.json()) as RawProductOverrideRow[];
        const map: Record<string, ProductOverrideRecord> = {};
        for (const r of rows) {
          map[r.product_id] = mapProductOverrideRow(r);
        }
        memProductOverrides = map;
        return map;
      }
    } catch {
      // fall through
    }
  }

  const blobVal = await readPrivateBlobJson<Record<string, ProductOverrideRecord>>(
    "product-overrides/all.json"
  );
  if (blobVal && typeof blobVal === "object") {
    memProductOverrides = blobVal;
    return blobVal;
  }

  if (memProductOverrides) return memProductOverrides;

  const local = readLocalJson<Record<string, ProductOverrideRecord>>("product-overrides/all.json");
  memProductOverrides = local ?? {};
  return memProductOverrides;
}

export const getCachedProductOverrides = unstable_cache(
  async (): Promise<Record<string, ProductOverrideRecord>> => {
    return getProductOverridesLive();
  },
  ["sapapsupap-product-overrides-v1"],
  {
    revalidate: 1800,
    tags: ["product-overrides"],
  }
);

export function revalidateProductOverrides(includeIgCatalog = false): void {
  try {
    revalidateTag("product-overrides");
    revalidateTag("web-stock-locks");
    if (includeIgCatalog) {
      revalidateTag("ig-catalog");
    }
    revalidatePath("/");
    revalidatePath("/admin");
    revalidatePath("/api/catalog");
  } catch {
    // safe outside request context
  }
}

export async function upsertProductOverride(
  productId: string,
  patch: Partial<Omit<ProductOverrideRecord, "productId" | "updatedAt">>,
  includeIgCatalogRevalidate = false
): Promise<ProductOverrideRecord> {
  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = { product_id: productId };
  if (patch.code !== undefined) payload.code = patch.code;
  if (patch.title !== undefined) payload.title = patch.title;
  if (patch.group !== undefined) payload.product_group = patch.group;
  if (patch.category !== undefined) payload.category = patch.category;
  if (patch.color !== undefined) payload.color = patch.color;
  if (patch.colorHex !== undefined) payload.color_hex = patch.colorHex;
  if (patch.size !== undefined) payload.size = patch.size;
  if (patch.shortSize !== undefined) payload.short_size = patch.shortSize;
  if (patch.measurements !== undefined) payload.measurements = patch.measurements;
  if (patch.fitOrCapacity !== undefined) payload.fit_or_capacity = patch.fitOrCapacity;
  if (patch.defectNote !== undefined) payload.defect_note = patch.defectNote;
  if (patch.styles !== undefined) payload.styles = patch.styles;
  if (patch.price !== undefined) {
    payload.price = patch.price;
    payload.price_overridden = true;
  }
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.lockStatusFromIgSync !== undefined) {
    payload.lock_status_from_ig_sync = patch.lockStatusFromIgSync;
  }
  if (patch.hiddenByAdmin !== undefined) payload.hidden_by_admin = patch.hiddenByAdmin;
  if (patch.isProduct !== undefined) payload.is_product = patch.isProduct;
  if (patch.deletedByAdmin !== undefined) payload.deleted_by_admin = patch.deletedByAdmin;
  if (patch.igBotCommentId !== undefined) payload.ig_bot_comment_id = patch.igBotCommentId ?? "";
  if (patch.igBotCommentStatus !== undefined) {
    payload.ig_bot_comment_status = patch.igBotCommentStatus ?? "";
  }
  if (patch.igBotCommentPostId !== undefined) {
    payload.ig_bot_comment_post_id = patch.igBotCommentPostId ?? "";
  }

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawProductOverrideRow>("upsert_product_override", payload);
    if (rpc.ok && rpc.data) {
      const mapped = mapProductOverrideRow(rpc.data);
      if (memProductOverrides) memProductOverrides[productId] = mapped;
      revalidateProductOverrides(includeIgCatalogRevalidate);
      return mapped;
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch("product_overrides?on_conflict=product_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({ ...payload, updated_at: nowIso }),
      });
      if (res?.ok) {
        const rows = (await res.json()) as RawProductOverrideRow[];
        if (rows[0]) {
          const mapped = mapProductOverrideRow(rows[0]);
          if (memProductOverrides) memProductOverrides[productId] = mapped;
          revalidateProductOverrides(includeIgCatalogRevalidate);
          return mapped;
        }
      }
    } catch {
      // fall through
    }
  }

  const current = await getProductOverridesLive();
  const merged: ProductOverrideRecord = {
    ...(current[productId] ?? { productId, updatedAt: nowIso }),
    ...patch,
    ...(patch.price !== undefined ? { priceOverridden: true } : {}),
    productId,
    updatedAt: nowIso,
  };
  const nextAll = { ...current, [productId]: merged };
  memProductOverrides = nextAll;
  const ok = await writePrivateBlobJson("product-overrides/all.json", nextAll);
  if (!ok) {
    writeLocalJson("product-overrides/all.json", nextAll);
  }
  revalidateProductOverrides(includeIgCatalogRevalidate);
  return merged;
}

// ==================== PENDING ORDER EXPIRY & SLIP IMAGE STORAGE ====================

export async function listExpiredPendingOrders(
  ttlMs = PENDING_ORDER_TTL_MS
): Promise<WebOrderRecord[]> {
  const cutoffIso = new Date(Date.now() - ttlMs).toISOString();
  const supa = getSupabaseConfig();

  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<RawOrderRow[]>("list_expired_pending_orders", {
      cutoff_iso: cutoffIso,
    });
    if (rpc.ok && Array.isArray(rpc.data)) {
      return rpc.data.map(mapOrderRow);
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch(
        `web_orders?status=eq.pending_payment&created_at=lte.${encodeURIComponent(cutoffIso)}&select=*`
      );
      if (res?.ok) {
        const rows = (await res.json()) as RawOrderRow[];
        return rows.map(mapOrderRow);
      }
    } catch {
      // fall through
    }
  }

  const all = await listWebOrders(100);
  const cutoffMs = Date.now() - ttlMs;
  return all.filter(
    (o) =>
      o.status === "pending_payment" &&
      new Date(o.createdAt).getTime() <= cutoffMs
  );
}

const memSlipImages = new Map<string, { mimeType: string; base64: string }>();

export async function saveOrderSlipImage(
  orderId: string,
  rawBuffer: Buffer
): Promise<boolean> {
  if (!orderId || !rawBuffer || rawBuffer.length === 0) return false;

  let jpegBuf = rawBuffer;
  let mimeType = "image/jpeg";
  try {
    jpegBuf = await sharp(rawBuffer, { failOn: "none" })
      .rotate()
      .resize({ width: 920, height: 1500, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer();
    mimeType = "image/jpeg";
  } catch {
    // keep raw buffer if sharp fails
  }

  const base64 = jpegBuf.toString("base64");
  memSlipImages.set(orderId, { mimeType, base64 });

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall("save_slip_image", {
      order_id: orderId,
      mime_type: mimeType,
      image_base64: base64,
    });
    if (rpc.ok) return true;
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch("order_slip_images?on_conflict=order_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          order_id: orderId,
          mime_type: mimeType,
          image_base64: base64,
          created_at: new Date().toISOString(),
        }),
      });
      if (res?.ok) return true;
    } catch {
      // fall through
    }
  }

  const savedBlob = await writePrivateBlobJson(`order-slips/${orderId}.json`, {
    mimeType,
    base64,
  });
  if (!savedBlob) {
    writeLocalJson(`order-slips/${orderId}.json`, { mimeType, base64 });
  }
  return true;
}

export async function getOrderSlipImage(
  orderId: string
): Promise<{ mimeType: string; buffer: Buffer } | null> {
  if (!orderId) return null;

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<{
      order_id: string;
      mime_type?: string;
      image_base64?: string;
    } | null>("get_slip_image", { order_id: orderId });
    if (rpc.ok && rpc.data?.image_base64) {
      return {
        mimeType: rpc.data.mime_type || "image/jpeg",
        buffer: Buffer.from(rpc.data.image_base64, "base64"),
      };
    }
  } else if (supa?.mode === "service_role") {
    try {
      const res = await supaDirectFetch(
        `order_slip_images?order_id=eq.${encodeURIComponent(orderId)}&limit=1`
      );
      if (res?.ok) {
        const rows = (await res.json()) as Array<{
          mime_type?: string;
          image_base64?: string;
        }>;
        if (rows[0]?.image_base64) {
          return {
            mimeType: rows[0].mime_type || "image/jpeg",
            buffer: Buffer.from(rows[0].image_base64, "base64"),
          };
        }
      }
    } catch {
      // fall through
    }
  }

  const mem = memSlipImages.get(orderId);
  if (mem) {
    return { mimeType: mem.mimeType, buffer: Buffer.from(mem.base64, "base64") };
  }

  const blobVal = await readPrivateBlobJson<{ mimeType: string; base64: string }>(
    `order-slips/${orderId}.json`
  );
  if (blobVal?.base64) {
    return {
      mimeType: blobVal.mimeType || "image/jpeg",
      buffer: Buffer.from(blobVal.base64, "base64"),
    };
  }

  const localVal = readLocalJson<{ mimeType: string; base64: string }>(
    `order-slips/${orderId}.json`
  );
  if (localVal?.base64) {
    return {
      mimeType: localVal.mimeType || "image/jpeg",
      buffer: Buffer.from(localVal.base64, "base64"),
    };
  }

  return null;
}

// ==================== WEB ANALYTICS TRACKING & DASHBOARD ====================

export type WebAnalyticsEventType =
  | "page_view"
  | "profile_click"
  | "product_view"
  | "add_to_cart"
  | "checkout_start";

export interface AnalyticsDayPoint {
  date: string;
  uniqueVisitors: number;
  pageViews: number;
  profileVisitors: number;
  profileClicks: number;
  productViews: number;
  cartItemsAdded: number;
  cartUsers: number;
  checkoutStarts: number;
}

export interface AnalyticsHourPoint {
  hour: number;
  uniqueVisitors: number;
  pageViews: number;
  profileClicks: number;
  productViews: number;
  cartItemsAdded: number;
  cartUsers: number;
}

export interface AnalyticsDashboardData {
  todayDate: string;
  days: number;
  onlineNow: number;
  onlineMobile: number;
  onlineDesktop: number;
  today: {
    uniqueVisitors: number;
    pageViews: number;
    profileVisitors: number;
    profileClicks: number;
    productViewers: number;
    productViews: number;
    cartItemsAdded: number;
    cartUsers: number;
    checkoutStarts: number;
  };
  todayHourly: AnalyticsHourPoint[];
  dailySeries: AnalyticsDayPoint[];
  rangeTotals: {
    uniqueVisitors: number;
    pageViews: number;
    profileVisitors: number;
    profileClicks: number;
    productViews: number;
    cartItemsAdded: number;
    cartUsers: number;
    checkoutStarts: number;
  };
  topCartProducts: Array<{
    productCode: string;
    addCount: number;
    uniqueUsers: number;
  }>;
}

export async function trackWebAnalyticsEvent(input: {
  visitorId: string;
  eventType?: WebAnalyticsEventType;
  currentPath?: string;
  deviceType?: "mobile" | "desktop";
  productId?: string;
  productCode?: string;
  heartbeatOnly?: boolean;
}): Promise<boolean> {
  const visitorId = String(input.visitorId || "").trim().slice(0, 80);
  if (!visitorId) return false;

  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall("track_web_event", {
      visitor_id: visitorId,
      event_type: input.eventType ?? null,
      current_path: input.currentPath || "/",
      device_type: input.deviceType === "desktop" ? "desktop" : "mobile",
      product_id: input.productId ?? null,
      product_code: input.productCode ?? null,
      heartbeat_only: Boolean(input.heartbeatOnly),
    });
    return rpc.ok;
  }
  return false;
}

export async function getWebAnalyticsDashboard(
  days = 14
): Promise<AnalyticsDashboardData | null> {
  const safeDays = Math.min(Math.max(Math.round(days) || 14, 1), 90);
  const supa = getSupabaseConfig();
  if (supa?.mode === "rpc_bridge") {
    const rpc = await supaRpcCall<AnalyticsDashboardData>("get_analytics_dashboard", {
      days: safeDays,
    });
    if (rpc.ok && rpc.data) {
      return rpc.data;
    }
  }
  return null;
}

// ==================== PERSISTENT SUPABASE CATALOG PRODUCTS ====================

export interface CatalogSyncMeta {
  igTotalMediaCount: number;
  igHistoricalSoldCount: number;
  fullBackfillAt: string | null;
  lastSyncAt: string | null;
}

interface RawCatalogListResponse {
  products?: ProductRecord[];
  meta?: {
    ig_total_media_count?: number;
    ig_historical_sold_count?: number;
    full_backfill_at?: string | null;
    last_sync_at?: string | null;
  };
}

export async function listCatalogProductsFromDb(options?: {
  limit?: number;
  onlyUnsold?: boolean;
}): Promise<{ products: ProductRecord[]; meta: CatalogSyncMeta } | null> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;

  const limit = Math.min(Math.max(options?.limit ?? 3000, 1), 5000);
  const rpc = await supaRpcCall<RawCatalogListResponse>("list_catalog_products", {
    limit,
    only_unsold: Boolean(options?.onlyUnsold),
  });
  if (!rpc.ok || !rpc.data || !Array.isArray(rpc.data.products)) {
    return null;
  }

  return {
    products: rpc.data.products,
    meta: {
      igTotalMediaCount: Number(rpc.data.meta?.ig_total_media_count) || 0,
      igHistoricalSoldCount: Number(rpc.data.meta?.ig_historical_sold_count) || 0,
      fullBackfillAt: rpc.data.meta?.full_backfill_at ?? null,
      lastSyncAt: rpc.data.meta?.last_sync_at ?? null,
    },
  };
}

const SUPA_CATALOG_MEM_TTL_MS = 5 * 60 * 1000;
let supaCatalogMemCache: {
  data: { products: ProductRecord[]; meta: CatalogSyncMeta };
  expiresAt: number;
} | null = null;
let supaCatalogInflight: Promise<{ products: ProductRecord[]; meta: CatalogSyncMeta } | null> | null =
  null;

export function invalidateSupabaseCatalogMemoryCache(): void {
  supaCatalogMemCache = null;
}

export async function upsertCatalogProductsToDb(
  items: ProductRecord[]
): Promise<{ ok: boolean; upserted: number }> {
  if (items.length === 0) return { ok: true, upserted: 0 };
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return { ok: false, upserted: 0 };

  let totalUpserted = 0;
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    const rpc = await supaRpcCall<{ ok?: boolean; upserted?: number }>(
      "upsert_catalog_products",
      { items: chunk }
    );
    if (!rpc.ok) {
      return { ok: false, upserted: totalUpserted };
    }
    totalUpserted += rpc.data?.upserted ?? chunk.length;
  }
  invalidateSupabaseCatalogMemoryCache();
  return { ok: true, upserted: totalUpserted };
}

export async function updateCatalogSyncMeta(meta: {
  igTotalMediaCount?: number;
  igHistoricalSoldCount?: number;
  fullBackfillAt?: string;
  lastSyncAt?: string;
}): Promise<boolean> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return false;
  const payload: Record<string, unknown> = {};
  if (meta.igTotalMediaCount !== undefined) {
    payload.ig_total_media_count = meta.igTotalMediaCount;
  }
  if (meta.igHistoricalSoldCount !== undefined) {
    payload.ig_historical_sold_count = meta.igHistoricalSoldCount;
  }
  if (meta.fullBackfillAt !== undefined) {
    payload.full_backfill_at = meta.fullBackfillAt;
  }
  if (meta.lastSyncAt !== undefined) {
    payload.last_sync_at = meta.lastSyncAt;
  }
  const rpc = await supaRpcCall("update_catalog_meta", payload);
  if (rpc.ok) invalidateSupabaseCatalogMemoryCache();
  return rpc.ok;
}

export async function refreshCatalogImageUrlInDb(
  igPostId: string,
  imageUrl: string
): Promise<void> {
  if (!igPostId || !imageUrl) return;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return;
  await supaRpcCall("refresh_catalog_image_url", {
    ig_post_id: igPostId,
    image_url: imageUrl,
  }).catch(() => {});
  invalidateSupabaseCatalogMemoryCache();
}

/**
 * In-memory server cache (5 min TTL) over Supabase catalog_products.
 * Avoids Next.js unstable_cache's 2MB item limit now that all historical unsold LOTs (~1,800+ items) live in Postgres!
 */
export async function getCachedCatalogFromDb(): Promise<{
  products: ProductRecord[];
  meta: CatalogSyncMeta;
} | null> {
  const now = Date.now();
  if (supaCatalogMemCache && supaCatalogMemCache.expiresAt > now) {
    return supaCatalogMemCache.data;
  }
  if (!supaCatalogInflight) {
    supaCatalogInflight = listCatalogProductsFromDb({ limit: 4000 })
      .then((res) => {
        if (res && res.products.length > 0) {
          supaCatalogMemCache = {
            data: res,
            expiresAt: Date.now() + SUPA_CATALOG_MEM_TTL_MS,
          };
        }
        return res;
      })
      .finally(() => {
        supaCatalogInflight = null;
      });
  }
  return supaCatalogInflight;
}

// ==================== SHIPPING DISPATCHES (CONFIRM SHIPPED + TRACKING) ====================

export type DeliveryLifecycleStatus = "in_transit" | "received" | "completed";

export interface ShippingDispatchRecord {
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
  igDmSent: boolean;
  igDmStatus?: string;
  igDmError?: string;
  messageText?: string;
  deliveryStatus: DeliveryLifecycleStatus;
  receivedAt?: string;
  receivedNote?: string;
  reviewReplySent: boolean;
  shippedAt: string;
  updatedAt: string;
}

interface RawShippingDispatchRow {
  entry_id: string;
  source: "web" | "ig_dm";
  order_ref: string;
  customer_name: string;
  phone: string;
  ig_handle?: string | null;
  ig_display_name?: string | null;
  ig_scoped_id?: string | null;
  item_codes?: string[] | null;
  tracking_number?: string | null;
  carrier?: string | null;
  ig_dm_sent?: boolean;
  ig_dm_status?: string | null;
  ig_dm_error?: string | null;
  message_text?: string | null;
  delivery_status?: string | null;
  received_at?: string | null;
  received_note?: string | null;
  review_reply_sent?: boolean;
  shipped_at: string;
  updated_at: string;
}

function mapDispatchRow(r: RawShippingDispatchRow): ShippingDispatchRecord {
  const rawDelivery = r.delivery_status || "in_transit";
  const deliveryStatus: DeliveryLifecycleStatus =
    rawDelivery === "received" || rawDelivery === "completed" ? rawDelivery : "in_transit";
  return {
    entryId: r.entry_id,
    source: r.source === "web" ? "web" : "ig_dm",
    orderRef: r.order_ref || "",
    customerName: r.customer_name || "ลูกค้า",
    phone: r.phone || "",
    igHandle: r.ig_handle || undefined,
    igDisplayName: r.ig_display_name || undefined,
    igScopedId: r.ig_scoped_id || undefined,
    itemCodes: Array.isArray(r.item_codes) ? r.item_codes : [],
    trackingNumber: r.tracking_number || undefined,
    carrier: r.carrier || undefined,
    igDmSent: Boolean(r.ig_dm_sent),
    igDmStatus: r.ig_dm_status || undefined,
    igDmError: r.ig_dm_error || undefined,
    messageText: r.message_text || undefined,
    deliveryStatus,
    receivedAt: r.received_at || undefined,
    receivedNote: r.received_note || undefined,
    reviewReplySent: Boolean(r.review_reply_sent),
    shippedAt: r.shipped_at,
    updatedAt: r.updated_at,
  };
}

export async function listShippingDispatches(limit = 200): Promise<ShippingDispatchRecord[]> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return [];
  const rpc = await supaRpcCall<RawShippingDispatchRow[]>("list_shipping_dispatches", {
    limit: Math.min(Math.max(limit, 1), 500),
  });
  if (!rpc.ok || !Array.isArray(rpc.data)) return [];
  return rpc.data.map(mapDispatchRow);
}

export async function upsertShippingDispatch(params: {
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
  igDmSent: boolean;
  igDmStatus?: string;
  igDmError?: string;
  messageText?: string;
  deliveryStatus?: DeliveryLifecycleStatus;
  receivedAt?: string;
  receivedNote?: string;
  reviewReplySent?: boolean;
  shippedAt?: string;
}): Promise<ShippingDispatchRecord | null> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;
  const rpc = await supaRpcCall<RawShippingDispatchRow>("upsert_shipping_dispatch", {
    entry_id: params.entryId,
    source: params.source,
    order_ref: params.orderRef,
    customer_name: params.customerName,
    phone: params.phone,
    ig_handle: params.igHandle || "",
    ig_display_name: params.igDisplayName || "",
    ig_scoped_id: params.igScopedId || "",
    item_codes: params.itemCodes,
    tracking_number: params.trackingNumber || "",
    carrier: params.carrier || "",
    ig_dm_sent: params.igDmSent,
    ig_dm_status: params.igDmStatus || "",
    ig_dm_error: params.igDmError || "",
    message_text: params.messageText || "",
    ...(params.deliveryStatus ? { delivery_status: params.deliveryStatus } : {}),
    ...(params.receivedAt ? { received_at: params.receivedAt } : {}),
    ...(params.receivedNote ? { received_note: params.receivedNote } : {}),
    ...(params.reviewReplySent !== undefined ? { review_reply_sent: params.reviewReplySent } : {}),
    shipped_at: params.shippedAt || new Date().toISOString(),
  });
  if (!rpc.ok || !rpc.data) return null;
  return mapDispatchRow(rpc.data);
}

export async function markDispatchDeliveryStatus(params: {
  entryId: string;
  deliveryStatus: DeliveryLifecycleStatus;
  receivedNote?: string;
  reviewReplySent?: boolean;
  igDisplayName?: string;
}): Promise<ShippingDispatchRecord | null> {
  if (!params.entryId) return null;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;
  const payload: Record<string, unknown> = {
    entry_id: params.entryId,
    delivery_status: params.deliveryStatus,
  };
  if (params.receivedNote !== undefined) payload.received_note = params.receivedNote;
  if (params.reviewReplySent !== undefined) payload.review_reply_sent = params.reviewReplySent;
  if (params.igDisplayName) payload.ig_display_name = params.igDisplayName;
  const rpc = await supaRpcCall<RawShippingDispatchRow | null>(
    "mark_dispatch_delivery_status",
    payload
  );
  if (!rpc.ok || !rpc.data) return null;
  return mapDispatchRow(rpc.data);
}

export async function findRecentInTransitDispatch(params: {
  igScopedId?: string;
  igHandle?: string;
}): Promise<ShippingDispatchRecord | null> {
  const cleanIgsid = params.igScopedId?.trim() || "";
  const cleanHandle = params.igHandle?.trim().replace(/^@/, "").toLowerCase() || "";
  if (!cleanIgsid && !cleanHandle) return null;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;
  const rpc = await supaRpcCall<RawShippingDispatchRow | null>(
    "find_recent_in_transit_dispatch",
    {
      ig_scoped_id: cleanIgsid || null,
      ig_handle: cleanHandle || null,
    }
  );
  if (!rpc.ok || !rpc.data) return null;
  return mapDispatchRow(rpc.data);
}

export async function saveCustomerIgDisplayName(params: {
  igScopedId?: string;
  igHandle?: string;
  igDisplayName: string;
}): Promise<void> {
  const cleanName = params.igDisplayName.trim();
  if (!cleanName) return;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return;
  await supaRpcCall("save_ig_display_name", {
    ig_scoped_id: params.igScopedId?.trim() || null,
    ig_handle: params.igHandle?.trim().replace(/^@/, "") || null,
    ig_display_name: cleanName,
  }).catch(() => {});
}

export async function deleteShippingDispatch(entryId: string): Promise<boolean> {
  if (!entryId) return false;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return false;
  const rpc = await supaRpcCall<{ ok?: boolean }>("delete_shipping_dispatch", {
    entry_id: entryId,
  });
  return Boolean(rpc.ok);
}

// ==================== PERSISTENT PULLED IG DM ORDERS (SUPABASE) ====================

export interface IgPulledOrderRecord {
  id: string;
  customerName: string;
  phone: string;
  address: string;
  postalCode?: string;
  igHandle?: string;
  igDisplayName?: string;
  igScopedId?: string;
  itemCodes: string[];
  itemImages: Record<string, string>;
  packingBlock: string;
  confirmedAt: string;
  dismissed: boolean;
  codesEditedByAdmin: boolean;
  pulledAt: string;
  updatedAt: string;
}

interface RawIgPulledOrderRow {
  id: string;
  customer_name: string;
  phone: string;
  address: string;
  postal_code?: string | null;
  ig_handle?: string | null;
  ig_display_name?: string | null;
  ig_scoped_id?: string | null;
  item_codes?: string[] | null;
  item_images?: Record<string, string> | null;
  packing_block?: string | null;
  confirmed_at: string;
  dismissed?: boolean;
  codes_edited_by_admin?: boolean;
  pulled_at: string;
  updated_at: string;
}

function mapIgPulledOrderRow(r: RawIgPulledOrderRow): IgPulledOrderRecord {
  return {
    id: r.id,
    customerName: r.customer_name || "ลูกค้า",
    phone: r.phone || "",
    address: r.address || "",
    postalCode: r.postal_code || undefined,
    igHandle: r.ig_handle || undefined,
    igDisplayName: r.ig_display_name || undefined,
    igScopedId: r.ig_scoped_id || undefined,
    itemCodes: Array.isArray(r.item_codes) ? r.item_codes : [],
    itemImages:
      r.item_images && typeof r.item_images === "object" ? r.item_images : {},
    packingBlock: r.packing_block || "",
    confirmedAt: r.confirmed_at,
    dismissed: Boolean(r.dismissed),
    codesEditedByAdmin: Boolean(r.codes_edited_by_admin),
    pulledAt: r.pulled_at,
    updatedAt: r.updated_at,
  };
}

export async function listIgPulledOrders(options?: {
  limit?: number;
  includeDismissed?: boolean;
}): Promise<IgPulledOrderRecord[]> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return [];
  const rpc = await supaRpcCall<RawIgPulledOrderRow[]>("list_ig_pulled_orders", {
    limit: Math.min(Math.max(options?.limit ?? 250, 1), 500),
    include_dismissed: Boolean(options?.includeDismissed),
  });
  if (!rpc.ok || !Array.isArray(rpc.data)) return [];
  return rpc.data.map(mapIgPulledOrderRow);
}

export async function upsertIgPulledOrders(
  orders: Array<{
    id: string;
    customerName: string;
    phone: string;
    address: string;
    postalCode?: string;
    igHandle?: string;
    igDisplayName?: string;
    igScopedId?: string;
    itemCodes: string[];
    itemImages?: Record<string, string>;
    packingBlock: string;
    confirmedAt: string;
  }>
): Promise<{ ok: boolean; upserted: number }> {
  if (orders.length === 0) return { ok: true, upserted: 0 };
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return { ok: false, upserted: 0 };

  const payloadOrders = orders.map((o) => ({
    id: o.id,
    customer_name: o.customerName,
    phone: o.phone,
    address: o.address,
    postal_code: o.postalCode || "",
    ig_handle: o.igHandle || "",
    ig_display_name: o.igDisplayName || "",
    ig_scoped_id: o.igScopedId || "",
    item_codes: o.itemCodes,
    item_images: o.itemImages || {},
    packing_block: o.packingBlock,
    confirmed_at: o.confirmedAt,
  }));

  const rpc = await supaRpcCall<{ ok?: boolean; upserted?: number }>(
    "upsert_ig_pulled_orders",
    { orders: payloadOrders }
  );
  return rpc.ok ? { ok: true, upserted: rpc.data?.upserted ?? 0 } : { ok: false, upserted: 0 };
}

export async function patchIgPulledOrder(
  id: string,
  patch: {
    customerName?: string;
    phone?: string;
    address?: string;
    postalCode?: string;
    itemCodes?: string[];
    itemImages?: Record<string, string>;
    packingBlock?: string;
    dismissed?: boolean;
  }
): Promise<IgPulledOrderRecord | null> {
  if (!id) return null;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;

  const payload: Record<string, unknown> = { id };
  if (patch.customerName !== undefined) payload.customer_name = patch.customerName;
  if (patch.phone !== undefined) payload.phone = patch.phone;
  if (patch.address !== undefined) payload.address = patch.address;
  if (patch.postalCode !== undefined) payload.postal_code = patch.postalCode;
  if (patch.itemCodes !== undefined) payload.item_codes = patch.itemCodes;
  if (patch.itemImages !== undefined) payload.item_images = patch.itemImages;
  if (patch.packingBlock !== undefined) payload.packing_block = patch.packingBlock;
  if (patch.dismissed !== undefined) payload.dismissed = patch.dismissed;

  const rpc = await supaRpcCall<RawIgPulledOrderRow | null>(
    "patch_ig_pulled_order",
    payload
  );
  if (!rpc.ok || !rpc.data) return null;
  return mapIgPulledOrderRow(rpc.data);
}

// ==================== IG REAL-TIME BOT AUTOMATION (F QUEUE + DM SLIP AUTO-SUMMARY) ====================

export interface IgBotSettings {
  id: string;
  enableCommentFBot: boolean;
  enablePublicCommentReply: boolean;
  enableDmAutoSummary: boolean;
  enable1hReminder: boolean;
  enableAdminEchoConfirm: boolean;
  bankAccountInfo: string;
  shippingFee: number;
  updatedAt?: string;
}

export interface IgCommentQueueRecord {
  id: number;
  commentId: string;
  igPostId: string;
  productCode: string;
  productTitle: string;
  productPrice: number | null;
  commenterIgsid: string;
  commenterUsername: string;
  commenterName?: string;
  commentText: string;
  queueNumber: number;
  status: "queued" | "paid" | "confirmed" | "cancelled";
  publicReplyId?: string;
  privateDmSent: boolean;
  privateDmError?: string;
  cancelReason?: string;
  promotedFromQueue?: number | null;
  ccStrikes?: number;
  reminderSentAt?: string;
  finalWarningSentAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IgDmOrderSessionRecord {
  senderIgsid: string;
  igHandle?: string;
  itemCodes: string[];
  activePostIds: string[];
  slipUrl?: string;
  slipTransRef?: string;
  slipBankName?: string;
  slipAmount?: number | null;
  slipDateRaw?: string;
  slipReceivedAt?: string;
  shippingName?: string;
  shippingPhone?: string;
  shippingAddress?: string;
  shippingPostalCode?: string;
  addressReceivedAt?: string;
  lastOrderSeq?: number | null;
  lastSummarizedAt?: string;
  lastSummarizedSlipRef?: string;
  updatedAt: string;
}

interface RawIgBotSettingsRow {
  id?: string;
  enable_comment_f_bot?: boolean;
  enable_public_comment_reply?: boolean;
  enable_dm_auto_summary?: boolean;
  enable_1h_reminder?: boolean;
  enable_admin_echo_confirm?: boolean;
  bank_account_info?: string;
  shipping_fee?: number;
  updated_at?: string;
}

interface RawIgCommentQueueRow {
  id: number;
  comment_id: string;
  ig_post_id: string;
  product_code?: string | null;
  product_title?: string | null;
  product_price?: number | null;
  commenter_igsid?: string | null;
  commenter_username?: string | null;
  commenter_name?: string | null;
  comment_text?: string | null;
  queue_number: number;
  status?: string | null;
  public_reply_id?: string | null;
  private_dm_sent?: boolean;
  private_dm_error?: string | null;
  cancel_reason?: string | null;
  promoted_from_queue?: number | null;
  cc_strikes?: number | null;
  reminder_sent_at?: string | null;
  final_warning_sent_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface RawIgDmSessionRow {
  sender_igsid: string;
  ig_handle?: string | null;
  item_codes?: string[] | null;
  active_post_ids?: string[] | null;
  slip_url?: string | null;
  slip_trans_ref?: string | null;
  slip_bank_name?: string | null;
  slip_amount?: number | null;
  slip_date_raw?: string | null;
  slip_received_at?: string | null;
  shipping_name?: string | null;
  shipping_phone?: string | null;
  shipping_address?: string | null;
  shipping_postal_code?: string | null;
  address_received_at?: string | null;
  last_order_seq?: number | null;
  last_summarized_at?: string | null;
  last_summarized_slip_ref?: string | null;
  updated_at: string;
}

export const DEFAULT_IG_BOT_BANK_INFO = `🏦 ธนาคารกรุงไทย (ถุงเงิน / พร้อมเพย์)
ชื่อบัญชี: น.ส. ญาณิศา เนื่องโนราช (สภาพสุภาพ.สโตร์)
เลขบัญชี: (กรุณาใส่เลขบัญชีในหน้าหลังบ้าน /admin → รหัสผ่าน & แชท IG)
หรือสแกน QR ชำระบนเว็บ: https://sapapsupap-store.vercel.app`;

function mapIgBotSettings(r: RawIgBotSettingsRow | null | undefined): IgBotSettings {
  return {
    id: r?.id || "default",
    enableCommentFBot: r?.enable_comment_f_bot !== false,
    enablePublicCommentReply: Boolean(r?.enable_public_comment_reply),
    enableDmAutoSummary: r?.enable_dm_auto_summary !== false,
    enable1hReminder: r?.enable_1h_reminder !== false,
    enableAdminEchoConfirm: r?.enable_admin_echo_confirm !== false,
    bankAccountInfo:
      typeof r?.bank_account_info === "string" && r.bank_account_info.trim()
        ? r.bank_account_info
        : DEFAULT_IG_BOT_BANK_INFO,
    shippingFee:
      typeof r?.shipping_fee === "number" && Number.isFinite(r.shipping_fee) && r.shipping_fee >= 0
        ? r.shipping_fee
        : 40,
    updatedAt: r?.updated_at || undefined,
  };
}

function mapIgCommentQueueRow(r: RawIgCommentQueueRow): IgCommentQueueRecord {
  const rawStatus = r.status || "queued";
  const status: IgCommentQueueRecord["status"] =
    rawStatus === "paid" || rawStatus === "confirmed" || rawStatus === "cancelled"
      ? rawStatus
      : "queued";
  return {
    id: Number(r.id),
    commentId: r.comment_id,
    igPostId: r.ig_post_id,
    productCode: r.product_code || "",
    productTitle: r.product_title || "",
    productPrice:
      typeof r.product_price === "number" && Number.isFinite(r.product_price)
        ? r.product_price
        : null,
    commenterIgsid: r.commenter_igsid || "",
    commenterUsername: r.commenter_username || "",
    commenterName: r.commenter_name || undefined,
    commentText: r.comment_text || "",
    queueNumber: Number(r.queue_number) || 1,
    status,
    publicReplyId: r.public_reply_id || undefined,
    privateDmSent: Boolean(r.private_dm_sent),
    privateDmError: r.private_dm_error || undefined,
    cancelReason: r.cancel_reason || undefined,
    promotedFromQueue:
      typeof r.promoted_from_queue === "number" && Number.isFinite(r.promoted_from_queue)
        ? r.promoted_from_queue
        : null,
    ccStrikes:
      typeof r.cc_strikes === "number" && Number.isFinite(r.cc_strikes) ? r.cc_strikes : 0,
    reminderSentAt: r.reminder_sent_at || undefined,
    finalWarningSentAt: r.final_warning_sent_at || undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapIgDmSessionRow(r: RawIgDmSessionRow): IgDmOrderSessionRecord {
  return {
    senderIgsid: r.sender_igsid,
    igHandle: r.ig_handle || undefined,
    itemCodes: Array.isArray(r.item_codes) ? r.item_codes : [],
    activePostIds: Array.isArray(r.active_post_ids) ? r.active_post_ids : [],
    slipUrl: r.slip_url || undefined,
    slipTransRef: r.slip_trans_ref || undefined,
    slipBankName: r.slip_bank_name || undefined,
    slipAmount:
      typeof r.slip_amount === "number" && Number.isFinite(r.slip_amount) ? r.slip_amount : null,
    slipDateRaw: r.slip_date_raw || undefined,
    slipReceivedAt: r.slip_received_at || undefined,
    shippingName: r.shipping_name || undefined,
    shippingPhone: r.shipping_phone || undefined,
    shippingAddress: r.shipping_address || undefined,
    shippingPostalCode: r.shipping_postal_code || undefined,
    addressReceivedAt: r.address_received_at || undefined,
    lastOrderSeq:
      typeof r.last_order_seq === "number" && Number.isFinite(r.last_order_seq)
        ? r.last_order_seq
        : null,
    lastSummarizedAt: r.last_summarized_at || undefined,
    lastSummarizedSlipRef: r.last_summarized_slip_ref || undefined,
    updatedAt: r.updated_at,
  };
}

export async function getIgBotSettings(): Promise<IgBotSettings> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") {
    return mapIgBotSettings(null);
  }
  const rpc = await supaRpcCall<RawIgBotSettingsRow>("get_ig_bot_settings", {});
  return mapIgBotSettings(rpc.ok ? rpc.data : null);
}

export async function updateIgBotSettings(patch: {
  enableCommentFBot?: boolean;
  enablePublicCommentReply?: boolean;
  enableDmAutoSummary?: boolean;
  enable1hReminder?: boolean;
  enableAdminEchoConfirm?: boolean;
  bankAccountInfo?: string;
  shippingFee?: number;
}): Promise<IgBotSettings | null> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;
  const payload: Record<string, unknown> = {};
  if (patch.enableCommentFBot !== undefined) {
    payload.enable_comment_f_bot = patch.enableCommentFBot;
  }
  if (patch.enablePublicCommentReply !== undefined) {
    payload.enable_public_comment_reply = patch.enablePublicCommentReply;
  }
  if (patch.enableDmAutoSummary !== undefined) {
    payload.enable_dm_auto_summary = patch.enableDmAutoSummary;
  }
  if (patch.enable1hReminder !== undefined) {
    payload.enable_1h_reminder = patch.enable1hReminder;
  }
  if (patch.enableAdminEchoConfirm !== undefined) {
    payload.enable_admin_echo_confirm = patch.enableAdminEchoConfirm;
  }
  if (patch.bankAccountInfo !== undefined) {
    payload.bank_account_info = patch.bankAccountInfo;
  }
  if (patch.shippingFee !== undefined) {
    payload.shipping_fee = Math.max(0, Math.round(patch.shippingFee));
  }
  const rpc = await supaRpcCall<RawIgBotSettingsRow>("update_ig_bot_settings", payload);
  return rpc.ok && rpc.data ? mapIgBotSettings(rpc.data) : null;
}

export async function enqueueIgCommentF(params: {
  commentId: string;
  igPostId: string;
  productCode: string;
  productTitle: string;
  productPrice: number | null;
  commenterIgsid: string;
  commenterUsername: string;
  commenterName?: string;
  commentText: string;
  minQueueNumber?: number;
  forceQueueNumber?: number;
  createdAt?: string;
}): Promise<{ duplicate: boolean; reason?: string; row: IgCommentQueueRecord | null }> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") {
    return { duplicate: false, row: null };
  }
  const payload: Record<string, unknown> = {
    comment_id: params.commentId,
    ig_post_id: params.igPostId,
    product_code: params.productCode,
    product_title: params.productTitle,
    product_price: params.productPrice,
    commenter_igsid: params.commenterIgsid,
    commenter_username: params.commenterUsername,
    commenter_name: params.commenterName || "",
    comment_text: params.commentText,
  };
  if (
    typeof params.minQueueNumber === "number" &&
    Number.isInteger(params.minQueueNumber) &&
    params.minQueueNumber >= 1
  ) {
    payload.min_queue_number = params.minQueueNumber;
  }
  if (
    typeof params.forceQueueNumber === "number" &&
    Number.isInteger(params.forceQueueNumber) &&
    params.forceQueueNumber >= 1
  ) {
    payload.force_queue_number = params.forceQueueNumber;
  }
  if (params.createdAt) {
    payload.created_at = params.createdAt;
  }
  const rpc = await supaRpcCall<{
    duplicate?: boolean;
    reason?: string;
    row?: RawIgCommentQueueRow | null;
  }>("enqueue_ig_comment_f", payload);
  if (!rpc.ok || !rpc.data) {
    return { duplicate: false, row: null };
  }
  return {
    duplicate: Boolean(rpc.data.duplicate),
    reason: rpc.data.reason,
    row: rpc.data.row ? mapIgCommentQueueRow(rpc.data.row) : null,
  };
}

export async function updateIgCommentQueue(params: {
  id?: number;
  commentId?: string;
  publicReplyId?: string;
  privateDmSent?: boolean;
  privateDmError?: string;
  status?: IgCommentQueueRecord["status"];
  queueNumber?: number;
}): Promise<IgCommentQueueRecord | null> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;
  const payload: Record<string, unknown> = {};
  if (params.id !== undefined) payload.id = params.id;
  if (params.commentId !== undefined) payload.comment_id = params.commentId;
  if (params.publicReplyId !== undefined) payload.public_reply_id = params.publicReplyId;
  if (params.privateDmSent !== undefined) payload.private_dm_sent = params.privateDmSent;
  if (params.privateDmError !== undefined) payload.private_dm_error = params.privateDmError;
  if (params.status !== undefined) payload.status = params.status;
  if (
    typeof params.queueNumber === "number" &&
    Number.isInteger(params.queueNumber) &&
    params.queueNumber >= 1
  ) {
    payload.queue_number = params.queueNumber;
  }
  const rpc = await supaRpcCall<RawIgCommentQueueRow | null>("update_ig_comment_queue", payload);
  return rpc.ok && rpc.data ? mapIgCommentQueueRow(rpc.data) : null;
}

export async function listIgCommentQueues(options?: {
  limit?: number;
  commenterIgsid?: string;
  commenterUsername?: string;
  onlyActive?: boolean;
}): Promise<IgCommentQueueRecord[]> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return [];
  const rpc = await supaRpcCall<RawIgCommentQueueRow[]>("list_ig_comment_queues", {
    limit: Math.min(Math.max(options?.limit ?? 80, 1), 300),
    commenter_igsid: options?.commenterIgsid || "",
    commenter_username: options?.commenterUsername || "",
    only_active: options?.onlyActive ? "true" : "false",
  });
  if (!rpc.ok || !Array.isArray(rpc.data)) return [];
  return rpc.data.map(mapIgCommentQueueRow);
}

export async function markIgCommentQueuesPaid(params: {
  commenterIgsid?: string;
  commenterUsername?: string;
}): Promise<boolean> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return false;
  const rpc = await supaRpcCall<{ ok?: boolean }>("mark_ig_comment_queues_paid", {
    commenter_igsid: params.commenterIgsid || "",
    commenter_username: params.commenterUsername || "",
  });
  return Boolean(rpc.ok);
}

export async function listIgPostActiveQueues(igPostId: string): Promise<IgCommentQueueRecord[]> {
  if (!igPostId) return [];
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return [];
  const rpc = await supaRpcCall<RawIgCommentQueueRow[]>("list_ig_post_active_queues", {
    ig_post_id: igPostId,
  });
  if (!rpc.ok || !Array.isArray(rpc.data)) return [];
  return rpc.data.map(mapIgCommentQueueRow);
}

export async function listIgPostAllQueues(igPostId: string): Promise<IgCommentQueueRecord[]> {
  if (!igPostId) return [];
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return [];
  const rpc = await supaRpcCall<RawIgCommentQueueRow[]>("list_ig_post_all_queues", {
    ig_post_id: igPostId,
  });
  if (!rpc.ok || !Array.isArray(rpc.data)) return [];
  return rpc.data.map(mapIgCommentQueueRow);
}

export async function getIgCommenterCcStrikes(params: {
  commenterIgsid?: string;
  commenterUsername?: string;
}): Promise<number> {
  if (!params.commenterIgsid && !params.commenterUsername) return 0;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return 0;
  const rpc = await supaRpcCall<{ strikes?: number }>("get_ig_commenter_cc_strikes", {
    commenter_igsid: params.commenterIgsid || "",
    commenter_username: params.commenterUsername || "",
  });
  return rpc.ok && typeof rpc.data?.strikes === "number" ? rpc.data.strikes : 0;
}

export async function cancelAndPromoteIgQueue(params: {
  id?: number;
  commentId?: string;
  cancelReason: "deleted_comment" | "admin_cancelled";
}): Promise<{
  ok: boolean;
  reason?: string;
  cancelledRow: IgCommentQueueRecord | null;
  promotedRow: IgCommentQueueRecord | null;
  ccStrikes: number;
}> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") {
    return { ok: false, cancelledRow: null, promotedRow: null, ccStrikes: 0 };
  }
  const payload: Record<string, unknown> = { cancel_reason: params.cancelReason };
  if (params.id !== undefined) payload.id = params.id;
  if (params.commentId !== undefined) payload.comment_id = params.commentId;

  const rpc = await supaRpcCall<{
    ok?: boolean;
    reason?: string;
    cancelled_row?: RawIgCommentQueueRow | null;
    promoted_row?: RawIgCommentQueueRow | null;
    cc_strikes?: number;
  }>("cancel_and_promote_ig_queue", payload);

  if (!rpc.ok || !rpc.data) {
    return { ok: false, cancelledRow: null, promotedRow: null, ccStrikes: 0 };
  }
  return {
    ok: Boolean(rpc.data.ok),
    reason: rpc.data.reason,
    cancelledRow: rpc.data.cancelled_row ? mapIgCommentQueueRow(rpc.data.cancelled_row) : null,
    promotedRow: rpc.data.promoted_row ? mapIgCommentQueueRow(rpc.data.promoted_row) : null,
    ccStrikes: typeof rpc.data.cc_strikes === "number" ? rpc.data.cc_strikes : 0,
  };
}

export async function listIgQueuesNeedingReminder(): Promise<IgCommentQueueRecord[]> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return [];
  const rpc = await supaRpcCall<RawIgCommentQueueRow[]>("list_ig_queues_needing_reminder", {});
  if (!rpc.ok || !Array.isArray(rpc.data)) return [];
  return rpc.data.map(mapIgCommentQueueRow);
}

export async function markIgQueuesReminded(ids: number[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return false;
  const rpc = await supaRpcCall<{ ok?: boolean }>("mark_ig_queues_reminded", { ids });
  return Boolean(rpc.ok);
}

export async function listIgQueuesNeedingFinalWarning(): Promise<IgCommentQueueRecord[]> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return [];
  const rpc = await supaRpcCall<RawIgCommentQueueRow[]>(
    "list_ig_queues_needing_final_warning",
    {}
  );
  if (!rpc.ok || !Array.isArray(rpc.data)) return [];
  return rpc.data.map(mapIgCommentQueueRow);
}

export async function markIgQueuesFinalWarned(ids: number[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return false;
  const rpc = await supaRpcCall<{ ok?: boolean }>("mark_ig_queues_final_warned", { ids });
  return Boolean(rpc.ok);
}

export async function listIgQueuesOverdueAfterFinalWarning(): Promise<IgCommentQueueRecord[]> {
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return [];
  const rpc = await supaRpcCall<RawIgCommentQueueRow[]>(
    "list_ig_queues_overdue_after_final_warning",
    {}
  );
  if (!rpc.ok || !Array.isArray(rpc.data)) return [];
  return rpc.data.map(mapIgCommentQueueRow);
}

export async function getIgDmSession(senderIgsid: string): Promise<IgDmOrderSessionRecord | null> {
  if (!senderIgsid) return null;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;
  const rpc = await supaRpcCall<RawIgDmSessionRow | null>("get_ig_dm_session", {
    sender_igsid: senderIgsid,
  });
  return rpc.ok && rpc.data ? mapIgDmSessionRow(rpc.data) : null;
}

export async function upsertIgDmSession(params: {
  senderIgsid: string;
  igHandle?: string;
  itemCodes?: string[];
  activePostIds?: string[];
  resetCodes?: boolean;
  slipUrl?: string;
  slipTransRef?: string;
  slipBankName?: string;
  slipAmount?: number | null;
  slipDateRaw?: string;
  slipReceivedAt?: string;
  shippingName?: string;
  shippingPhone?: string;
  shippingAddress?: string;
  shippingPostalCode?: string;
  addressReceivedAt?: string;
  lastOrderSeq?: number | null;
  lastSummarizedAt?: string;
  lastSummarizedSlipRef?: string;
}): Promise<IgDmOrderSessionRecord | null> {
  if (!params.senderIgsid) return null;
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") return null;
  const payload: Record<string, unknown> = {
    sender_igsid: params.senderIgsid,
  };
  if (params.igHandle !== undefined) payload.ig_handle = params.igHandle;
  if (params.itemCodes !== undefined) payload.item_codes = params.itemCodes;
  if (params.activePostIds !== undefined) payload.active_post_ids = params.activePostIds;
  if (params.resetCodes !== undefined) payload.reset_codes = params.resetCodes;
  if (params.slipUrl !== undefined) payload.slip_url = params.slipUrl;
  if (params.slipTransRef !== undefined) payload.slip_trans_ref = params.slipTransRef;
  if (params.slipBankName !== undefined) payload.slip_bank_name = params.slipBankName;
  if (params.slipAmount !== undefined) payload.slip_amount = params.slipAmount;
  if (params.slipDateRaw !== undefined) payload.slip_date_raw = params.slipDateRaw;
  if (params.slipReceivedAt !== undefined) payload.slip_received_at = params.slipReceivedAt;
  if (params.shippingName !== undefined) payload.shipping_name = params.shippingName;
  if (params.shippingPhone !== undefined) payload.shipping_phone = params.shippingPhone;
  if (params.shippingAddress !== undefined) payload.shipping_address = params.shippingAddress;
  if (params.shippingPostalCode !== undefined) {
    payload.shipping_postal_code = params.shippingPostalCode;
  }
  if (params.addressReceivedAt !== undefined) {
    payload.address_received_at = params.addressReceivedAt;
  }
  if (params.lastOrderSeq !== undefined) payload.last_order_seq = params.lastOrderSeq;
  if (params.lastSummarizedAt !== undefined) payload.last_summarized_at = params.lastSummarizedAt;
  if (params.lastSummarizedSlipRef !== undefined) {
    payload.last_summarized_slip_ref = params.lastSummarizedSlipRef;
  }

  const rpc = await supaRpcCall<RawIgDmSessionRow | null>("upsert_ig_dm_session", payload);
  return rpc.ok && rpc.data ? mapIgDmSessionRow(rpc.data) : null;
}

export async function nextDailyIgOrderSeq(): Promise<{ bkkDate: string; seq: number }> {
  const fallbackDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    new Date()
  );
  const supa = getSupabaseConfig();
  if (supa?.mode !== "rpc_bridge") {
    return { bkkDate: fallbackDate, seq: 1 };
  }
  const rpc = await supaRpcCall<{ bkk_date?: string; seq?: number }>("next_daily_ig_order_seq", {});
  if (rpc.ok && typeof rpc.data?.seq === "number") {
    return {
      bkkDate: rpc.data.bkk_date || fallbackDate,
      seq: rpc.data.seq,
    };
  }
  return { bkkDate: fallbackDate, seq: 1 };
}
