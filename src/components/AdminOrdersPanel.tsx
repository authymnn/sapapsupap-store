"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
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
  RotateCcw,
  Search,
  Send,
  Truck,
  Users,
  X,
  XCircle,
} from "lucide-react";
import type {
  CustomerProfile,
  ShippingDispatchRecord,
  WebOrderRecord,
} from "@/lib/web-orders";
import {
  AdminShippingConfirmPanel,
  buildLocalShippedMessage,
  copyTextReliable,
  getIgDirectChatUrl,
  type DispatchFeedbackRow,
  type ShippingQueueSyncSummary,
} from "./AdminShippingConfirmPanel";
import { CustomerDetailModal } from "./CustomerDetailModal";
import { OrderDetailSlipModal } from "./OrderDetailSlipModal";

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
  onBackendStatus?: (status: BackendStatus) => void;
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
  onBackendStatus,
  onOrderMutated,
}: AdminOrdersPanelProps = {}) {
  const [loading, setLoading] = useState(true);
  // Default to "shipping" (unified queue of Web + IG orders ready to ship); auto-switches to "pending" on first load if unverified web slips exist!
  const [subTab, setSubTab] = useState<"pending" | "shipping" | "history" | "customers">("shipping");
  const userChoseTabRef = useRef(false);
  const [historyFilter, setHistoryFilter] = useState<"shipped" | "web_all" | "cancelled">("shipped");
  const [shippedDmFilter, setShippedDmFilter] = useState<"all" | "unsent" | "sent">("all");
  const [selectedDispatchIds, setSelectedDispatchIds] = useState<Set<string>>(new Set());
  const [bulkSendingDispatches, setBulkSendingDispatches] = useState(false);
  const [markingManualDispatches, setMarkingManualDispatches] = useState(false);
  const [bulkDispatchResults, setBulkDispatchResults] = useState<DispatchFeedbackRow[]>([]);
  const [bulkDispatchModalOpen, setBulkDispatchModalOpen] = useState(false);
  const [orders, setOrders] = useState<WebOrderRecord[]>([]);
  const [dispatches, setDispatches] = useState<ShippingDispatchRecord[]>([]);
  const [readyToShipCount, setReadyToShipCount] = useState<number>(0);
  const [shippingRefreshKey, setShippingRefreshKey] = useState(0);
  const [histTrackingMap, setHistTrackingMap] = useState<Record<string, string>>({});
  const [busyDispatchId, setBusyDispatchId] = useState<string | null>(null);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [totalCustomers, setTotalCustomers] = useState<number>(0);
  const [query, setQuery] = useState("");
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [sendingTgId, setSendingTgId] = useState<string | null>(null);
  const [importingIg, setImportingIg] = useState(false);
  const [importCursor, setImportCursor] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerProfile | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<WebOrderRecord | null>(null);
  const [customerSort, setCustomerSort] = useState<"orders" | "spent" | "recent">("orders");
  const [customerVisibleCount, setCustomerVisibleCount] = useState(40);

  const handleSelectSubTab = (tab: "pending" | "shipping" | "history" | "customers") => {
    userChoseTabRef.current = true;
    setSubTab(tab);
  };

  const handleQueueSync = useCallback((summary: ShippingQueueSyncSummary) => {
    setReadyToShipCount(summary.readyToShipCount);
    setDispatches(summary.dispatches);
    if (summary.dispatches.length === 0) {
      setHistoryFilter((prev) => (prev === "shipped" ? "web_all" : prev));
    }
  }, []);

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
        if (data.backend && onBackendStatus) onBackendStatus(data.backend);
        reportSummary(orderList, custTotal);
        if (!userChoseTabRef.current && orderList.some(isPendingOrder)) {
          setSubTab("pending");
        }
      } else {
        setFeedback({ type: "err", text: data?.error || "โหลดรายการออเดอร์ไม่สำเร็จ" });
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
    } finally {
      setLoading(false);
    }
  }, [reportSummary, onBackendStatus]);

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
        setShippingRefreshKey((k) => k + 1);
        const parts = [`ยืนยัน #${orderId} ล็อก SOLD และย้ายเข้าคิว "รอจัดส่ง" แล้ว`];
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

  const handleResendHistoryDm = async (d: ShippingDispatchRecord) => {
    setBusyDispatchId(d.entryId);
    setFeedback(null);
    try {
      const tracking = (histTrackingMap[d.entryId] ?? d.trackingNumber ?? "").trim();
      const res = await fetch("/api/admin/shipping-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sendIgDm: true,
          orders: [
            {
              entryId: d.entryId,
              source: d.source,
              orderRef: d.orderRef,
              customerName: d.customerName,
              phone: d.phone,
              igHandle: d.igHandle,
              igScopedId: d.igScopedId,
              itemCodes: d.itemCodes,
              trackingNumber: tracking || undefined,
              carrier: d.carrier || undefined,
            },
          ],
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งแชท IG ไม่สำเร็จ" });
        return;
      }
      const r = data.results?.[0];
      if (r?.dispatch) {
        setDispatches((prev) =>
          prev.map((x) => (x.entryId === d.entryId ? r.dispatch : x))
        );
      }
      setFeedback({
        type: r?.sent ? "ok" : "err",
        text: r?.sent
          ? `ส่งแจ้งจัดส่งเข้าแชท IG ${
              d.igHandle ? `@${d.igHandle} (${d.customerName})` : d.customerName
            } แล้ว!`
          : `ติดกฎ Meta (${r?.reason === "outside_24h" ? "เกิน 24 ชม." : "ไม่พบห้องแชท"}) — กดปุ่ม "ก๊อป+เปิดแชท" เพื่อวางส่งเองได้เลย`,
      });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อไม่สำเร็จ" });
    } finally {
      setBusyDispatchId(null);
    }
  };

  const toggleSelectDispatch = (entryId: string) => {
    setSelectedDispatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  };

  const handleMarkDispatchesManualSent = async (entryIds: string[], markManualSent = true) => {
    if (entryIds.length === 0) return;
    setMarkingManualDispatches(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/shipping-confirm", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryIds, markManualSent }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "อัปเดตสถานะแจ้งแชทไม่สำเร็จ" });
        return;
      }
      const updatedMap = new Map<string, ShippingDispatchRecord>();
      for (const d of (data.dispatches || []) as ShippingDispatchRecord[]) {
        updatedMap.set(d.entryId, d);
      }
      setDispatches((prev) => prev.map((x) => updatedMap.get(x.entryId) ?? x));
      setSelectedDispatchIds((prev) => {
        const next = new Set(prev);
        for (const id of entryIds) next.delete(id);
        return next;
      });
      setBulkDispatchResults((prev) =>
        prev.map((row) =>
          updatedMap.has(row.entryId)
            ? { ...row, sent: markManualSent, reason: markManualSent ? "manual_sent" : row.reason }
            : row
        )
      );
      setFeedback({
        type: "ok",
        text: markManualSent
          ? `ติ๊กสถานะ "แจ้งแชทลูกค้าแล้ว" ให้ ${updatedMap.size} รายการเรียบร้อย`
          : `เปลี่ยนกลับเป็น "ยังไม่ได้แจ้งแชท" ให้ ${updatedMap.size} รายการแล้ว`,
      });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อไม่สำเร็จ" });
    } finally {
      setMarkingManualDispatches(false);
    }
  };

  const handleBulkSendSelectedDispatches = async (targets: ShippingDispatchRecord[]) => {
    if (targets.length === 0) return;
    setBulkSendingDispatches(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/shipping-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sendIgDm: true,
          orders: targets.map((d) => ({
            entryId: d.entryId,
            source: d.source,
            orderRef: d.orderRef,
            customerName: d.customerName,
            phone: d.phone,
            igHandle: d.igHandle,
            igScopedId: d.igScopedId,
            itemCodes: d.itemCodes,
            trackingNumber: (histTrackingMap[d.entryId] ?? d.trackingNumber ?? "").trim() || undefined,
            carrier: d.carrier || undefined,
          })),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งแชทแจ้งลูกค้าแบบหลายแชทไม่สำเร็จ" });
        return;
      }

      const codesById = new Map(targets.map((d) => [d.entryId, d.itemCodes]));
      const rows: DispatchFeedbackRow[] = (Array.isArray(data.results) ? data.results : []).map(
        (r: DispatchFeedbackRow & { dispatch?: ShippingDispatchRecord | null }) => ({
          ...r,
          itemCodes: r.itemCodes || codesById.get(r.entryId),
        })
      );

      const updatedMap = new Map<string, ShippingDispatchRecord>();
      for (const r of (data.results || []) as Array<{
        entryId: string;
        dispatch?: ShippingDispatchRecord | null;
      }>) {
        if (r.dispatch) updatedMap.set(r.entryId, r.dispatch);
      }

      setDispatches((prev) => prev.map((x) => updatedMap.get(x.entryId) ?? x));
      setSelectedDispatchIds((prev) => {
        const next = new Set(prev);
        for (const r of rows) {
          if (r.sent) next.delete(r.entryId);
        }
        return next;
      });
      setBulkDispatchResults(rows);
      if (rows.some((r) => !r.sent)) {
        setBulkDispatchModalOpen(true);
      }
      setFeedback({
        type: data.failedCount === 0 ? "ok" : "err",
        text: `ส่งแชทแจ้งจัดส่งให้ที่เลือก ${data.total} แชท · สำเร็จอัตโนมัติ ${data.sentCount} แชท${
          data.failedCount > 0
            ? ` · ติดกฎ Meta ${data.failedCount} แชท (เปิดรายการก๊อปส่งเองให้แล้ว)`
            : " ครบทุกคน!"
        }`,
      });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
    } finally {
      setBulkSendingDispatches(false);
    }
  };

  const handleUndoDispatch = async (d: ShippingDispatchRecord) => {
    setBusyDispatchId(d.entryId);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/admin/shipping-confirm?entryId=${encodeURIComponent(d.entryId)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        setDispatches((prev) => prev.filter((x) => x.entryId !== d.entryId));
        setSelectedDispatchIds((prev) => {
          const next = new Set(prev);
          next.delete(d.entryId);
          return next;
        });
        setShippingRefreshKey((k) => k + 1);
        setFeedback({
          type: "ok",
          text: `ย้ายออเดอร์ของ ${d.customerName} กลับไปที่แท็บ "รอจัดส่ง" แล้ว`,
        });
      }
    } finally {
      setBusyDispatchId(null);
    }
  };

  const searchFilteredDispatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return dispatches;
    return dispatches.filter((d) => {
      const hay = `${d.customerName} ${d.phone} ${d.igHandle || ""} ${d.orderRef} ${d.trackingNumber || ""} ${(d.itemCodes || []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [dispatches, query]);

  const unsentDispatchCount = useMemo(
    () => searchFilteredDispatches.filter((d) => !d.igDmSent).length,
    [searchFilteredDispatches]
  );

  const sentDispatchCount = useMemo(
    () => searchFilteredDispatches.filter((d) => d.igDmSent).length,
    [searchFilteredDispatches]
  );

  const filteredDispatches = useMemo(() => {
    if (shippedDmFilter === "unsent") {
      return searchFilteredDispatches.filter((d) => !d.igDmSent);
    }
    if (shippedDmFilter === "sent") {
      return searchFilteredDispatches.filter((d) => d.igDmSent);
    }
    return searchFilteredDispatches;
  }, [searchFilteredDispatches, shippedDmFilter]);

  const selectedVisibleDispatches = useMemo(
    () => filteredDispatches.filter((d) => selectedDispatchIds.has(d.entryId)),
    [filteredDispatches, selectedDispatchIds]
  );

  const visibleOrders = useMemo(() => {
    if (subTab === "pending") {
      return filterBySearch(pendingOrdersList);
    }
    const base =
      historyFilter === "cancelled"
        ? orders.filter((o) => o.status === "cancelled")
        : orders;
    return filterBySearch(base);
  }, [subTab, pendingOrdersList, orders, historyFilter, filterBySearch]);

  const totalHistoryCount = useMemo(() => {
    const dispatchedWebIds = new Set(
      dispatches.filter((d) => d.entryId.startsWith("web_")).map((d) => d.entryId.slice(4))
    );
    const nonDispatchedWebCount = orders.filter(
      (o) => !isPendingOrder(o) && !dispatchedWebIds.has(o.orderId)
    ).length;
    return dispatches.length + nonDispatchedWebCount;
  }, [dispatches, orders]);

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
    <section className="space-y-3">
      {/* Clean Flat 4-Tab Bar: ตรวจสลิป / รอจัดส่ง (Web+IG) / ประวัติทั้งหมด / ลูกค้า */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={() => handleSelectSubTab("shipping")}
            className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition sm:px-3.5 ${
              subTab === "shipping"
                ? "bg-emerald-600 text-white shadow-2xs"
                : "bg-white text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-50 dark:bg-[#191816] dark:text-emerald-300 dark:ring-emerald-900/60 dark:hover:bg-emerald-950/40"
            }`}
          >
            <Truck className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">รอจัดส่ง ({readyToShipCount})</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectSubTab("pending")}
            className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition sm:px-3.5 ${
              subTab === "pending"
                ? "bg-amber-500 text-white shadow-2xs"
                : pendingOrdersList.length > 0
                ? "bg-amber-50 text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-800"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50 dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26] dark:hover:bg-[#24221F]"
            }`}
          >
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">ตรวจสลิปเว็บ ({pendingOrdersList.length})</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectSubTab("history")}
            className={`inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition sm:px-3.5 ${
              subTab === "history"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50 dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26] dark:hover:bg-[#24221F]"
            }`}
          >
            <PackageCheck className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">ประวัติ ({totalHistoryCount})</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectSubTab("customers")}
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
          <div className="flex w-full items-center gap-1.5 sm:w-auto">
            <div className="relative flex-1 sm:w-60">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ค้นหาเบอร์, ชื่อ, @IG, รหัส, Tracking..."
                className="w-full rounded-xl border border-[#DFD8CC] bg-white py-2 pr-3 pl-8 text-xs text-[#181715] placeholder:text-stone-400 focus:border-[#181715] focus:outline-none dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100 dark:focus:border-[#F3EFE8]"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                void loadData();
                setShippingRefreshKey((k) => k + 1);
              }}
              disabled={loading}
              title="รีเฟรชข้อมูล"
              aria-label="รีเฟรชข้อมูล"
              className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl border border-[#DFD8CC] bg-white text-stone-600 transition hover:border-[#181715] hover:text-[#181715] disabled:opacity-50 dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-300 dark:hover:border-stone-500"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        )}
      </div>

      {feedback && subTab !== "shipping" && (
        <div
          className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Always-mounted Unified Ready-to-Ship Queue (Web + Saved IG Orders from Supabase + 30-min Auto-Sync!) */}
      <div className={subTab === "shipping" ? "block" : "hidden"}>
        <AdminShippingConfirmPanel
          refreshKey={shippingRefreshKey}
          onDataSync={handleQueueSync}
        />
      </div>

      {/* Unified History Filter Chips (Shipped IG+Web / All Web / Cancelled) */}
      {subTab === "history" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              {(
                [
                  { id: "shipped", label: `จัดส่งแล้ว (${dispatches.length})` },
                  { id: "web_all", label: `ออเดอร์เว็บทั้งหมด (${orders.length})` },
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
          </div>

          {/* Sub-filter for Shipped History: Separate Notified vs Unnotified IG DM! */}
          {historyFilter === "shipped" && dispatches.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setShippedDmFilter("all")}
                className={`rounded-full px-2.5 py-1 transition ${
                  shippedDmFilter === "all"
                    ? "bg-stone-800 text-white dark:bg-stone-200 dark:text-stone-900"
                    : "bg-white text-stone-600 ring-1 ring-[#E6E0D5] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26]"
                }`}
              >
                ทั้งหมด ({searchFilteredDispatches.length})
              </button>
              <button
                type="button"
                onClick={() => setShippedDmFilter("unsent")}
                className={`rounded-full px-2.5 py-1 transition ${
                  shippedDmFilter === "unsent"
                    ? "bg-amber-500 text-white shadow-2xs"
                    : unsentDispatchCount > 0
                    ? "bg-amber-50 text-amber-900 ring-1 ring-amber-300 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-800/70"
                    : "bg-white text-stone-500 ring-1 ring-[#E6E0D5] dark:bg-[#191816] dark:text-stone-400 dark:ring-[#2C2A26]"
                }`}
              >
                ⚠️ ยังไม่ได้แจ้งแชท ({unsentDispatchCount})
              </button>
              <button
                type="button"
                onClick={() => setShippedDmFilter("sent")}
                className={`rounded-full px-2.5 py-1 transition ${
                  shippedDmFilter === "sent"
                    ? "bg-emerald-600 text-white shadow-2xs"
                    : "bg-emerald-50/70 text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:ring-emerald-900/60"
                }`}
              >
                ✅ แจ้งแชทลูกค้าแล้ว ({sentDispatchCount})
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
      ) : subTab === "history" && historyFilter === "shipped" ? (
        filteredDispatches.length === 0 ? (
          <div className="rounded-2xl border border-[#E6E0D5] bg-white py-12 text-center dark:border-[#2C2A26] dark:bg-[#191816]">
            <p className="text-sm font-bold text-stone-700 dark:text-stone-200">
              {dispatches.length === 0
                ? "ยังไม่มีประวัติรายการที่กดยืนยันจัดส่งแล้ว"
                : shippedDmFilter === "unsent"
                ? "แจ้งแชทลูกค้าครบทุกคนแล้ว 🎉"
                : shippedDmFilter === "sent"
                ? "ยังไม่มีรายการที่แจ้งแชทลูกค้าแล้ว"
                : "ไม่พบรายการตามคำค้นหานี้"}
            </p>
            <p className="mt-1 px-4 text-xs text-stone-500 dark:text-stone-400">
              {dispatches.length === 0
                ? 'เมื่อกดยืนยันจัดส่งในแท็บ "รอจัดส่ง" รายการทั้งหมด (ทั้งเว็บและ IG) พร้อมเลข Tracking จะมาเก็บถาวรที่นี่ครับ'
                : "ลองเปลี่ยนตัวกรองด้านบนเพื่อดูรายการทั้งหมดครับ"}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {/* Bulk Select & Multi-Chat Send Toolbar */}
            <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3 shadow-2xs dark:border-[#2C2A26] dark:bg-[#191816]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const allVisibleSelected =
                        filteredDispatches.length > 0 &&
                        filteredDispatches.every((d) => selectedDispatchIds.has(d.entryId));
                      if (allVisibleSelected) {
                        setSelectedDispatchIds(new Set());
                      } else {
                        setSelectedDispatchIds(new Set(filteredDispatches.map((d) => d.entryId)));
                      }
                    }}
                    className="rounded-xl bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-bold text-[#181715] ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-stone-100 dark:ring-[#34312D]"
                  >
                    {filteredDispatches.length > 0 &&
                    filteredDispatches.every((d) => selectedDispatchIds.has(d.entryId))
                      ? "ล้างที่เลือก"
                      : `เลือกทั้งหมด (${filteredDispatches.length})`}
                  </button>

                  {unsentDispatchCount > 0 && shippedDmFilter !== "sent" && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedDispatchIds(
                          new Set(
                            filteredDispatches
                              .filter((d) => !d.igDmSent)
                              .map((d) => d.entryId)
                          )
                        )
                      }
                      className="rounded-xl bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 ring-1 ring-amber-300 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-800/70"
                    >
                      เลือกเฉพาะยังไม่แจ้ง ({filteredDispatches.filter((d) => !d.igDmSent).length})
                    </button>
                  )}

                  {selectedVisibleDispatches.length > 0 && (
                    <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                      เลือกแล้ว {selectedVisibleDispatches.length} แชท
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedVisibleDispatches.some((d) => !d.igDmSent) && (
                    <button
                      type="button"
                      disabled={markingManualDispatches || bulkSendingDispatches}
                      onClick={() =>
                        void handleMarkDispatchesManualSent(
                          selectedVisibleDispatches.filter((d) => !d.igDmSent).map((d) => d.entryId),
                          true
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-extrabold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                    >
                      {markingManualDispatches ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      <span>
                        ติ๊กว่าแจ้งเองแล้ว ({selectedVisibleDispatches.filter((d) => !d.igDmSent).length})
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={bulkSendingDispatches || selectedVisibleDispatches.length === 0}
                    onClick={() => void handleBulkSendSelectedDispatches(selectedVisibleDispatches)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11.5px] font-extrabold text-white shadow-2xs transition hover:bg-emerald-700 disabled:opacity-45"
                  >
                    {bulkSendingDispatches ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {bulkSendingDispatches
                        ? "กำลังส่งแชท IG ทีละคน..."
                        : `ส่งแชทแจ้งจัดส่งให้ที่เลือก (${selectedVisibleDispatches.length} แชท)`}
                    </span>
                  </button>
                </div>
              </div>
              <p className="mt-1.5 text-[10.5px] text-stone-400 dark:text-stone-500">
                ติ๊กเลือกชื่อลูกค้าที่ต้องการส่งแจ้งจัดส่ง แล้วกดส่งทีเดียวหลายแชทได้ทันที (แชทที่เกิน 24 ชม. จะเด้งสรุปให้กดก๊อปวางได้ง่ายๆ)
              </p>
            </div>

            {filteredDispatches.map((d) => {
              const isBusy = busyDispatchId === d.entryId;
              const isSelected = selectedDispatchIds.has(d.entryId);
              const matchedWebOrder = d.entryId.startsWith("web_")
                ? orders.find((o) => o.orderId === d.entryId.slice(4))
                : undefined;
              const msgToCopy =
                d.messageText ||
                buildLocalShippedMessage({
                  orderRef: d.orderRef,
                  itemCodes: d.itemCodes,
                  trackingNumber: histTrackingMap[d.entryId] ?? d.trackingNumber,
                  carrier: d.carrier,
                });

              return (
                <div
                  key={d.entryId}
                  className={`rounded-2xl border bg-white p-3.5 shadow-2xs transition dark:bg-[#191816] ${
                    isSelected
                      ? "border-emerald-400 ring-1 ring-emerald-500/20 dark:border-emerald-700"
                      : "border-[#E6E0D5] dark:border-[#2C2A26]"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectDispatch(d.entryId)}
                      aria-label={`เลือก ${d.customerName}`}
                      className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-emerald-600"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold text-white">
                              จัดส่งแล้ว
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                d.source === "web"
                                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                                  : "bg-pink-100 text-pink-800 dark:bg-pink-950/70 dark:text-pink-300"
                              }`}
                            >
                              {d.source === "web" ? `เว็บ ${d.orderRef}` : "แชท IG"}
                            </span>
                            {d.igHandle ? (
                              <span className="font-extrabold text-pink-700 dark:text-pink-400">
                                @{d.igHandle}{" "}
                                <span className="text-[#181715] dark:text-[#F5F2EB]">
                                  ({d.customerName})
                                </span>
                              </span>
                            ) : (
                              <span className="font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                                {d.customerName}
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400">
                              {d.phone}
                            </span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                            {d.itemCodes.length > 0 && (
                              <span className="rounded-lg bg-[#FAF8F4] px-2 py-0.5 font-mono font-bold text-[#233754] ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-[#D5C5B2] dark:ring-[#34312D]">
                                {d.itemCodes.join(", ")}
                              </span>
                            )}
                            {d.trackingNumber && (
                              <span className="rounded-lg bg-sky-50 px-2 py-0.5 font-mono font-bold text-sky-900 ring-1 ring-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-800/70">
                                📦 {d.trackingNumber}
                                {d.carrier ? ` (${d.carrier})` : ""}
                              </span>
                            )}
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                d.igDmSent
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                  : "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                              }`}
                            >
                              {d.igDmSent
                                ? d.igDmStatus === "manual_sent"
                                  ? "✅ แจ้งแชทแล้ว (ส่งเอง)"
                                  : "✅ แจ้งแชท IG แล้ว"
                                : d.igDmStatus === "outside_24h"
                                ? "⚠️ ติดกฎ Meta (เกิน 24 ชม.)"
                                : "⚠️ ยังไม่ได้ส่งแชท IG"}
                            </span>
                          </div>
                        </div>

                        <span className="shrink-0 text-[10.5px] text-stone-400">
                          {formatDateTime(d.shippedAt)}
                        </span>
                      </div>

                      {/* Quick Edit Tracking + Resend / Copy+Open Chat / Mark Sent / View Slip / Undo */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#F1EDE5] pt-2.5 dark:border-[#282623]">
                        <input
                          type="text"
                          value={histTrackingMap[d.entryId] ?? d.trackingNumber ?? ""}
                          onChange={(e) =>
                            setHistTrackingMap((prev) => ({ ...prev, [d.entryId]: e.target.value }))
                          }
                          placeholder="เพิ่ม/แก้เลข Tracking..."
                          className="min-w-[140px] flex-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleResendHistoryDm(d)}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          <span>{d.igDmSent ? "ส่งแชทซ้ำ" : "ลองส่งแชท IG"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void copyTextReliable(msgToCopy);
                            setCopiedId(`hist_open_${d.entryId}`);
                            setTimeout(() => setCopiedId(null), 2400);
                            const chatUrl = getIgDirectChatUrl(d.igHandle);
                            if (chatUrl) {
                              window.open(chatUrl, "_blank", "noopener,noreferrer");
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-2xs"
                        >
                          {copiedId === `hist_open_${d.entryId}` ? (
                            <>
                              <Check className="h-3 w-3" />
                              <span>ก๊อปแล้ว · เปิดแชท</span>
                            </>
                          ) : (
                            <>
                              <ExternalLink className="h-3 w-3" />
                              <span>{d.igHandle ? "ก๊อป+เปิดแชท" : "ก๊อปข้อความ"}</span>
                            </>
                          )}
                        </button>
                        {!d.igDmSent && (
                          <button
                            type="button"
                            disabled={markingManualDispatches}
                            onClick={() => void handleMarkDispatchesManualSent([d.entryId], true)}
                            className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            <span>ติ๊กแจ้งแล้ว</span>
                          </button>
                        )}
                        {matchedWebOrder && (
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(matchedWebOrder)}
                            className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-[11px] font-bold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-200"
                          >
                            <Receipt className="h-3 w-3" />
                            <span>ดูสลิป</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUndoDispatch(d)}
                          title="ย้ายกลับไปแท็บ รอจัดส่ง"
                          className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-white px-2 py-1.5 text-[11px] font-bold text-stone-500 hover:text-rose-700 disabled:opacity-50 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-400"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>ย้ายกลับรอส่ง</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : subTab === "pending" || subTab === "history" ? (
        visibleOrders.length === 0 ? (
          <div className="rounded-2xl border border-[#E6E0D5] bg-white py-12 text-center dark:border-[#2C2A26] dark:bg-[#191816]">
            <p className="text-sm font-bold text-stone-700 dark:text-stone-200">
              {subTab === "pending"
                ? "ไม่มีออเดอร์หน้าเว็บรอตรวจสลิป 🎉"
                : "ยังไม่มีออเดอร์ในหมวดนี้"}
            </p>
            <p className="mt-1 px-4 text-xs text-stone-500 dark:text-stone-400">
              {subTab === "pending"
                ? "เมื่อลูกค้าสแกนจ่ายผ่านเว็บ รายการจะมาขึ้นที่นี่ให้ตรวจสลิป — เมื่อยืนยันแล้วจะย้ายเข้าคิว \"รอจัดส่ง\" รวมกับออเดอร์ IG อัตโนมัติ"
                : "ดูรายการรอจัดส่งทั้งหมดได้ที่แท็บ \"รอจัดส่ง\""}
            </p>
            {subTab === "pending" && (
              <button
                type="button"
                onClick={() => handleSelectSubTab("shipping")}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
              >
                <Truck className="h-3.5 w-3.5" />
                <span>ไปดูคิวรอจัดส่ง ({readyToShipCount})</span>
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
            กดปุ่มด้านล่างเพื่อดึงฐานข้อมูลลูกค้าจากแชท IG หรือบันทึกอัตโนมัติเมื่อลูกค้าสั่งผ่านเว็บ
          </p>
          <button
            type="button"
            onClick={() => void handleImportFromIg(false)}
            disabled={importingIg}
            className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3.5 py-2 text-xs font-bold text-white shadow-2xs disabled:opacity-50"
          >
            {importingIg ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <DownloadCloud className="h-3.5 w-3.5" />
            )}
            <span>{importingIg ? "กำลังดึงลูกค้าจาก IG..." : "ดึงลูกค้าจากแชท IG"}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Customer Sort Chips + Pull Customers from IG (moved cleanly into Customers tab!) */}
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

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                แสดง {Math.min(customerVisibleCount, filteredCustomers.length)} / {filteredCustomers.length.toLocaleString()} ราย
              </span>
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
            </div>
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

      {bulkDispatchModalOpen && bulkDispatchResults.length > 0 && (() => {
        const failedRows = bulkDispatchResults.filter((r) => !r.sent);
        const sentRows = bulkDispatchResults.filter((r) => r.sent);
        return (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-xs sm:items-center sm:p-4"
            onClick={() => setBulkDispatchModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl dark:bg-[#191816]"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[#ECE6DC] bg-[#FAF8F4] px-4 py-3.5 dark:border-[#282623] dark:bg-[#161513]">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white">
                    <AlertCircle className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                      แชทที่ติดกฎ Meta 24 ชม. ({failedRows.length} ราย)
                    </h3>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400">
                      ส่งอัตโนมัติสำเร็จแล้ว {sentRows.length} แชท · ที่เหลือแตะก๊อป+เปิดแชท แล้วระบบจะติ๊กแจ้งแล้วให้อัตโนมัติ
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBulkDispatchModalOpen(false)}
                  aria-label="ปิดหน้าต่าง"
                  className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-200/70 hover:text-stone-700 dark:hover:bg-[#262421]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
                {failedRows.length === 0 ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-center text-xs font-bold text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                    🎉 แจ้งแชทลูกค้าครบทุกรายการเรียบร้อยแล้วครับ!
                  </div>
                ) : (
                  failedRows.map((r, idx) => (
                    <div
                      key={r.entryId}
                      className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3 dark:border-amber-800/60 dark:bg-amber-950/20"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="flex h-5 min-w-5 items-center justify-center rounded-md bg-[#181715] px-1 text-[10px] font-extrabold text-white dark:bg-[#F3EFE8] dark:text-[#111110]">
                            {idx + 1}
                          </span>
                          {r.igHandle ? (
                            <span className="font-extrabold text-pink-700 dark:text-pink-400">
                              @{r.igHandle}{" "}
                              <span className="text-[#181715] dark:text-white">
                                ({r.customerName})
                              </span>
                            </span>
                          ) : (
                            <span className="font-extrabold text-[#181715] dark:text-white">
                              {r.customerName}
                            </span>
                          )}
                          {r.itemCodes && r.itemCodes.length > 0 && (
                            <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#233754] ring-1 ring-[#E2DCD1] dark:bg-[#191816] dark:text-[#D5C5B2] dark:ring-[#34312D]">
                              {r.itemCodes.join(", ")}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={markingManualDispatches}
                          onClick={() => void handleMarkDispatchesManualSent([r.entryId], true)}
                          className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10.5px] font-extrabold text-white hover:bg-emerald-700"
                        >
                          ✓ ติ๊กว่าส่งแล้ว
                        </button>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            void copyTextReliable(r.messageText);
                            setCopiedId(`bulk_open_${r.entryId}`);
                            setTimeout(() => setCopiedId(null), 2400);
                            const chatUrl = getIgDirectChatUrl(r.igHandle);
                            if (chatUrl) window.open(chatUrl, "_blank", "noopener,noreferrer");
                            void handleMarkDispatchesManualSent([r.entryId], true);
                          }}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3 py-2 text-xs font-extrabold text-white shadow-xs"
                        >
                          <Instagram className="h-3.5 w-3.5" />
                          <span>
                            {r.igHandle
                              ? `ก๊อปข้อความ + ไปแชท @${r.igHandle}`
                              : "ก๊อปข้อความแจ้งจัดส่ง"}
                          </span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center justify-end border-t border-[#ECE6DC] bg-[#FAF8F4] px-4 py-3 dark:border-[#282623] dark:bg-[#161513]">
                <button
                  type="button"
                  onClick={() => setBulkDispatchModalOpen(false)}
                  className="rounded-xl bg-[#181715] px-4 py-2 text-xs font-extrabold text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>
          </div>
        );
      })()}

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
