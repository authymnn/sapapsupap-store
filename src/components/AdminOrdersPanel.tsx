"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Database,
  DownloadCloud,
  ExternalLink,
  History,
  Instagram,
  Loader2,
  MapPin,
  MessageCircle,
  PackageCheck,
  Phone,
  Receipt,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Truck,
  Users,
  XCircle,
} from "lucide-react";
import type { CustomerProfile, WebOrderRecord } from "@/lib/web-orders";
import { AdminShippingConfirmPanel } from "./AdminShippingConfirmPanel";
import { CustomerDetailModal } from "./CustomerDetailModal";
import { OrderDetailSlipModal } from "./OrderDetailSlipModal";
import { ShippingBatchModal } from "./ShippingBatchModal";

interface BackendStatus {
  kind: "supabase" | "vercel-blob" | "local";
  label: string;
  hasTelegram: boolean;
  hasBankSlipApi: boolean;
  bankSlipProvider: "easyslip" | "slipok" | null;
  hasAiVision?: boolean;
  aiVisionProvider?: string | null;
}

interface AdminOrdersPanelProps {
  onOrdersSummary?: (summary: {
    totalOrders: number;
    pendingOrders: number;
    totalCustomers: number;
  }) => void;
  onOrderMutated?: (
    orderId: string,
    action: "confirm_sold" | "cancel_release",
    itemIds: string[]
  ) => void;
}

const ORDER_STATUS_META: Record<
  WebOrderRecord["status"],
  { label: string; className: string }
> = {
  pending_payment: {
    label: "รอโอน (ล็อก 10 นาที)",
    className:
      "bg-sky-50 text-sky-900 border-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800/70",
  },
  paid_pending_review: {
    label: "รอยืนยัน",
    className:
      "bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800/70",
  },
  paid_verified: {
    label: "สลิปตรงยอด · รอยืนยัน",
    className:
      "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70",
  },
  confirmed: {
    label: "ยืนยัน SOLD",
    className:
      "bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-600 dark:text-white",
  },
  cancelled: {
    label: "ยกเลิกแล้ว",
    className:
      "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70",
  },
};

function isPendingOrder(o: WebOrderRecord): boolean {
  return (
    o.status === "paid_pending_review" ||
    o.status === "paid_verified" ||
    o.status === "pending_payment"
  );
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: "Asia/Bangkok",
      day: "numeric",
      month: "short",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminOrdersPanel({
  onOrdersSummary,
  onOrderMutated,
}: AdminOrdersPanelProps = {}) {
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<"pending" | "shipping" | "orders" | "customers">("pending");
  const [shippingMounted, setShippingMounted] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<"all" | "confirmed" | "cancelled">("all");
  const [orders, setOrders] = useState<WebOrderRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [totalCustomers, setTotalCustomers] = useState<number>(0);
  const [backend, setBackend] = useState<BackendStatus | null>(null);
  const [query, setQuery] = useState("");
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [sendingTgId, setSendingTgId] = useState<string | null>(null);
  const [testingTg, setTestingTg] = useState(false);
  const [importingIg, setImportingIg] = useState(false);
  const [importCursor, setImportCursor] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerProfile | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<WebOrderRecord | null>(null);
  const [customerSort, setCustomerSort] = useState<"orders" | "spent" | "recent">("orders");
  const [customerVisibleCount, setCustomerVisibleCount] = useState(40);

  const reportSummary = useCallback(
    (orderList: WebOrderRecord[], custTotal: number) => {
      if (!onOrdersSummary) return;
      const pendingOrders = orderList.filter(isPendingOrder).length;
      onOrdersSummary({
        totalOrders: orderList.length,
        pendingOrders,
        totalCustomers: custTotal,
      });
    },
    [onOrdersSummary]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/orders", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        const orderList: WebOrderRecord[] = Array.isArray(data.orders) ? data.orders : [];
        const custList: CustomerProfile[] = Array.isArray(data.customers) ? data.customers : [];
        const custTotal =
          typeof data.totalCustomers === "number" ? data.totalCustomers : custList.length;
        setOrders(orderList);
        setCustomers(custList);
        setTotalCustomers(custTotal);
        setBackend(data.backend ?? null);
        reportSummary(orderList, custTotal);
      } else {
        setFeedback({ type: "err", text: data?.error || "โหลดรายการออเดอร์ไม่สำเร็จ" });
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
    } finally {
      setLoading(false);
    }
  }, [reportSummary]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const buildOrderPackingText = (order: WebOrderRecord) => {
    const postal = order.customer.postalCode?.trim() || "";
    const addr = postal
      ? `${order.customer.address.replace(new RegExp(`\\s*${postal}\\.?\\s*$`), "").trim()} ${postal}.`
      : `${order.customer.address.trim()}.`;
    const codes = order.items.map((i) => i.code).join(", ");
    return `${order.customer.name.trim()}\n${addr}  ${order.customer.phone}\n\n${codes}`;
  };

  const handleOrderAction = async (
    order: WebOrderRecord,
    action: "confirm_sold" | "cancel_release" | "resend_ig_dm"
  ) => {
    const orderId = order.orderId;
    setBusyOrderId(orderId);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, action }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "อัปเดตสถานะไม่สำเร็จ" });
        return;
      }

      const nextOrders = orders.map((o) => (o.orderId === orderId ? data.order : o));
      setOrders(nextOrders);
      setSelectedOrder((prev) => (prev?.orderId === orderId ? data.order : prev));
      reportSummary(nextOrders, totalCustomers);
      if (action === "confirm_sold" || action === "cancel_release") {
        onOrderMutated?.(
          orderId,
          action,
          order.items.map((it) => it.id)
        );
      }

      const igHandleText = data.igDmHandle ? `@${data.igDmHandle}` : "ลูกค้า";
      const dmNote = data.igDmConfirmed
        ? `ส่งแชทยืนยันเข้า IG ${igHandleText} แล้ว`
        : data.igDmReason === "outside_24h"
        ? `แชท IG ${igHandleText} เกิน 24 ชม. (รอลูกค้าทักมาแล้วกดส่งซ้ำได้)`
        : data.igDmReason === "no_igsid"
        ? `ยังไม่พบแชท IG ของ ${igHandleText} (รอลูกค้าทักมา 1 ครั้งแล้วกดส่งซ้ำได้)`
        : data.igDmError
        ? `ส่งแชท IG ไม่สำเร็จ (${data.igDmError})`
        : "";

      if (action === "resend_ig_dm") {
        setFeedback({
          type: data.igDmConfirmed ? "ok" : "err",
          text: dmNote || "ไม่สามารถส่งแชท IG ได้",
        });
        return;
      }

      const deletedCount = typeof data.igBotDeletedCount === "number" ? data.igBotDeletedCount : 0;
      const soldCodes: string[] = Array.isArray(data.igBotSoldPostedCodes)
        ? data.igBotSoldPostedCodes
        : [];
      const igErrors: Array<{ code: string; error: string }> = Array.isArray(data.igBotErrors)
        ? data.igBotErrors
        : [];

      if (action === "confirm_sold") {
        const parts = [`ยืนยัน #${orderId} ล็อก SOLD บนเว็บแล้ว`];
        if (deletedCount > 0) parts.push(`ลบเม้นต์ติดจอง IG ${deletedCount}`);
        if (soldCodes.length > 0) parts.push(`เม้นต์ 🤖 ❌SOLD❌ (${soldCodes.join(", ")})`);
        if (dmNote) parts.push(dmNote);
        if (igErrors.length > 0) parts.push(`(เม้นต์ IG: ${igErrors[0].error})`);
        setFeedback({ type: "ok", text: parts.join(" · ") });
      } else {
        const parts = [`ยกเลิก #${orderId} คืนสต็อกพร้อมส่งแล้ว`];
        if (deletedCount > 0) {
          parts.push(`ลบเม้นต์ 🤖 บน IG แล้ว (${deletedCount})`);
        } else if (typeof data.igBotAlreadyGoneCount === "number" && data.igBotAlreadyGoneCount > 0) {
          parts.push("เม้นต์ 🤖 บน IG ถูกลบไว้ก่อนแล้ว");
        }
        if (igErrors.length > 0) parts.push(`(IG: ${igErrors[0].error})`);
        setFeedback({ type: "ok", text: parts.join(" · ") });
      }
    } catch {
      setFeedback({ type: "err", text: "เกิดข้อผิดพลาดในการเชื่อมต่อ" });
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleSendLabelsToTelegram = async (
    keyId: string,
    title: string,
    orderList: WebOrderRecord[]
  ) => {
    if (orderList.length === 0) return;
    setSendingTgId(keyId);
    setFeedback(null);
    try {
      const batchText =
        orderList.length === 1
          ? `ที่อยู่จัดส่ง:\n${buildOrderPackingText(orderList[0])}`
          : [...orderList]
              .reverse()
              .map((o, idx) => `${idx + 1}.\nที่อยู่จัดส่ง:\n${buildOrderPackingText(o)}`)
              .join("\n\n");

      const res = await fetch("/api/admin/shipping-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          count: orderList.length,
          batchText,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งป้ายจ่าหน้าเข้า Telegram ไม่สำเร็จ" });
        return;
      }
      setFeedback({
        type: "ok",
        text: `ส่งป้ายจ่าหน้า (${orderList.length} ออเดอร์) เข้ากลุ่ม Telegram แล้ว (แตะข้อความใน Telegram เพื่อก๊อปได้เลย)`,
      });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อ Telegram ไม่สำเร็จ" });
    } finally {
      setSendingTgId(null);
    }
  };

  const handleImportFromIg = async (continueFromCursor = false) => {
    setImportingIg(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/import-ig-customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          maxPages: 12,
          nextCursor: continueFromCursor ? importCursor : null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({
          type: "err",
          text: data?.error || "ดึงข้อมูลลูกค้าจากแชท IG ไม่สำเร็จ",
        });
        return;
      }
      const r = data.result;
      setImportCursor(r.hasMore ? r.nextCursor : null);
      setFeedback({
        type: "ok",
        text: `สแกนแชท IG ${r.conversationsScanned} ห้อง → บันทึกลูกค้า ${r.customersImported} รายแล้ว${
          r.hasMore ? " (กด 'ดึงต่อ' ได้)" : " (ครบแล้ว)"
        }`,
      });
      setSubTab("customers");
      await loadData();
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อระบบดึงแชท IG ไม่สำเร็จ" });
    } finally {
      setImportingIg(false);
    }
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleTestTelegram = async () => {
    setTestingTg(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "test_telegram" }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งข้อความทดสอบ Telegram ไม่สำเร็จ" });
      } else {
        setFeedback({
          type: "ok",
          text: data.message || "ส่งข้อความทดสอบเข้ากลุ่ม Telegram แล้ว",
        });
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อ Telegram ไม่สำเร็จ" });
    } finally {
      setTestingTg(false);
    }
  };

  const pendingOrdersList = useMemo(() => orders.filter(isPendingOrder), [orders]);

  const filterBySearch = useCallback(
    (list: WebOrderRecord[]) => {
      const q = query.trim().toLowerCase();
      if (!q) return list;
      return list.filter((o) => {
        const hay = [
          o.orderId,
          o.customer.name,
          o.customer.phone,
          o.customer.address,
          o.customer.igHandle || "",
          o.slip?.transRef || "",
          ...o.items.map((i) => `${i.code} ${i.title}`),
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      });
    },
    [query]
  );

  const visibleOrders = useMemo(() => {
    if (subTab === "pending") {
      return filterBySearch(pendingOrdersList);
    }
    const base =
      historyFilter === "all"
        ? orders
        : orders.filter((o) => o.status === historyFilter);
    return filterBySearch(base);
  }, [subTab, pendingOrdersList, orders, historyFilter, filterBySearch]);

  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = !q
      ? [...customers]
      : customers.filter((c) => {
          const hay = `${c.phone} ${c.name} ${c.address} ${c.postalCode || ""} ${c.igHandle || ""} ${(c.igItemCodes || []).join(" ")}`.toLowerCase();
          return hay.includes(q);
        });

    const getSpent = (c: CustomerProfile) => (c.webTotalSpent ?? 0) + (c.igTotalSpent ?? 0);
    if (customerSort === "spent") {
      base.sort((a, b) => getSpent(b) - getSpent(a) || b.orderCount - a.orderCount);
    } else if (customerSort === "recent") {
      base.sort(
        (a, b) =>
          new Date(b.lastOrderAt || b.updatedAt || 0).getTime() -
          new Date(a.lastOrderAt || a.updatedAt || 0).getTime()
      );
    } else {
      base.sort((a, b) => b.orderCount - a.orderCount || getSpent(b) - getSpent(a));
    }
    return base;
  }, [customers, query, customerSort]);

  const handleCustomerUpdated = (updated: CustomerProfile) => {
    setCustomers((prev) => prev.map((c) => (c.phone === updated.phone ? updated : c)));
    setSelectedCustomer(updated);
  };

  return (
    <section className="space-y-3.5">
      {/* Compact System Bar & Quick Actions */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs sm:p-4 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
            {backend && (
              <>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <Database className="h-3 w-3" />
                  <span>{backend.kind === "supabase" ? "Supabase" : backend.kind}</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 ${
                    backend.hasTelegram
                      ? "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300"
                      : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300"
                  }`}
                >
                  <Send className="h-3 w-3" />
                  <span>{backend.hasTelegram ? "Telegram พร้อม" : "ยังไม่ตั้งค่า TG"}</span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <ShieldCheck className="h-3 w-3" />
                  <span>
                    {backend.hasAiVision ? "ตรวจสลิปอัตโนมัติ + Mini-QR" : "Mini-QR กันซ้ำ"}
                  </span>
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setBatchModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white shadow-2xs transition hover:bg-emerald-700"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              <span>สรุปรอบส่ง</span>
            </button>
            <button
              type="button"
              onClick={() => void handleImportFromIg(false)}
              disabled={importingIg}
              className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-2xs transition hover:brightness-105 disabled:opacity-50"
            >
              {importingIg ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <DownloadCloud className="h-3.5 w-3.5" />
              )}
              <span>{importingIg ? "กำลังดึง..." : "ดึงลูกค้า IG"}</span>
            </button>
            {importCursor && (
              <button
                type="button"
                onClick={() => void handleImportFromIg(true)}
                disabled={importingIg}
                className="inline-flex items-center gap-1 rounded-xl border border-pink-300 bg-pink-50 px-2.5 py-1.5 text-[11px] font-bold text-pink-800 dark:border-pink-800 dark:bg-pink-950/40 dark:text-pink-300"
              >
                <Instagram className="h-3 w-3" />
                <span>ดึงต่อ</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleTestTelegram}
              disabled={testingTg}
              className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-sky-700 disabled:opacity-50"
            >
              {testingTg ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Send className="h-3 w-3" />
              )}
              <span>เทส TG</span>
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              aria-label="รีเฟรชออเดอร์"
              className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-[11px] font-bold text-[#181715] transition hover:border-[#181715] dark:border-[#34312D] dark:bg-[#24221F] dark:text-stone-200 dark:hover:border-stone-500"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              <span>รีเฟรช</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`mt-2.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300"
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* 4 Sub-tabs (รอยืนยัน / ยืนยันจัดส่ง / ทั้งหมด / ลูกค้า) + Search */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={() => setSubTab("pending")}
            className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition sm:px-3.5 ${
              subTab === "pending"
                ? "bg-amber-500 text-white shadow-2xs"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50 dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26] dark:hover:bg-[#24221F]"
            }`}
          >
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">รอยืนยัน ({pendingOrdersList.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShippingMounted(true);
              setSubTab("shipping");
            }}
            className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition sm:px-3.5 ${
              subTab === "shipping"
                ? "bg-emerald-600 text-white shadow-2xs"
                : "bg-white text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-50 dark:bg-[#191816] dark:text-emerald-300 dark:ring-emerald-900/60 dark:hover:bg-emerald-950/40"
            }`}
          >
            <Truck className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">ยืนยันจัดส่ง</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab("orders")}
            className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition sm:px-3.5 ${
              subTab === "orders"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50 dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26] dark:hover:bg-[#24221F]"
            }`}
          >
            <PackageCheck className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">ทั้งหมด ({orders.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab("customers")}
            className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition sm:px-3.5 ${
              subTab === "customers"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50 dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26] dark:hover:bg-[#24221F]"
            }`}
          >
            <Users className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">ลูกค้า ({totalCustomers || customers.length})</span>
          </button>
        </div>

        {subTab !== "shipping" && (
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ค้นหาเบอร์, ชื่อ, รหัส, L239..."
              className="w-full rounded-xl border border-[#DFD8CC] bg-white py-2 pr-3 pl-8 text-xs text-[#181715] placeholder:text-stone-400 focus:border-[#181715] focus:outline-none dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100 dark:focus:border-[#F3EFE8]"
            />
          </div>
        )}
      </div>

      {/* Persistent-mount Shipping Confirmation Sub-tab (keeps pulled IG orders alive when switching tabs!) */}
      {shippingMounted && (
        <div className={subTab === "shipping" ? "block" : "hidden"}>
          <AdminShippingConfirmPanel />
        </div>
      )}

      {/* History Status Filter Chips (only on "ทั้งหมด" tab) */}
      {subTab === "orders" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            {(
              [
                { id: "all", label: `ทุกสถานะ (${orders.length})` },
                {
                  id: "confirmed",
                  label: `ยืนยันแล้ว (${orders.filter((o) => o.status === "confirmed").length})`,
                },
                {
                  id: "cancelled",
                  label: `ยกเลิกแล้ว (${orders.filter((o) => o.status === "cancelled").length})`,
                },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setHistoryFilter(chip.id)}
                className={`rounded-full px-3 py-1 transition ${
                  historyFilter === chip.id
                    ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                    : "bg-white text-stone-600 ring-1 ring-[#E6E0D5] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26]"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {visibleOrders.length > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(
                    "bulk_copy_orders",
                    [...visibleOrders]
                      .reverse()
                      .map((o, i) => `${i + 1}.\nที่อยู่จัดส่ง:\n${buildOrderPackingText(o)}`)
                      .join("\n\n")
                  )
                }
                className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-white px-2.5 py-1 text-[11px] font-bold text-[#181715] dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-200"
              >
                {copiedId === "bulk_copy_orders" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    <span>ก๊อปรวมแล้ว</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>ก๊อปจ่าหน้ารวม ({visibleOrders.length})</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={sendingTgId === "bulk_orders"}
                onClick={() =>
                  void handleSendLabelsToTelegram(
                    "bulk_orders",
                    "สรุปป้ายจ่าหน้าออเดอร์เว็บ",
                    visibleOrders
                  )
                }
                className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-50"
              >
                {sendingTgId === "bulk_orders" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
                <span>ส่งเข้า TG</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Pending Quick Summary Bar */}
      {subTab === "pending" && visibleOrders.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs dark:border-amber-800/70 dark:bg-amber-950/40">
          <span className="font-bold text-amber-900 dark:text-amber-200">
            มี {visibleOrders.length} ออเดอร์รอยืนยัน / ตรวจสอบยอดถุงเงิน
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                void handleCopyText(
                  "bulk_copy_pending",
                  [...visibleOrders]
                    .reverse()
                    .map((o, i) => `${i + 1}.\nที่อยู่จัดส่ง:\n${buildOrderPackingText(o)}`)
                    .join("\n\n")
                )
              }
              className="inline-flex items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-[11px] font-bold text-[#181715] ring-1 ring-amber-200 dark:bg-[#191816] dark:text-stone-100 dark:ring-amber-800/70"
            >
              {copiedId === "bulk_copy_pending" ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                  <span>ก๊อปรวมแล้ว</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>ก๊อปจ่าหน้ารวม ({visibleOrders.length})</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={sendingTgId === "bulk_pending"}
              onClick={() =>
                void handleSendLabelsToTelegram(
                  "bulk_pending",
                  "สรุปป้ายจ่าหน้า (ออเดอร์รอยืนยัน)",
                  visibleOrders
                )
              }
              className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-50"
            >
              {sendingTgId === "bulk_pending" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Send className="h-3 w-3" />
              )}
              <span>ส่งสรุปเข้า TG</span>
            </button>
          </div>
        </div>
      )}

      {subTab === "shipping" ? null : loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-[#E6E0D5] bg-white py-12 text-xs font-semibold text-stone-500 dark:border-[#2C2A26] dark:bg-[#191816] dark:text-stone-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          กำลังโหลดข้อมูล...
        </div>
      ) : subTab === "pending" || subTab === "orders" ? (
        visibleOrders.length === 0 ? (
          <div className="rounded-2xl border border-[#E6E0D5] bg-white py-12 text-center dark:border-[#2C2A26] dark:bg-[#191816]">
            <p className="text-sm font-bold text-stone-700 dark:text-stone-200">
              {subTab === "pending"
                ? "ไม่มีออเดอร์ค้างรอยืนยัน 🎉"
                : "ยังไม่มีออเดอร์ในหมวดนี้"}
            </p>
            <p className="mt-1 px-4 text-xs text-stone-500 dark:text-stone-400">
              {subTab === "pending"
                ? "เมื่อลูกค้าสแกนจ่ายผ่านเว็บ รายการใหม่จะมาขึ้นที่หน้านี้เพื่อให้กดยืนยัน SOLD หรือยกเลิก"
                : "กดแท็บ รอยืนยัน หรือดูประวัติออเดอร์ทั้งหมดได้ที่นี่"}
            </p>
            {subTab === "pending" && orders.length > 0 && (
              <button
                type="button"
                onClick={() => setSubTab("orders")}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#181715] px-4 py-1.5 text-xs font-bold text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
              >
                <span>ดูประวัติออเดอร์ทั้งหมด ({orders.length})</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleOrders.map((order) => {
              const statusMeta = ORDER_STATUS_META[order.status];
              const isBusy = busyOrderId === order.orderId;
              const isSendingTg = sendingTgId === order.orderId;
              return (
                <div
                  key={order.orderId}
                  className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs sm:p-4 dark:border-[#2C2A26] dark:bg-[#191816]"
                >
                  {/* Header (clickable to open Slip & Detail Pop-up) */}
                  <div
                    onClick={() => setSelectedOrder(order)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedOrder(order);
                      }
                    }}
                    className="flex cursor-pointer items-start justify-between gap-2 border-b border-[#F2EDE4] pb-2.5 transition hover:opacity-85 dark:border-[#282623]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-display text-sm font-black text-[#181715] dark:text-[#F5F2EB]">
                          #{order.orderId}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                        {order.telegramNotifiedAt && (
                          <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                            TG แล้ว
                          </span>
                        )}
                        {order.slip?.igDmConfirmedAt && (
                          <span className="rounded-full bg-pink-50 px-2 py-0.5 text-[10px] font-bold text-pink-700 dark:bg-pink-950/50 dark:text-pink-300">
                            ส่งแชท IG{order.slip.igDmConfirmedHandle ? ` @${order.slip.igDmConfirmedHandle}` : ""} แล้ว
                          </span>
                        )}
                        {order.slip?.igBotSoldComments && order.slip.igBotSoldComments.length > 0 ? (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                            🤖 SOLD บน IG
                          </span>
                        ) : order.slip?.igBotComments &&
                          order.slip.igBotComments.length > 0 &&
                          !order.slip.igBotCommentsDeletedAt ? (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                            🤖 ติดจองบน IG
                          </span>
                        ) : order.status === "cancelled" && order.slip?.igBotCommentsDeletedAt ? (
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-bold text-stone-600 dark:bg-[#262421] dark:text-stone-400">
                            ลบเม้นต์ IG แล้ว
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 truncate text-[11px] text-stone-500 dark:text-stone-400">
                        {formatDateTime(order.createdAt)}
                        {order.slip ? ` · ${order.slip.sendingBankName}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-display text-base font-black text-emerald-700 sm:text-lg dark:text-emerald-400">
                        ฿{order.grandTotal.toLocaleString()}
                      </p>
                      <p className="text-[10px] text-stone-500 dark:text-stone-400">
                        ฿{order.subtotal.toLocaleString()} + ส่ง ฿{order.shippingFee}
                      </p>
                    </div>
                  </div>

                  {/* Customer & Items */}
                  <div className="mt-2.5 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    <div className="rounded-xl bg-[#FAF8F4] p-2.5 text-xs dark:bg-[#22201D]">
                      <p className="font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                        {order.customer.name}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                        <Phone className="h-3 w-3 shrink-0" />
                        <span>{order.customer.phone}</span>
                        {order.customer.igHandle && (
                          <span className="font-sans text-stone-600 dark:text-stone-300">
                            · @{order.customer.igHandle}
                          </span>
                        )}
                      </p>
                      <p className="mt-1 flex items-start gap-1 text-[11px] leading-snug text-stone-600 dark:text-stone-300">
                        <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-stone-400" />
                        <span>
                          {order.customer.address}
                          {order.customer.postalCode &&
                          !order.customer.address.includes(order.customer.postalCode)
                            ? ` ${order.customer.postalCode}`
                            : ""}
                        </span>
                      </p>
                      {order.customer.note && (
                        <p className="mt-1.5 rounded-lg bg-amber-50 px-2 py-1 text-[10.5px] font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                          หมายเหตุ: {order.customer.note}
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl bg-[#FAF8F4] p-2.5 text-xs dark:bg-[#22201D]">
                      <p className="text-[11px] font-extrabold text-stone-600 dark:text-stone-300">
                        สินค้า ({order.items.length} ชิ้น)
                      </p>
                      <ul className="mt-1 space-y-1">
                        {order.items.map((it) => (
                          <li
                            key={it.id}
                            className="flex items-center justify-between gap-2 text-[11.5px]"
                          >
                            <div className="min-w-0 flex-1 truncate">
                              <span className="font-bold text-[#233754] dark:text-[#D5C5B2]">
                                [{it.code}]
                              </span>{" "}
                              <span className="text-stone-700 dark:text-stone-200">{it.title}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="font-display font-bold text-[#181715] dark:text-[#F5F2EB]">
                                ฿{it.price.toLocaleString()}
                              </span>
                              <a
                                href={it.igPermalink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-pink-600 hover:underline dark:text-pink-400"
                                title="เปิดโพสต์ IG"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedOrder(order)}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#181715] px-2.5 py-1.5 text-[11.5px] font-bold text-white transition hover:bg-stone-800 dark:bg-[#F3EFE8] dark:text-[#111110]"
                      >
                        <Receipt className="h-3.5 w-3.5" />
                        <span>{order.slip ? "ดูสลิป / รายละเอียด" : "ดูรายละเอียด"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(`lbl_${order.orderId}`, buildOrderPackingText(order))
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-[11.5px] font-bold text-[#181715] transition hover:border-[#181715] dark:border-[#34312D] dark:bg-[#24221F] dark:text-stone-200 dark:hover:border-stone-500"
                      >
                        {copiedId === `lbl_${order.orderId}` ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span className="text-emerald-700 dark:text-emerald-300">ก๊อปแล้ว</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>ก๊อปจ่าหน้า</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isSendingTg}
                        onClick={() =>
                          void handleSendLabelsToTelegram(
                            order.orderId,
                            `ป้ายจ่าหน้า #${order.orderId}`,
                            [order]
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11.5px] font-bold text-sky-800 transition hover:bg-sky-600 hover:text-white disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-600 dark:hover:text-white"
                      >
                        {isSendingTg ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>ส่งจ่าหน้า TG</span>
                      </button>
                    </div>

                    {order.status !== "cancelled" ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {order.status !== "confirmed" && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleOrderAction(order, "confirm_sold")}
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11.5px] font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>ยืนยัน SOLD</span>
                          </button>
                        )}
                        {order.status === "confirmed" && !order.slip?.igDmConfirmedAt && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleOrderAction(order, "resend_ig_dm")}
                            className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3 py-1.5 text-[11.5px] font-bold text-white transition hover:brightness-105 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <MessageCircle className="h-3.5 w-3.5" />
                            )}
                            <span>ส่งแชทยืนยัน IG</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOrderAction(order, "cancel_release")}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11.5px] font-bold text-rose-700 transition hover:bg-rose-600 hover:text-white disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          <span>ยกเลิก & คืนสต็อก</span>
                        </button>
                      </div>
                    ) : order.slip?.igBotComments &&
                      order.slip.igBotComments.length > 0 &&
                      !order.slip.igBotCommentsDeletedAt ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleOrderAction(order, "cancel_release")}
                        className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11.5px] font-bold text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        <span>ลบเม้นต์ 🤖 ค้างบน IG</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : filteredCustomers.length === 0 ? (
        <div className="rounded-2xl border border-[#E6E0D5] bg-white py-12 text-center dark:border-[#2C2A26] dark:bg-[#191816]">
          <p className="text-sm font-bold text-stone-700 dark:text-stone-200">
            ยังไม่มีข้อมูลลูกค้า
          </p>
          <p className="mt-1 px-4 text-xs text-stone-500 dark:text-stone-400">
            กด &quot;ดึงลูกค้า IG&quot; ด้านบนเพื่อนำเข้าลูกค้าจากแชท หรือบันทึกอัตโนมัติเมื่อสั่งผ่านเว็บ
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Customer Sort Chips */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "orders", label: "ซื้อบ่อยสุด" },
                  { id: "spent", label: "ยอดซื้อสูงสุด (฿)" },
                  { id: "recent", label: "สั่งล่าสุด" },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setCustomerSort(s.id)}
                  className={`rounded-full px-3 py-1 transition ${
                    customerSort === s.id
                      ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                      : "bg-white text-stone-600 ring-1 ring-[#E6E0D5] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
              แสดง {Math.min(customerVisibleCount, filteredCustomers.length)} / {filteredCustomers.length.toLocaleString()} ราย
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {filteredCustomers.slice(0, customerVisibleCount).map((c) => {
              const addrFull = `${c.address}${c.postalCode ? ` ${c.postalCode}.` : ""}`;
              const copyAddr = `${c.name}\n${addrFull}  ${c.phone}`;
              const totalSpent = (c.webTotalSpent ?? 0) + (c.igTotalSpent ?? 0);
              return (
                <div
                  key={c.phone}
                  onClick={() => setSelectedCustomer(c)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedCustomer(c);
                    }
                  }}
                  className="cursor-pointer rounded-2xl border border-[#E6E0D5] bg-white p-3.5 text-xs shadow-2xs transition hover:border-[#181715] dark:border-[#2C2A26] dark:bg-[#191816] dark:hover:border-stone-500"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                          {c.name}
                        </p>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            c.source === "ig_dm"
                              ? "bg-pink-50 text-pink-700 dark:bg-pink-950/50 dark:text-pink-300"
                              : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                          }`}
                        >
                          {c.source === "ig_dm" ? "แชท IG" : "หน้าเว็บ"}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11.5px] font-bold text-emerald-700 dark:text-emerald-400">
                        {c.phone}
                        {c.igHandle ? ` · @${c.igHandle}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="rounded-full bg-[#FAF8F4] px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#181715] ring-1 ring-[#E6E0D5] dark:bg-[#24221F] dark:text-stone-200 dark:ring-[#34312D]">
                        {c.orderCount} ครั้ง · {c.itemCount ?? c.orderCount} ตัว
                      </span>
                      {totalSpent > 0 && (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-display text-[11px] font-black text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800/70">
                          ฿{totalSpent.toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="mt-1.5 leading-snug text-stone-600 dark:text-stone-300">
                    {addrFull}
                  </p>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-stone-400">
                      {formatDateTime(c.updatedAt)}
                    </span>
                    <div
                      className="flex items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedCustomer(c)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#181715] px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-stone-800 dark:bg-[#F3EFE8] dark:text-[#111110]"
                      >
                        <History className="h-3 w-3" />
                        <span>ประวัติ / แก้ไข</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(`cust_${c.phone}`, copyAddr)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-bold text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-100 dark:bg-[#24221F] dark:text-stone-200 dark:ring-[#34312D] dark:hover:bg-[#2D2A26]"
                      >
                        {copiedId === `cust_${c.phone}` ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                            <span className="text-emerald-700 dark:text-emerald-300">ก๊อปแล้ว</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>ก๊อปที่อยู่</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {filteredCustomers.length > customerVisibleCount && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setCustomerVisibleCount((c) => c + 40)}
                className="rounded-full bg-[#181715] px-4 py-2 text-xs font-bold text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
              >
                โหลดเพิ่ม ({filteredCustomers.length - customerVisibleCount} รายที่เหลือ)
              </button>
            </div>
          )}
        </div>
      )}

      {batchModalOpen && (
        <ShippingBatchModal onClose={() => setBatchModalOpen(false)} />
      )}

      {selectedCustomer && (
        <CustomerDetailModal
          customer={selectedCustomer}
          onClose={() => setSelectedCustomer(null)}
          onUpdated={handleCustomerUpdated}
        />
      )}

      {selectedOrder && (
        <OrderDetailSlipModal
          order={selectedOrder}
          statusLabel={ORDER_STATUS_META[selectedOrder.status].label}
          statusClassName={ORDER_STATUS_META[selectedOrder.status].className}
          packingText={buildOrderPackingText(selectedOrder)}
          isBusy={busyOrderId === selectedOrder.orderId}
          isSendingTg={sendingTgId === selectedOrder.orderId}
          onClose={() => setSelectedOrder(null)}
          onCopyLabel={() =>
            void handleCopyText(
              `lbl_${selectedOrder.orderId}`,
              buildOrderPackingText(selectedOrder)
            )
          }
          copiedLabel={copiedId === `lbl_${selectedOrder.orderId}`}
          onSendTg={() =>
            void handleSendLabelsToTelegram(
              selectedOrder.orderId,
              `ป้ายจ่าหน้า #${selectedOrder.orderId}`,
              [selectedOrder]
            )
          }
          onAction={(action) => void handleOrderAction(selectedOrder, action)}
        />
      )}
    </section>
  );
}
