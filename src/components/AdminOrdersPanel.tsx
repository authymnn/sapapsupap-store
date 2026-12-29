"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  DownloadCloud,
  ExternalLink,
  Globe,
  History,
  Instagram,
  Loader2,
  MapPin,
  MessageCircle,
  PackageCheck,
  Phone,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Truck,
  Users,
  X,
  XCircle,
} from "lucide-react";
import type {
  CustomerProfile,
  IgCommentQueueRecord,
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

interface ManualQrFallback {
  customerKey: string;
  igHandle: string;
  customerName?: string;
  summaryText: string;
  qrImageUrl: string;
  reason: string;
}

interface CustomerQueueBundle {
  key: string;
  igHandle: string;
  customerName?: string;
  igsid: string;
  items: IgCommentQueueRecord[];
  subtotal: number;
  allPriced: boolean;
  ccStrikes: number;
  reminded: boolean;
  latestAt: string;
}

const ORDER_STATUS_META: Record<
  WebOrderRecord["status"],
  { label: string; className: string }
> = {
  pending_payment: {
    label: "รอโอน (10 นาที)",
    className:
      "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-900",
  },
  paid_pending_review: {
    label: "รอยืนยันสลิป",
    className:
      "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-900",
  },
  paid_verified: {
    label: "สลิปตรงยอด · รอยืนยัน",
    className:
      "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900",
  },
  confirmed: {
    label: "ยืนยัน SOLD",
    className:
      "bg-emerald-600 text-white border-emerald-600",
  },
  cancelled: {
    label: "ยกเลิกแล้ว",
    className:
      "bg-stone-100 text-stone-600 border-stone-200 dark:bg-[#24221F] dark:text-stone-400 dark:border-[#34312D]",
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
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatHandleWithName(handle?: string, name?: string, fallbackId?: string): string {
  const cleanHandle = (handle || "").trim().replace(/^@/, "");
  const cleanName = (name || "").trim();
  if (
    cleanHandle &&
    cleanName &&
    cleanName.toLowerCase() !== cleanHandle.toLowerCase() &&
    cleanName !== "ลูกค้า"
  ) {
    return `@${cleanHandle} (${cleanName})`;
  }
  if (cleanHandle) return `@${cleanHandle}`;
  if (cleanName) return cleanName;
  return fallbackId || "ลูกค้า IG";
}

function groupQueuesByCustomer(
  rows: IgCommentQueueRecord[],
  predicate: (q: IgCommentQueueRecord) => boolean
): CustomerQueueBundle[] {
  const groups = new Map<string, CustomerQueueBundle>();
  for (const q of rows) {
    if (!predicate(q)) continue;
    const handle = q.commenterUsername.replace(/^@/, "");
    const key = q.commenterIgsid || handle.toLowerCase() || `q_${q.id}`;
    const existing = groups.get(key);
    const ts = q.updatedAt || q.createdAt;
    if (!existing) {
      groups.set(key, {
        key,
        igHandle: handle,
        customerName: q.commenterName,
        igsid: q.commenterIgsid,
        items: [q],
        subtotal: q.productPrice ?? 0,
        allPriced: typeof q.productPrice === "number" && q.productPrice > 0,
        ccStrikes: q.ccStrikes ?? 0,
        reminded: Boolean(q.reminderSentAt),
        latestAt: ts,
      });
    } else {
      existing.items.push(q);
      existing.subtotal += q.productPrice ?? 0;
      existing.allPriced =
        existing.allPriced && typeof q.productPrice === "number" && q.productPrice > 0;
      existing.ccStrikes = Math.max(existing.ccStrikes, q.ccStrikes ?? 0);
      existing.reminded = existing.reminded || Boolean(q.reminderSentAt);
      if (!existing.igHandle && handle) existing.igHandle = handle;
      if (!existing.customerName && q.commenterName) existing.customerName = q.commenterName;
      if (new Date(ts).getTime() > new Date(existing.latestAt).getTime()) {
        existing.latestAt = ts;
      }
    }
  }
  return Array.from(groups.values()).sort(
    (a, b) => new Date(b.latestAt).getTime() - new Date(a.latestAt).getTime()
  );
}

export function AdminOrdersPanel({
  onOrdersSummary,
  onBackendStatus,
  onOrderMutated,
}: AdminOrdersPanelProps = {}) {
  // Clean 3-Channel Top Navigation: แชท IG (default) | ออเดอร์เว็บ | ลูกค้า
  const [channel, setChannel] = useState<"ig" | "web" | "customers">("ig");
  // Inside แชท IG — Exact 4-Stage Pipeline!
  const [igStage, setIgStage] = useState<"f_pending" | "awaiting_pay" | "ready_to_ship" | "shipped">(
    "ready_to_ship"
  );
  // Inside ออเดอร์เว็บ — Clean 4-Stage Pipeline!
  const [webStage, setWebStage] = useState<"pending_slip" | "ready_to_ship" | "shipped" | "cancelled">(
    "pending_slip"
  );
  const userChoseChannelRef = useRef(false);

  // Core data states
  const [loading, setLoading] = useState(true);
  const [loadingQueues, setLoadingQueues] = useState(true);
  const [orders, setOrders] = useState<WebOrderRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [totalCustomers, setTotalCustomers] = useState<number>(0);
  const [dispatches, setDispatches] = useState<ShippingDispatchRecord[]>([]);
  const [igReadyToShipCount, setIgReadyToShipCount] = useState(0);
  const [webReadyToShipCount, setWebReadyToShipCount] = useState(0);
  const [shippingRefreshKey, setShippingRefreshKey] = useState(0);

  // IG Queue states (Stages 1 & 2)
  const [igQueues, setIgQueues] = useState<IgCommentQueueRecord[]>([]);
  const [igShippingFee, setIgShippingFee] = useState(40);
  const [busyBundleKey, setBusyBundleKey] = useState<string | null>(null);
  const [recheckingBundleKey, setRecheckingBundleKey] = useState<string | null>(null);
  const [cancellingBundleKey, setCancellingBundleKey] = useState<string | null>(null);
  const [busyQueueId, setBusyQueueId] = useState<number | null>(null);
  const [revalidatingComments, setRevalidatingComments] = useState(false);
  const [runningReminders, setRunningReminders] = useState(false);
  const [manualQrFallback, setManualQrFallback] = useState<ManualQrFallback | null>(null);
  const [showReserveQ2, setShowReserveQ2] = useState(false);
  const [manualPaidModal, setManualPaidModal] = useState<{
    bundle: CustomerQueueBundle;
    loadingProfile: boolean;
    customerName: string;
    phone: string;
    address: string;
    postalCode: string;
    sendThankYouDm: boolean;
    slipNote?: string;
    hasSavedProfile?: boolean;
    submitting: boolean;
  } | null>(null);

  // Shipped stage filters & bulk DM sender
  const [shippedDmFilter, setShippedDmFilter] = useState<
    "all" | "unsent" | "in_transit" | "received_done"
  >("all");
  const [selectedDispatchIds, setSelectedDispatchIds] = useState<Set<string>>(new Set());
  const [histTrackingMap, setHistTrackingMap] = useState<Record<string, string>>({});
  const [busyDispatchId, setBusyDispatchId] = useState<string | null>(null);
  const [bulkSendingDispatches, setBulkSendingDispatches] = useState(false);
  const [markingManualDispatches, setMarkingManualDispatches] = useState(false);
  const [bulkDispatchResults, setBulkDispatchResults] = useState<DispatchFeedbackRow[]>([]);
  const [bulkDispatchModalOpen, setBulkDispatchModalOpen] = useState(false);

  // Shared UI states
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

  const handleSelectChannel = (next: "ig" | "web" | "customers") => {
    userChoseChannelRef.current = true;
    setChannel(next);
    setFeedback(null);
    setSelectedDispatchIds(new Set());
  };

  const handleQueueSync = useCallback((summary: ShippingQueueSyncSummary) => {
    setIgReadyToShipCount(summary.igReadyToShipCount);
    setWebReadyToShipCount(summary.webReadyToShipCount);
    setDispatches(summary.dispatches);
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

  const loadOrdersAndCustomers = useCallback(async () => {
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
        if (!userChoseChannelRef.current && orderList.some(isPendingOrder)) {
          setChannel("web");
          setWebStage("pending_slip");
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

  const loadIgQueues = useCallback(async () => {
    setLoadingQueues(true);
    try {
      const res = await fetch("/api/admin/ig-bot", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        if (Array.isArray(data.queues)) setIgQueues(data.queues);
        if (typeof data.settings?.shippingFee === "number") {
          setIgShippingFee(data.settings.shippingFee);
        }
      }
    } finally {
      setLoadingQueues(false);
    }
  }, []);

  useEffect(() => {
    void loadOrdersAndCustomers();
    void loadIgQueues();
  }, [loadOrdersAndCustomers, loadIgQueues]);

  // ==================== IG QUEUE STAGE 1 & STAGE 2 DERIVATIONS ====================
  const pendingFBundles = useMemo(() => {
    const all = groupQueuesByCustomer(
      igQueues,
      (q) => q.status === "queued" && (q.queueNumber === 1 || q.privateDmSent)
    );
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((b) =>
      `${b.igHandle} ${b.customerName || ""} ${b.items.map((i) => i.productCode).join(" ")}`
        .toLowerCase()
        .includes(q)
    );
  }, [igQueues, query]);

  const awaitingPayBundles = useMemo(() => {
    const all = groupQueuesByCustomer(igQueues, (q) => q.status === "confirmed");
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((b) =>
      `${b.igHandle} ${b.customerName || ""} ${b.items.map((i) => i.productCode).join(" ")}`
        .toLowerCase()
        .includes(q)
    );
  }, [igQueues, query]);

  const reserveQ2Items = useMemo(
    () => igQueues.filter((q) => q.status === "queued" && q.queueNumber > 1 && !q.privateDmSent),
    [igQueues]
  );

  // ==================== IG QUEUE ACTIONS (STAGES 1 & 2) ====================
  const handleConfirmIgBundle = async (bundle: CustomerQueueBundle) => {
    setBusyBundleKey(bundle.key);
    setFeedback(null);
    setManualQrFallback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "confirm_and_send_bundle",
          queueIds: bundle.items.map((it) => it.id),
        }),
      });
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.queues)) setIgQueues(data.queues);

      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ยืนยันรวมยอดไม่สำเร็จ" });
        return;
      }

      const label = formatHandleWithName(
        data.igHandle || bundle.igHandle,
        data.customerName || bundle.customerName
      );
      const count = data.itemCodes?.length ?? bundle.items.length;

      if (data.dmSent) {
        setFeedback({
          type: "ok",
          text: `ส่งสรุปยอด ${count} ชิ้น + รูป QR ให้ ${label} แล้ว (ย้ายไปแท็บ "รอโอน" แล้ว)`,
        });
      } else if (data.needsManualCopy && data.summaryText && data.qrImageUrl) {
        setManualQrFallback({
          customerKey: bundle.key,
          igHandle: data.igHandle || bundle.igHandle,
          customerName: data.customerName || bundle.customerName,
          summaryText: data.summaryText,
          qrImageUrl: data.qrImageUrl,
          reason:
            data.error ||
            "ลูกค้ายังไม่เคยตอบกลับในแชท (ติดกฎ 24 ชม. Meta) — กดก๊อปข้อความ & เปิดรูป QR ส่งเองได้เลย",
        });
        setFeedback({
          type: "ok",
          text: `บันทึกยืนยัน ${count} ชิ้นให้ ${label} แล้ว — กดก๊อปข้อความและรูป QR ด้านล่างส่งเข้าแชทได้เลย`,
        });
      }
    } finally {
      setBusyBundleKey(null);
    }
  };

  const handleCancelQueueItem = async (q: IgCommentQueueRecord) => {
    setBusyQueueId(q.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_queue_status",
          queueId: q.id,
          status: "cancelled",
        }),
      });
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.queues)) setIgQueues(data.queues);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ยกเลิกคิวไม่สำเร็จ" });
        return;
      }
      const igActText =
        data.igCommentAction === "deleted"
          ? " · ลบเม้นต์บน IG แล้ว"
          : data.igCommentAction === "replied_cancel"
          ? " · เม้นต์แจ้งยกเลิกใต้โพสต์แล้ว"
          : data.igCommentAction === "already_deleted"
          ? " · เม้นต์บน IG ถูกลบไปแล้ว"
          : "";
      setFeedback({
        type: "ok",
        text: data.promotedHandle
          ? `ยกเลิกคิว [${q.productCode}] แล้ว${igActText} → เลื่อน @${data.promotedHandle} ขึ้นคิว 1${
              data.promotedDmSent ? " + ทักแชทแจ้งแล้ว" : ""
            }`
          : `ยกเลิกคิว [${q.productCode}] เรียบร้อยแล้ว${igActText}`,
      });
    } finally {
      setBusyQueueId(null);
    }
  };

  const handleCancelIgBundle = async (bundle: CustomerQueueBundle) => {
    const codesText = bundle.items.map((i) => i.productCode || "IG").join(", ");
    const label = formatHandleWithName(bundle.igHandle, bundle.customerName, bundle.igsid);
    const okConfirm = window.confirm(
      `ยืนยันยกเลิกคิว [${codesText}] ของ ${label}?\nระบบจะลบคอมเมนต์บน IG (หรือเม้นต์แจ้งยกเลิกถ้าลบไม่ได้) และไม่เลื่อนคิวถัดไปให้อัตโนมัติ (แอดมินเลือกทักเองได้)`
    );
    if (!okConfirm) return;

    setCancellingBundleKey(bundle.key);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cancel_bundle_queues",
          queueIds: bundle.items.map((it) => it.id),
        }),
      });
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.queues)) setIgQueues(data.queues);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ยกเลิกคิวไม่สำเร็จ" });
        return;
      }

      const results: Array<{
        code: string;
        igCommentAction?: string;
        promotedHandle: string | null;
        promotedDmSent: boolean;
      }> = Array.isArray(data.results) ? data.results : [];

      const deletedCount = results.filter((r) => r.igCommentAction === "deleted").length;
      const repliedCount = results.filter((r) => r.igCommentAction === "replied_cancel").length;
      const promotedList = results.filter((r) => r.promotedHandle);

      const igNote =
        deletedCount > 0
          ? ` · ลบเม้นต์บน IG แล้ว ${deletedCount} รายการ`
          : repliedCount > 0
          ? ` · เม้นต์แจ้งยกเลิกใต้โพสต์แล้ว ${repliedCount} รายการ`
          : "";
      const promNote =
        promotedList.length > 0
          ? ` → เลื่อน ${promotedList
              .map(
                (p) => `@${p.promotedHandle}${p.promotedDmSent ? " (ทักแชทแล้ว)" : ""}`
              )
              .join(", ")} ขึ้นคิว 1`
          : "";

      setFeedback({
        type: "ok",
        text: `ยกเลิกคิว [${codesText}] ของ ${label} เรียบร้อย${igNote}${promNote}`,
      });
    } finally {
      setCancellingBundleKey(null);
    }
  };

  const handleOpenManualPaidModal = async (bundle: CustomerQueueBundle, slipNote?: string) => {
    const cleanHandle = bundle.igHandle.replace(/^@/, "").toLowerCase();
    const localHit = customers.find(
      (c) =>
        (bundle.igsid && c.igScopedId === bundle.igsid) ||
        (cleanHandle && c.igHandle?.replace(/^@/, "").toLowerCase() === cleanHandle)
    );

    setManualPaidModal({
      bundle,
      loadingProfile: true,
      customerName: localHit?.name || "",
      phone: localHit?.phone || "",
      address: localHit?.address?.replace(/\s*\/\s*$/, "").trim() || "",
      postalCode: localHit?.postalCode || "",
      sendThankYouDm: true,
      slipNote,
      hasSavedProfile: Boolean(localHit?.address),
      submitting: false,
    });

    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "lookup_queue_customer",
          igHandle: bundle.igHandle,
          igsid: bundle.igsid,
        }),
      });
      const data = await res.json().catch(() => null);
      setManualPaidModal((prev) => {
        if (!prev || prev.bundle.key !== bundle.key) return prev;
        const foundCust = data?.customer;
        const sessSlip = data?.sessionSlip;
        const autoSlipNote =
          prev.slipNote ||
          (sessSlip?.amount || sessSlip?.bankName
            ? `พบสลิปในระบบ${sessSlip.amount ? ` ฿${Number(sessSlip.amount).toLocaleString()}` : ""}${
                sessSlip.bankName ? ` (${sessSlip.bankName})` : ""
              }`
            : undefined);
        return {
          ...prev,
          loadingProfile: false,
          customerName: prev.customerName || foundCust?.name || "",
          phone: prev.phone || foundCust?.phone || "",
          address: prev.address || foundCust?.address || "",
          postalCode: prev.postalCode || foundCust?.postalCode || "",
          hasSavedProfile: Boolean(foundCust?.address || prev.hasSavedProfile),
          slipNote: autoSlipNote,
        };
      });
    } catch {
      setManualPaidModal((prev) => (prev ? { ...prev, loadingProfile: false } : prev));
    }
  };

  const handleRecheckPaymentBundle = async (bundle: CustomerQueueBundle) => {
    setRecheckingBundleKey(bundle.key);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "recheck_payment_queue",
          queueIds: bundle.items.map((it) => it.id),
        }),
      });
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.queues)) setIgQueues(data.queues);

      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || data?.message || "ตรวจสอบไม่สำเร็จ" });
        return;
      }

      if (data.status === "paid_and_moved" || data.status === "already_in_shipping") {
        setShippingRefreshKey((k) => k + 1);
        setFeedback({ type: "ok", text: data.message });
      } else if (data.status === "slip_found_no_address") {
        const note = `พบสลิปโอน${
          data.slipAmount ? ` ฿${Number(data.slipAmount).toLocaleString()}` : ""
        }${data.slipBankName ? ` (${data.slipBankName})` : ""} แต่ยังไม่มีที่อยู่ในแชทหรือฐานข้อมูล`;
        setFeedback({ type: "ok", text: data.message });
        void handleOpenManualPaidModal(bundle, note);
      } else {
        setFeedback({ type: "err", text: data.message || "ยังไม่พบสลิปในแชท IG ล่าสุด" });
      }
    } finally {
      setRecheckingBundleKey(null);
    }
  };

  const handleSubmitManualPaid = async () => {
    if (!manualPaidModal || manualPaidModal.submitting) return;
    setManualPaidModal((prev) => (prev ? { ...prev, submitting: true } : prev));
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mark_queue_manual_paid",
          queueIds: manualPaidModal.bundle.items.map((it) => it.id),
          customerName: manualPaidModal.customerName.trim(),
          phone: manualPaidModal.phone.trim(),
          address: manualPaidModal.address.trim(),
          postalCode: manualPaidModal.postalCode.trim(),
          sendThankYouDm: manualPaidModal.sendThankYouDm,
        }),
      });
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.queues)) setIgQueues(data.queues);

      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || data?.message || "บันทึกโอนแล้วไม่สำเร็จ" });
        setManualPaidModal((prev) => (prev ? { ...prev, submitting: false } : prev));
        return;
      }

      setManualPaidModal(null);
      setShippingRefreshKey((k) => k + 1);
      setFeedback({ type: "ok", text: data.message || "ย้ายเข้ารอจัดส่งเรียบร้อยแล้ว" });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
      setManualPaidModal((prev) => (prev ? { ...prev, submitting: false } : prev));
    }
  };

  const handleSendQ2Qr = async (q: IgCommentQueueRecord) => {
    setBusyQueueId(q.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send_payment_dm", queueId: q.id }),
      });
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.queues)) setIgQueues(data.queues);
      setFeedback({
        type: res.ok && data?.ok ? "ok" : "err",
        text:
          res.ok && data?.ok
            ? `ส่งรูป QR ให้ ${formatHandleWithName(q.commenterUsername, q.commenterName)} แล้ว`
            : data?.error || "ส่งแชทไม่สำเร็จ",
      });
    } finally {
      setBusyQueueId(null);
    }
  };

  const handleRevalidateComments = async () => {
    setRevalidatingComments(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revalidate_queues" }),
      });
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.queues)) setIgQueues(data.queues);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "เช็กเม้นต์ไม่สำเร็จ" });
        return;
      }
      setFeedback({
        type: "ok",
        text:
          (data.deletedCount ?? 0) > 0
            ? `พบลูกค้าลบเม้นต์ ${data.deletedCount} รายการ (${(data.deletedCodes ?? []).join(", ")}) → ตัดคิว/เลื่อนคิว 2 อัตโนมัติแล้ว`
            : `ตรวจเม้นต์จริงครบ ${data.checkedCount ?? 0} คิวแล้ว — ทุกคอมเมนต์ยังอยู่ครบ`,
      });
    } finally {
      setRevalidatingComments(false);
    }
  };

  const handleRun1HourReminders = async () => {
    setRunningReminders(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_1h_reminders" }),
      });
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.queues)) setIgQueues(data.queues);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "เช็กคิวเกิน 1 ชม. ไม่สำเร็จ" });
        return;
      }
      setFeedback({
        type: "ok",
        text:
          (data.telegramNotifiedCount ?? 0) > 0 || (data.dmRemindedCount ?? 0) > 0
            ? `จี้ถามลูกค้าค้างเกิน 1 ชม. แล้ว ${data.dmRemindedCount ?? 0} แชท + แจ้ง Telegram ${data.telegramNotifiedCount ?? 0} รายการ`
            : "ยังไม่มีลูกค้าที่ F เกิน 1 ชม. แล้วยังไม่ยืนยันครับ",
      });
    } finally {
      setRunningReminders(false);
    }
  };

  // ==================== WEB ORDER ACTIONS ====================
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

      if (action === "confirm_sold") {
        setShippingRefreshKey((k) => k + 1);
        setFeedback({
          type: "ok",
          text: `ยืนยัน #${orderId} แล้ว · ย้ายเข้าแท็บ "รอจัดส่ง" ของออเดอร์เว็บเรียบร้อย`,
        });
      } else if (action === "cancel_release") {
        setFeedback({ type: "ok", text: `ยกเลิก #${orderId} และคืนสต็อกเรียบร้อย` });
      } else {
        setFeedback({
          type: data.igDmConfirmed ? "ok" : "err",
          text: data.igDmConfirmed ? "ส่งแชทยืนยันเข้า IG แล้ว" : data.igDmError || "ส่งแชท IG ไม่สำเร็จ",
        });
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
        body: JSON.stringify({ title, count: orderList.length, batchText }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งป้ายจ่าหน้าเข้า Telegram ไม่สำเร็จ" });
        return;
      }
      setFeedback({
        type: "ok",
        text: `ส่งป้ายจ่าหน้า (${orderList.length} ออเดอร์) เข้ากลุ่ม Telegram แล้ว`,
      });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อ Telegram ไม่สำเร็จ" });
    } finally {
      setSendingTgId(null);
    }
  };

  // ==================== SHIPPED STAGE ACTIONS (BOTH IG & WEB) ====================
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
              igDisplayName: d.igDisplayName,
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
        setDispatches((prev) => prev.map((x) => (x.entryId === d.entryId ? r.dispatch : x)));
      }
      setFeedback({
        type: r?.sent ? "ok" : "err",
        text: r?.sent
          ? `ส่งแจ้งจัดส่งให้ ${formatHandleWithName(d.igHandle, d.igDisplayName, d.customerName)} แล้ว`
          : `ติดกฎ Meta (${r?.reason === "outside_24h" ? "เกิน 24 ชม." : "ไม่พบแชท"}) — กด "ก๊อป+เปิดแชท" เพื่อวางส่งเองได้เลย`,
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
        setFeedback({ type: "err", text: data?.error || "อัปเดตสถานะไม่สำเร็จ" });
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
        text: `ติ๊ก "แจ้งแชทแล้ว" ให้ ${updatedMap.size} รายการเรียบร้อย`,
      });
    } finally {
      setMarkingManualDispatches(false);
    }
  };

  const handleMarkDeliveryStatus = async (
    entryId: string,
    deliveryStatus: "in_transit" | "received" | "completed"
  ) => {
    setBusyDispatchId(entryId);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/shipping-confirm", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryIds: [entryId], deliveryStatus }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "อัปเดตสถานะรับสินค้าไม่สำเร็จ" });
        return;
      }
      const saved: ShippingDispatchRecord | undefined = data.dispatches?.[0];
      if (saved) {
        setDispatches((prev) => prev.map((x) => (x.entryId === saved.entryId ? saved : x)));
      }
      setFeedback({
        type: "ok",
        text:
          deliveryStatus === "received"
            ? 'อัปเดตสถานะเป็น "ลูกค้ารับสินค้าแล้ว" เรียบร้อย'
            : deliveryStatus === "completed"
            ? 'อัปเดตสถานะเป็น "เรียบร้อยแล้ว" เรียบร้อย'
            : 'เปลี่ยนกลับเป็น "กำลังจัดส่ง" แล้ว',
      });
    } finally {
      setBusyDispatchId(null);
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
            igDisplayName: d.igDisplayName,
            igScopedId: d.igScopedId,
            itemCodes: d.itemCodes,
            trackingNumber: (histTrackingMap[d.entryId] ?? d.trackingNumber ?? "").trim() || undefined,
            carrier: d.carrier || undefined,
          })),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งแชทแจ้งลูกค้าไม่สำเร็จ" });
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
        text: `ส่งแจ้งจัดส่ง ${data.total} แชท · สำเร็จ ${data.sentCount} แชท${
          data.failedCount > 0 ? ` · ติดกฎ Meta ${data.failedCount} แชท` : ""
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
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setDispatches((prev) => prev.filter((x) => x.entryId !== d.entryId));
        setSelectedDispatchIds((prev) => {
          const next = new Set(prev);
          next.delete(d.entryId);
          return next;
        });
        setShippingRefreshKey((k) => k + 1);
        setFeedback({
          type: "ok",
          text: `ย้ายออเดอร์ของ ${d.customerName} กลับไปที่ "รอจัดส่ง" แล้ว`,
        });
      } else {
        setFeedback({
          type: "err",
          text: data?.error || "ย้ายกลับรอจัดส่งไม่สำเร็จ กรุณาลองอีกครั้ง",
        });
      }
    } finally {
      setBusyDispatchId(null);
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
        setFeedback({ type: "err", text: data?.error || "ดึงข้อมูลลูกค้าจากแชท IG ไม่สำเร็จ" });
        return;
      }
      const r = data.result;
      setImportCursor(r.hasMore ? r.nextCursor : null);
      setFeedback({
        type: "ok",
        text: `สแกนแชท IG ${r.conversationsScanned} ห้อง → บันทึกลูกค้า ${r.customersImported} รายแล้ว`,
      });
      await loadOrdersAndCustomers();
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อระบบดึงแชท IG ไม่สำเร็จ" });
    } finally {
      setImportingIg(false);
    }
  };

  const handleCopyText = async (id: string, text: string) => {
    const ok = await copyTextReliable(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2200);
    }
  };

  // ==================== FILTERED LISTS ====================
  const pendingWebOrders = useMemo(() => orders.filter(isPendingOrder), [orders]);
  const cancelledWebOrders = useMemo(
    () => orders.filter((o) => o.status === "cancelled"),
    [orders]
  );

  const visibleWebOrders = useMemo(() => {
    const base = webStage === "cancelled" ? cancelledWebOrders : pendingWebOrders;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((o) =>
      [
        o.orderId,
        o.customer.name,
        o.customer.phone,
        o.customer.address,
        o.customer.igHandle || "",
        ...o.items.map((i) => `${i.code} ${i.title}`),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [webStage, cancelledWebOrders, pendingWebOrders, query]);

  const igDispatches = useMemo(() => dispatches.filter((d) => d.source === "ig_dm"), [dispatches]);
  const webDispatches = useMemo(() => dispatches.filter((d) => d.source === "web"), [dispatches]);

  const channelDispatches = channel === "web" ? webDispatches : igDispatches;

  const searchFilteredDispatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return channelDispatches;
    return channelDispatches.filter((d) =>
      `${d.customerName} ${d.phone} ${d.igHandle || ""} ${d.igDisplayName || ""} ${d.orderRef} ${d.trackingNumber || ""} ${(d.itemCodes || []).join(" ")}`
        .toLowerCase()
        .includes(q)
    );
  }, [channelDispatches, query]);

  const unsentDispatchCount = useMemo(
    () => searchFilteredDispatches.filter((d) => !d.igDmSent).length,
    [searchFilteredDispatches]
  );
  const inTransitDispatchCount = useMemo(
    () => searchFilteredDispatches.filter((d) => d.deliveryStatus === "in_transit").length,
    [searchFilteredDispatches]
  );
  const receivedDoneDispatchCount = useMemo(
    () =>
      searchFilteredDispatches.filter(
        (d) => d.deliveryStatus === "received" || d.deliveryStatus === "completed"
      ).length,
    [searchFilteredDispatches]
  );

  const filteredDispatches = useMemo(() => {
    if (shippedDmFilter === "unsent") return searchFilteredDispatches.filter((d) => !d.igDmSent);
    if (shippedDmFilter === "in_transit")
      return searchFilteredDispatches.filter((d) => d.deliveryStatus === "in_transit");
    if (shippedDmFilter === "received_done")
      return searchFilteredDispatches.filter(
        (d) => d.deliveryStatus === "received" || d.deliveryStatus === "completed"
      );
    return searchFilteredDispatches;
  }, [searchFilteredDispatches, shippedDmFilter]);

  const selectedVisibleDispatches = useMemo(
    () => filteredDispatches.filter((d) => selectedDispatchIds.has(d.entryId)),
    [filteredDispatches, selectedDispatchIds]
  );

  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = !q
      ? [...customers]
      : customers.filter((c) =>
          `${c.phone} ${c.name} ${c.address} ${c.postalCode || ""} ${c.igHandle || ""} ${(c.igItemCodes || []).join(" ")}`
            .toLowerCase()
            .includes(q)
        );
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

  const showingShippingPanel =
    (channel === "ig" && igStage === "ready_to_ship") ||
    (channel === "web" && webStage === "ready_to_ship");

  const showingShippedList =
    (channel === "ig" && igStage === "shipped") || (channel === "web" && webStage === "shipped");

  const totalIgActiveCount =
    pendingFBundles.length + awaitingPayBundles.length + igReadyToShipCount;
  const totalWebActiveCount = pendingWebOrders.length + webReadyToShipCount;

  // ==================== RENDER SHIPPED SECTION (SHARED BY IG & WEB) ====================
  const renderShippedList = () => (
    <div className="space-y-2.5">
      {/* Sub-filter Pills: All / Unsent DM / In Transit / Received & Done */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <button
            type="button"
            onClick={() => setShippedDmFilter("all")}
            className={`rounded-full px-3 py-1 font-medium transition ${
              shippedDmFilter === "all"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "bg-white text-stone-600 ring-1 ring-[#EAE4D9] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2A2824]"
            }`}
          >
            ทั้งหมด ({searchFilteredDispatches.length})
          </button>
          <button
            type="button"
            onClick={() => setShippedDmFilter("unsent")}
            className={`rounded-full px-3 py-1 font-medium transition ${
              shippedDmFilter === "unsent"
                ? "bg-amber-500 text-white"
                : unsentDispatchCount > 0
                ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:ring-amber-900"
                : "bg-white text-stone-500 ring-1 ring-[#EAE4D9] dark:bg-[#191816] dark:text-stone-400 dark:ring-[#2A2824]"
            }`}
          >
            ยังไม่แจ้งแชท ({unsentDispatchCount})
          </button>
          <button
            type="button"
            onClick={() => setShippedDmFilter("in_transit")}
            className={`rounded-full px-3 py-1 font-medium transition ${
              shippedDmFilter === "in_transit"
                ? "bg-sky-600 text-white"
                : "bg-white text-stone-600 ring-1 ring-[#EAE4D9] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2A2824]"
            }`}
          >
            กำลังจัดส่ง ({inTransitDispatchCount})
          </button>
          <button
            type="button"
            onClick={() => setShippedDmFilter("received_done")}
            className={`rounded-full px-3 py-1 font-medium transition ${
              shippedDmFilter === "received_done"
                ? "bg-emerald-600 text-white"
                : "bg-white text-stone-600 ring-1 ring-[#EAE4D9] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2A2824]"
            }`}
          >
            รับของแล้ว / เรียบร้อย ({receivedDoneDispatchCount})
          </button>
        </div>
      </div>

      {filteredDispatches.length === 0 ? (
        <div className="rounded-2xl border border-[#EAE4D9] bg-white py-12 text-center dark:border-[#292723] dark:bg-[#191816]">
          <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
            {channelDispatches.length === 0
              ? "ยังไม่มีรายการที่จัดส่งแล้ว"
              : shippedDmFilter === "unsent"
              ? "แจ้งแชทลูกค้าครบทุกคนแล้ว"
              : "ไม่พบรายการในตัวกรองนี้"}
          </p>
        </div>
      ) : (
        <>
          {/* Minimal Multi-Select Bulk Send Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#EAE4D9] bg-white px-3.5 py-2.5 dark:border-[#292723] dark:bg-[#191816]">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  const allVisibleSelected =
                    filteredDispatches.length > 0 &&
                    filteredDispatches.every((d) => selectedDispatchIds.has(d.entryId));
                  setSelectedDispatchIds(
                    allVisibleSelected ? new Set() : new Set(filteredDispatches.map((d) => d.entryId))
                  );
                }}
                className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-stone-700 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
              >
                {filteredDispatches.length > 0 &&
                filteredDispatches.every((d) => selectedDispatchIds.has(d.entryId))
                  ? "ล้างที่เลือก"
                  : `เลือกทั้งหมด (${filteredDispatches.length})`}
              </button>

              {unsentDispatchCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedDispatchIds(
                      new Set(filteredDispatches.filter((d) => !d.igDmSent).map((d) => d.entryId))
                    )
                  }
                  className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300"
                >
                  เลือกยังไม่แจ้ง ({filteredDispatches.filter((d) => !d.igDmSent).length})
                </button>
              )}

              {selectedVisibleDispatches.length > 0 && (
                <span className="text-[11px] text-stone-500 dark:text-stone-400">
                  เลือก {selectedVisibleDispatches.length} แชท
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
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 disabled:opacity-50 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>ติ๊กแจ้งแล้ว ({selectedVisibleDispatches.filter((d) => !d.igDmSent).length})</span>
                </button>
              )}

              <button
                type="button"
                disabled={bulkSendingDispatches || selectedVisibleDispatches.length === 0}
                onClick={() => void handleBulkSendSelectedDispatches(selectedVisibleDispatches)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-700 disabled:opacity-45"
              >
                {bulkSendingDispatches ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>
                  {bulkSendingDispatches
                    ? "กำลังส่ง..."
                    : `ส่งแชทแจ้งจัดส่ง (${selectedVisibleDispatches.length})`}
                </span>
              </button>
            </div>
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
                className={`rounded-2xl border bg-white p-3.5 transition dark:bg-[#191816] ${
                  isSelected
                    ? "border-emerald-400 dark:border-emerald-700"
                    : "border-[#EAE4D9] dark:border-[#292723]"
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
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
                            {formatHandleWithName(d.igHandle, d.igDisplayName, d.customerName)}
                          </span>
                          {d.igHandle && d.customerName && (
                            <span className="text-[11.5px] font-normal text-stone-500 dark:text-stone-400">
                              · {d.customerName}
                            </span>
                          )}
                          <span className="font-mono text-[11px] font-normal text-stone-400">
                            {d.phone}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {d.itemCodes.length > 0 && (
                            <span className="rounded-md bg-[#FAF8F4] px-2 py-0.5 font-mono font-medium text-stone-700 ring-1 ring-[#EAE4D9] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#302D29]">
                              {d.itemCodes.join(", ")}
                            </span>
                          )}
                          {d.trackingNumber && (
                            <span className="rounded-md bg-sky-50/70 px-2 py-0.5 font-mono text-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
                              {d.trackingNumber}
                              {d.carrier ? ` (${d.carrier})` : ""}
                            </span>
                          )}
                          {/* Delivery Lifecycle Badge (Received / 6-day Completed / In Transit) */}
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-normal ${
                              d.deliveryStatus === "received"
                                ? "bg-emerald-100/80 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                : d.deliveryStatus === "completed"
                                ? "bg-stone-100 text-stone-600 dark:bg-[#262420] dark:text-stone-300"
                                : "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300"
                            }`}
                          >
                            {d.deliveryStatus === "received"
                              ? "ลูกค้ารับสินค้าแล้ว"
                              : d.deliveryStatus === "completed"
                              ? "เรียบร้อยแล้ว"
                              : "กำลังจัดส่ง"}
                          </span>
                          {/* IG DM Shipped Notification Status */}
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-normal ${
                              d.igDmSent
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                                : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                            }`}
                          >
                            {d.igDmSent
                              ? d.igDmStatus === "manual_sent"
                                ? "แจ้งแชทแล้ว (ส่งเอง)"
                                : "แจ้งแชทแล้ว"
                              : d.igDmStatus === "outside_24h"
                              ? "ติดกฎ Meta 24 ชม."
                              : "ยังไม่แจ้งแชท"}
                          </span>
                        </div>
                        {d.receivedNote && (
                          <p className="text-[11px] font-normal text-stone-400">
                            {d.receivedNote}
                            {d.reviewReplySent ? " · ตอบชวนรีวิวส่งฟรีแล้ว" : ""}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] font-normal text-stone-400">
                        {formatDateTime(d.shippedAt)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <input
                        type="text"
                        value={histTrackingMap[d.entryId] ?? d.trackingNumber ?? ""}
                        onChange={(e) =>
                          setHistTrackingMap((prev) => ({ ...prev, [d.entryId]: e.target.value }))
                        }
                        placeholder="เลข Tracking..."
                        className="min-w-[130px] flex-1 rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] px-2.5 py-1.5 font-mono text-[11px] font-normal text-[#181715] focus:border-stone-500 focus:bg-white focus:outline-none dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-100"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResendHistoryDm(d)}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                        <span>{d.igDmSent ? "ส่งซ้ำ" : "ส่งแชท IG"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void copyTextReliable(msgToCopy);
                          setCopiedId(`hist_open_${d.entryId}`);
                          setTimeout(() => setCopiedId(null), 2400);
                          const chatUrl = getIgDirectChatUrl(d.igHandle);
                          if (chatUrl) window.open(chatUrl, "_blank", "noopener,noreferrer");
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                      >
                        {copiedId === `hist_open_${d.entryId}` ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <ExternalLink className="h-3 w-3 text-stone-400" />
                        )}
                        <span>{d.igHandle ? "ก๊อป+เปิดแชท" : "ก๊อป"}</span>
                      </button>
                      {!d.igDmSent && (
                        <button
                          type="button"
                          disabled={markingManualDispatches}
                          onClick={() => void handleMarkDispatchesManualSent([d.entryId], true)}
                          className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          <span>ติ๊กแจ้งแล้ว</span>
                        </button>
                      )}
                      {d.deliveryStatus === "in_transit" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkDeliveryStatus(d.entryId, "received")}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                        >
                          <PackageCheck className="h-3 w-3 text-emerald-600" />
                          <span>รับของแล้ว</span>
                        </button>
                      )}
                      {matchedWebOrder && (
                        <button
                          type="button"
                          onClick={() => setSelectedOrder(matchedWebOrder)}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                        >
                          <Receipt className="h-3 w-3 text-stone-400" />
                          <span>สลิป</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUndoDispatch(d)}
                        title="ย้ายกลับไปรอจัดส่ง"
                        className="inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-normal text-stone-400 hover:bg-stone-100 hover:text-rose-600 dark:hover:bg-[#262421]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>กลับรอส่ง</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );

  // ==================== RENDER IG QUEUE CARDS (STAGES 1 & 2) ====================
  const renderIgQueueBundles = (
    bundles: CustomerQueueBundle[],
    mode: "f_pending" | "awaiting_pay"
  ) => (
    <div className="space-y-2.5">
      {/* Minimal Stage Utility Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#EAE4D9] bg-white px-3.5 py-2.5 dark:border-[#292723] dark:bg-[#191816]">
        <p className="text-xs font-normal text-stone-500 dark:text-stone-400">
          {mode === "f_pending"
            ? "ลูกค้าเม้นต์ F คิว 1 แล้ว · รอแอดมินหรือลูกค้าพิมพ์ยืนยันเพื่อส่งรูป QR"
            : "ส่งยอดรวม + รูป QR ไปในแชทแล้ว · รอลูกค้าโอนส่งสลิป"}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {mode === "f_pending" && (
            <button
              type="button"
              disabled={runningReminders || loadingQueues}
              onClick={() => void handleRun1HourReminders()}
              className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:border-stone-400 disabled:opacity-50 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
            >
              {runningReminders ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <BellRing className="h-3 w-3 text-indigo-500" />
              )}
              <span>จี้เกิน 1 ชม.</span>
            </button>
          )}
          <button
            type="button"
            disabled={revalidatingComments || loadingQueues}
            onClick={() => void handleRevalidateComments()}
            className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:border-stone-400 disabled:opacity-50 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
          >
            {revalidatingComments ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <ShieldAlert className="h-3 w-3 text-amber-500" />
            )}
            <span>เช็กเม้นต์ลบ</span>
          </button>
        </div>
      </div>

      {/* Manual QR Fallback when Meta 24h blocks automatic DM */}
      {manualQrFallback && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5 text-xs dark:border-amber-900/60 dark:bg-amber-950/25">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-amber-950 dark:text-amber-200">
              ส่งแบบกดก๊อปให้ {formatHandleWithName(manualQrFallback.igHandle, manualQrFallback.customerName)}
            </p>
            <button
              type="button"
              onClick={() => setManualQrFallback(null)}
              className="text-amber-700 hover:text-amber-950 dark:text-amber-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-1 text-[11px] font-normal text-amber-900/80 dark:text-amber-200/80">
            {manualQrFallback.reason}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyText("manual_qr_txt", manualQrFallback.summaryText)}
              className="inline-flex items-center gap-1 rounded-xl bg-[#181715] px-3 py-1.5 text-[11px] font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
            >
              {copiedId === "manual_qr_txt" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedId === "manual_qr_txt" ? "ก๊อปแล้ว" : "1. ก๊อปข้อความสรุปยอด"}</span>
            </button>
            <a
              href={manualQrFallback.qrImageUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-[11px] font-medium text-amber-900 dark:border-amber-800 dark:bg-[#22201D] dark:text-amber-200"
            >
              <QrCode className="h-3.5 w-3.5" />
              <span>2. เปิดรูป QR</span>
            </a>
            {manualQrFallback.igHandle && (
              <a
                href={`https://ig.me/m/${encodeURIComponent(manualQrFallback.igHandle)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11px] font-medium text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>3. เปิดแชท @{manualQrFallback.igHandle}</span>
              </a>
            )}
          </div>
        </div>
      )}

      {loadingQueues ? (
        <div className="flex items-center justify-center rounded-2xl border border-[#EAE4D9] bg-white py-12 text-xs text-stone-400 dark:border-[#292723] dark:bg-[#191816]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          กำลังโหลดคิวแชท IG...
        </div>
      ) : bundles.length === 0 ? (
        <div className="rounded-2xl border border-[#EAE4D9] bg-white py-12 text-center dark:border-[#292723] dark:bg-[#191816]">
          <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
            {mode === "f_pending"
              ? "ไม่มีลูกค้าค้าง F รอยืนยันในตอนนี้"
              : "ไม่มีรายการรอโอนค้างอยู่ในตอนนี้"}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {bundles.map((bundle) => {
            const isBusy = busyBundleKey === bundle.key;
            const grandTotal = bundle.allPriced ? bundle.subtotal + igShippingFee : null;

            return (
              <div
                key={bundle.key}
                className="rounded-2xl border border-[#EAE4D9] bg-white p-3.5 dark:border-[#292723] dark:bg-[#191816]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
                      {formatHandleWithName(bundle.igHandle, bundle.customerName, bundle.igsid)}
                    </span>
                    <span className="rounded-full bg-[#FAF8F4] px-2 py-0.5 text-[11px] font-normal text-stone-600 ring-1 ring-[#EAE4D9] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#302D29]">
                      {bundle.items.length} ชิ้น
                    </span>
                    {grandTotal !== null && (
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        ฿{grandTotal.toLocaleString()}
                      </span>
                    )}
                    {bundle.reminded && mode === "f_pending" && (
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10.5px] font-normal text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300">
                        จี้ถามแล้ว
                      </span>
                    )}
                    {bundle.ccStrikes > 0 && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-normal text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                        <AlertTriangle className="h-3 w-3" />
                        <span>ลบเม้นต์ {bundle.ccStrikes} ครั้ง</span>
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-normal text-stone-400">
                    {formatDateTime(bundle.latestAt)}
                  </span>
                </div>

                {/* Item Chips */}
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {bundle.items.map((it) => (
                    <div
                      key={it.id}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] px-2.5 py-1 text-xs dark:border-[#302D29] dark:bg-[#22201D]"
                    >
                      <span className="font-mono font-medium text-[#181715] dark:text-stone-100">
                        {it.productCode || "IG"}
                      </span>
                      {it.productPrice ? (
                        <span className="font-normal text-stone-500 dark:text-stone-400">
                          ฿{it.productPrice.toLocaleString()}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        title="ยกเลิกคิวตัวนี้ (ไม่ดันคิวถัดไปอัตโนมัติ)"
                        disabled={busyQueueId === it.id}
                        onClick={() => void handleCancelQueueItem(it)}
                        className="rounded-full p-0.5 text-stone-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-950"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Clean Action Row */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {mode === "f_pending" ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy || cancellingBundleKey === bundle.key}
                        onClick={() => void handleConfirmIgBundle(bundle)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        <span>ยืนยันรวม {bundle.items.length} ชิ้น + ส่ง QR</span>
                      </button>

                      {bundle.igHandle && (
                        <a
                          href={`https://ig.me/m/${encodeURIComponent(bundle.igHandle)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-stone-400 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-stone-400" />
                          <span>เปิดแชท IG</span>
                        </a>
                      )}

                      <button
                        type="button"
                        disabled={isBusy || cancellingBundleKey === bundle.key}
                        onClick={() => void handleCancelIgBundle(bundle)}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
                      >
                        {cancellingBundleKey === bundle.key ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        <span>ยกเลิกคิว</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={
                          isBusy ||
                          recheckingBundleKey === bundle.key ||
                          cancellingBundleKey === bundle.key
                        }
                        onClick={() => void handleOpenManualPaidModal(bundle)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>โอนแล้ว</span>
                      </button>

                      <button
                        type="button"
                        disabled={
                          isBusy ||
                          recheckingBundleKey === bundle.key ||
                          cancellingBundleKey === bundle.key
                        }
                        onClick={() => void handleRecheckPaymentBundle(bundle)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-stone-700 transition hover:border-stone-400 disabled:opacity-50 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                      >
                        {recheckingBundleKey === bundle.key ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5 text-stone-500" />
                        )}
                        <span>ตรวจสอบอีกครั้ง</span>
                      </button>

                      <button
                        type="button"
                        disabled={
                          isBusy ||
                          recheckingBundleKey === bundle.key ||
                          cancellingBundleKey === bundle.key
                        }
                        onClick={() => void handleConfirmIgBundle(bundle)}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 transition hover:border-stone-400 disabled:opacity-50 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <QrCode className="h-3.5 w-3.5 text-stone-500" />
                        )}
                        <span>ส่ง QR ซ้ำ</span>
                      </button>

                      {bundle.igHandle && (
                        <a
                          href={`https://ig.me/m/${encodeURIComponent(bundle.igHandle)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:border-stone-400 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-stone-400" />
                          <span>แชท IG</span>
                        </a>
                      )}

                      <button
                        type="button"
                        disabled={
                          isBusy ||
                          recheckingBundleKey === bundle.key ||
                          cancellingBundleKey === bundle.key
                        }
                        onClick={() => void handleCancelIgBundle(bundle)}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
                      >
                        {cancellingBundleKey === bundle.key ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        <span>ยกเลิกคิว</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Optional Quiet Collapsible for Reserve Queue 2+ */}
      {mode === "f_pending" && reserveQ2Items.length > 0 && (
        <div className="rounded-2xl border border-[#EAE4D9] bg-white px-3.5 py-2.5 dark:border-[#292723] dark:bg-[#191816]">
          <button
            type="button"
            onClick={() => setShowReserveQ2((v) => !v)}
            className="flex w-full items-center justify-between text-xs font-medium text-stone-600 dark:text-stone-300"
          >
            <span>คิวสำรอง (คิว 2 ขึ้นไป · {reserveQ2Items.length} รายการ)</span>
            <span className="text-[11px] font-normal text-stone-400">
              {showReserveQ2 ? "ซ่อน" : "ดูทั้งหมด"}
            </span>
          </button>
          {showReserveQ2 && (
            <div className="mt-2.5 space-y-2 border-t border-[#F1ECE3] pt-2.5 dark:border-[#262420]">
              {reserveQ2Items.map((q) => (
                <div
                  key={q.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[10.5px] font-medium text-stone-600 dark:bg-[#24221F] dark:text-stone-300">
                      คิว {q.queueNumber}
                    </span>
                    <span className="font-mono font-medium text-[#181715] dark:text-stone-100">
                      {q.productCode}
                    </span>
                    <span className="text-stone-600 dark:text-stone-300">
                      {formatHandleWithName(q.commenterUsername, q.commenterName, q.commenterIgsid)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyQueueId === q.id}
                      onClick={() => void handleSendQ2Qr(q)}
                      className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      ทักส่ง QR
                    </button>
                    <button
                      type="button"
                      disabled={busyQueueId === q.id}
                      onClick={() => void handleCancelQueueItem(q)}
                      className="rounded-lg border border-[#E5DFD3] px-2 py-1 text-[11px] text-stone-500 hover:text-rose-600 dark:border-[#302D29]"
                    >
                      ตัดคิว
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <section className="space-y-3">
      {/* ==================== TOP BAR: CLEAN 3-CHANNEL SEGMENTED CONTROL ==================== */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex rounded-2xl bg-[#EFEAE1] p-1 dark:bg-[#1E1D1A]">
          <button
            type="button"
            onClick={() => handleSelectChannel("ig")}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition sm:flex-none ${
              channel === "ig"
                ? "bg-white text-[#181715] shadow-2xs dark:bg-[#2C2A26] dark:text-[#F5F2EB]"
                : "text-stone-500 hover:text-[#181715] dark:text-stone-400 dark:hover:text-stone-200"
            }`}
          >
            <Instagram className="h-3.5 w-3.5 shrink-0" />
            <span>แชท IG</span>
            {totalIgActiveCount > 0 && (
              <span className="rounded-full bg-stone-100 px-1.5 py-0.2 text-[10.5px] text-stone-600 dark:bg-[#3A3732] dark:text-stone-200">
                {totalIgActiveCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleSelectChannel("web")}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition sm:flex-none ${
              channel === "web"
                ? "bg-white text-[#181715] shadow-2xs dark:bg-[#2C2A26] dark:text-[#F5F2EB]"
                : "text-stone-500 hover:text-[#181715] dark:text-stone-400 dark:hover:text-stone-200"
            }`}
          >
            <Globe className="h-3.5 w-3.5 shrink-0" />
            <span>ออเดอร์เว็บ</span>
            {totalWebActiveCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10.5px] ${
                  pendingWebOrders.length > 0
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : "bg-stone-100 text-stone-600 dark:bg-[#3A3732] dark:text-stone-200"
                }`}
              >
                {totalWebActiveCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleSelectChannel("customers")}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition sm:flex-none ${
              channel === "customers"
                ? "bg-white text-[#181715] shadow-2xs dark:bg-[#2C2A26] dark:text-[#F5F2EB]"
                : "text-stone-500 hover:text-[#181715] dark:text-stone-400 dark:hover:text-stone-200"
            }`}
          >
            <Users className="h-3.5 w-3.5 shrink-0" />
            <span>ลูกค้า ({(totalCustomers || customers.length).toLocaleString()})</span>
          </button>
        </div>

        {/* Shared Search & Refresh (hidden only when ShippingPanel displays its own search) */}
        {!showingShippingPanel && (
          <div className="flex w-full items-center gap-1.5 sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ค้นหาชื่อ, @IG, เบอร์, รหัส..."
                className="w-full rounded-xl border border-[#EAE4D9] bg-white py-2 pr-3 pl-8 text-xs font-normal text-[#181715] placeholder:text-stone-400 focus:border-stone-500 focus:outline-none dark:border-[#2C2A26] dark:bg-[#191816] dark:text-stone-100"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                void loadOrdersAndCustomers();
                void loadIgQueues();
                setShippingRefreshKey((k) => k + 1);
              }}
              disabled={loading || loadingQueues}
              title="รีเฟรชข้อมูล"
              aria-label="รีเฟรชข้อมูล"
              className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl border border-[#EAE4D9] bg-white text-stone-500 transition hover:text-[#181715] disabled:opacity-50 dark:border-[#2C2A26] dark:bg-[#191816] dark:text-stone-400"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading || loadingQueues ? "animate-spin" : ""}`}
              />
            </button>
          </div>
        )}
      </div>

      {/* ==================== CHANNEL SUB-STAGE PILLS ==================== */}
      {channel === "ig" && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              { id: "f_pending", label: "1. F รอยืนยัน", count: pendingFBundles.length },
              { id: "awaiting_pay", label: "2. รอโอน", count: awaitingPayBundles.length },
              { id: "ready_to_ship", label: "3. โอนแล้ว · รอจัดส่ง", count: igReadyToShipCount },
              { id: "shipped", label: "4. จัดส่งแล้ว", count: igDispatches.length },
            ] as const
          ).map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                setIgStage(st.id);
                setFeedback(null);
                setSelectedDispatchIds(new Set());
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                igStage === st.id
                  ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                  : "bg-white text-stone-600 ring-1 ring-[#EAE4D9] hover:text-[#181715] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#292723]"
              }`}
            >
              <span>{st.label}</span>
              <span
                className={`rounded-full px-1.5 text-[10.5px] ${
                  igStage === st.id
                    ? "bg-white/20 text-white dark:bg-black/15 dark:text-[#111110]"
                    : "bg-stone-100 text-stone-500 dark:bg-[#262420] dark:text-stone-400"
                }`}
              >
                {st.count}
              </span>
            </button>
          ))}
        </div>
      )}

      {channel === "web" && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              { id: "pending_slip", label: "1. ตรวจสลิป", count: pendingWebOrders.length },
              { id: "ready_to_ship", label: "2. รอจัดส่ง", count: webReadyToShipCount },
              { id: "shipped", label: "3. จัดส่งแล้ว", count: webDispatches.length },
              { id: "cancelled", label: "4. ยกเลิกแล้ว", count: cancelledWebOrders.length },
            ] as const
          ).map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                setWebStage(st.id);
                setFeedback(null);
                setSelectedDispatchIds(new Set());
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                webStage === st.id
                  ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                  : "bg-white text-stone-600 ring-1 ring-[#EAE4D9] hover:text-[#181715] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#292723]"
              }`}
            >
              <span>{st.label}</span>
              <span
                className={`rounded-full px-1.5 text-[10.5px] ${
                  webStage === st.id
                    ? "bg-white/20 text-white dark:bg-black/15 dark:text-[#111110]"
                    : "bg-stone-100 text-stone-500 dark:bg-[#262420] dark:text-stone-400"
                }`}
              >
                {st.count}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && !showingShippingPanel && (
        <div
          className={`rounded-xl border px-3 py-2 text-xs font-normal ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
              : "border-rose-200 bg-rose-50/70 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Always-mounted Shipping Panel (auto-filtered cleanly by IG vs Web channel!) */}
      <div className={showingShippingPanel ? "block" : "hidden"}>
        <AdminShippingConfirmPanel
          sourceFilter={channel === "web" ? "web" : "ig_dm"}
          refreshKey={shippingRefreshKey}
          onDataSync={handleQueueSync}
        />
      </div>

      {/* ==================== CHANNEL CONTENT ==================== */}
      {showingShippingPanel ? null : channel === "ig" && igStage === "f_pending" ? (
        renderIgQueueBundles(pendingFBundles, "f_pending")
      ) : channel === "ig" && igStage === "awaiting_pay" ? (
        renderIgQueueBundles(awaitingPayBundles, "awaiting_pay")
      ) : showingShippedList ? (
        renderShippedList()
      ) : channel === "web" ? (
        loading ? (
          <div className="flex items-center justify-center rounded-2xl border border-[#EAE4D9] bg-white py-12 text-xs text-stone-400 dark:border-[#292723] dark:bg-[#191816]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            กำลังโหลดออเดอร์หน้าเว็บ...
          </div>
        ) : visibleWebOrders.length === 0 ? (
          <div className="rounded-2xl border border-[#EAE4D9] bg-white py-12 text-center dark:border-[#292723] dark:bg-[#191816]">
            <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
              {webStage === "pending_slip"
                ? "ไม่มีออเดอร์หน้าเว็บรอตรวจสลิป"
                : "ไม่มีรายการที่ยกเลิก"}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleWebOrders.map((order) => {
              const statusMeta = ORDER_STATUS_META[order.status];
              const isBusy = busyOrderId === order.orderId;
              const isSendingTg = sendingTgId === order.orderId;
              return (
                <div
                  key={order.orderId}
                  className="rounded-2xl border border-[#EAE4D9] bg-white p-3.5 sm:p-4 dark:border-[#292723] dark:bg-[#191816]"
                >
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
                        <span className="font-mono text-sm font-semibold text-[#181715] dark:text-[#F5F2EB]">
                          #{order.orderId}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10.5px] font-normal ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[11px] font-normal text-stone-400">
                        {formatDateTime(order.createdAt)}
                        {order.slip ? ` · ${order.slip.sendingBankName}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-display text-base font-semibold text-emerald-700 dark:text-emerald-400">
                        ฿{order.grandTotal.toLocaleString()}
                      </p>
                      <p className="text-[10.5px] font-normal text-stone-400">
                        ฿{order.subtotal.toLocaleString()} + ส่ง ฿{order.shippingFee}
                      </p>
                    </div>
                  </div>

                  <div className="mt-2.5 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    <div className="rounded-xl bg-[#FAF8F4] p-2.5 text-xs dark:bg-[#22201D]">
                      <p className="font-semibold text-[#181715] dark:text-[#F5F2EB]">
                        {order.customer.name}
                        {order.customer.igHandle ? (
                          <span className="ml-1.5 font-normal text-stone-500 dark:text-stone-400">
                            · @{order.customer.igHandle.replace(/^@/, "")}
                          </span>
                        ) : null}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] font-normal text-stone-500 dark:text-stone-400">
                        <Phone className="h-3 w-3 shrink-0" />
                        <span>{order.customer.phone}</span>
                      </p>
                      <p className="mt-1 flex items-start gap-1 text-[11.5px] font-normal leading-snug text-stone-600 dark:text-stone-300">
                        <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-stone-400" />
                        <span>
                          {order.customer.address}
                          {order.customer.postalCode &&
                          !order.customer.address.includes(order.customer.postalCode)
                            ? ` ${order.customer.postalCode}`
                            : ""}
                        </span>
                      </p>
                    </div>

                    <div className="rounded-xl bg-[#FAF8F4] p-2.5 text-xs dark:bg-[#22201D]">
                      <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                        สินค้า ({order.items.length} ชิ้น)
                      </p>
                      <ul className="mt-1 space-y-1">
                        {order.items.map((it) => (
                          <li
                            key={it.id}
                            className="flex items-center justify-between gap-2 text-[11.5px]"
                          >
                            <span className="min-w-0 flex-1 truncate text-stone-700 dark:text-stone-200">
                              <span className="font-mono font-medium">[{it.code}]</span> {it.title}
                            </span>
                            <span className="shrink-0 font-medium text-[#181715] dark:text-[#F5F2EB]">
                              ฿{it.price.toLocaleString()}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedOrder(order)}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#181715] px-2.5 py-1.5 text-[11.5px] font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                      >
                        <Receipt className="h-3.5 w-3.5" />
                        <span>{order.slip ? "ดูสลิป" : "รายละเอียด"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(`lbl_${order.orderId}`, buildOrderPackingText(order))
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-stone-700 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                      >
                        {copiedId === `lbl_${order.orderId}` ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-stone-400" />
                        )}
                        <span>ก๊อปจ่าหน้า</span>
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
                        className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-stone-700 disabled:opacity-50 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                      >
                        {isSendingTg ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5 text-sky-600" />
                        )}
                        <span>ส่ง TG</span>
                      </button>
                    </div>

                    {order.status !== "cancelled" && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {order.status !== "confirmed" && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleOrderAction(order, "confirm_sold")}
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>ยืนยัน SOLD</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOrderAction(order, "cancel_release")}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-1.5 text-[11.5px] font-medium text-rose-700 hover:bg-rose-600 hover:text-white disabled:opacity-50 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>ยกเลิก</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* ==================== CUSTOMERS DIRECTORY ==================== */
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "orders", label: "ซื้อบ่อยสุด" },
                  { id: "spent", label: "ยอดซื้อสูงสุด" },
                  { id: "recent", label: "สั่งล่าสุด" },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setCustomerSort(s.id)}
                  className={`rounded-full px-3 py-1 text-[11.5px] font-medium transition ${
                    customerSort === s.id
                      ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                      : "bg-white text-stone-600 ring-1 ring-[#EAE4D9] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#292723]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-normal text-stone-400">
                {Math.min(customerVisibleCount, filteredCustomers.length)} / {filteredCustomers.length.toLocaleString()} ราย
              </span>
              <button
                type="button"
                onClick={() => void handleImportFromIg(false)}
                disabled={importingIg}
                className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 disabled:opacity-50 dark:border-[#302D29] dark:bg-[#191816] dark:text-stone-200"
              >
                {importingIg ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DownloadCloud className="h-3.5 w-3.5" />}
                <span>{importingIg ? "กำลังดึง..." : "ดึงลูกค้า IG"}</span>
              </button>
              {importCursor && (
                <button
                  type="button"
                  onClick={() => void handleImportFromIg(true)}
                  disabled={importingIg}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-[11px] font-medium text-stone-700 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                >
                  <span>ดึงต่อ</span>
                </button>
              )}
            </div>
          </div>

          {filteredCustomers.length === 0 ? (
            <div className="rounded-2xl border border-[#EAE4D9] bg-white py-12 text-center text-sm font-medium text-stone-500 dark:border-[#292723] dark:bg-[#191816]">
              ไม่พบข้อมูลลูกค้า
            </div>
          ) : (
            <>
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
                      className="cursor-pointer rounded-2xl border border-[#EAE4D9] bg-white p-3.5 text-xs transition hover:border-stone-400 dark:border-[#292723] dark:bg-[#191816] dark:hover:border-stone-600"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
                            {c.igHandle
                              ? formatHandleWithName(c.igHandle, c.igDisplayName, c.name)
                              : c.name}
                          </p>
                          <p className="mt-0.5 text-[11px] font-normal text-stone-500 dark:text-stone-400">
                            {c.igHandle && c.name ? `${c.name} · ` : ""}
                            <span className="font-mono">{c.phone}</span>
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className="rounded-full bg-[#FAF8F4] px-2 py-0.5 text-[10.5px] font-normal text-stone-600 ring-1 ring-[#EAE4D9] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#302D29]">
                            {c.orderCount} ครั้ง · {c.itemCount ?? c.orderCount} ตัว
                          </span>
                          {totalSpent > 0 && (
                            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                              ฿{totalSpent.toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="mt-1.5 font-normal leading-relaxed text-stone-500 dark:text-stone-400">
                        {addrFull}
                      </p>
                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-normal text-stone-400">
                          {formatDateTime(c.updatedAt)}
                        </span>
                        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => setSelectedCustomer(c)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-stone-700 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                          >
                            <History className="h-3 w-3 text-stone-400" />
                            <span>ประวัติ</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyText(`cust_${c.phone}`, copyAddr)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                          >
                            {copiedId === `cust_${c.phone}` ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3 text-stone-400" />
                            )}
                            <span>ก๊อปที่อยู่</span>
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
                    className="rounded-full border border-[#E5DFD3] bg-white px-4 py-2 text-xs font-medium text-stone-700 hover:border-stone-400 dark:border-[#302D29] dark:bg-[#191816] dark:text-stone-200"
                  >
                    โหลดเพิ่ม ({filteredCustomers.length - customerVisibleCount} ราย)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== MODAL: META-BLOCKED BULK SHIPPED CHECKLIST ==================== */}
      {bulkDispatchModalOpen && bulkDispatchResults.length > 0 && (() => {
        const failedRows = bulkDispatchResults.filter((r) => !r.sent);
        const sentRows = bulkDispatchResults.filter((r) => r.sent);
        return (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
            onClick={() => setBulkDispatchModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl dark:bg-[#191816]"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[#ECE6DC] bg-[#FAF8F4] px-4 py-3.5 dark:border-[#282623] dark:bg-[#161513]">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white">
                    <AlertCircle className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-[#181715] dark:text-[#F5F2EB]">
                      แชทที่ติดกฎ Meta 24 ชม. ({failedRows.length} ราย)
                    </h3>
                    <p className="text-[11px] font-normal text-stone-500 dark:text-stone-400">
                      ส่งอัตโนมัติแล้ว {sentRows.length} แชท · ที่เหลือแตะก๊อป+เปิดแชท แล้วระบบติ๊กแจ้งแล้วให้อัตโนมัติ
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBulkDispatchModalOpen(false)}
                  aria-label="ปิดหน้าต่าง"
                  className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-200/70"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
                {failedRows.length === 0 ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-center text-xs font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">
                    แจ้งแชทลูกค้าครบทุกรายการเรียบร้อยแล้ว
                  </div>
                ) : (
                  failedRows.map((r, idx) => (
                    <div
                      key={r.entryId}
                      className="rounded-2xl border border-[#EAE4D9] bg-[#FAF8F4] p-3 dark:border-[#2C2A26] dark:bg-[#22201D]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] text-stone-400">#{idx + 1}</span>
                          <span className="font-semibold text-[#181715] dark:text-white">
                            {formatHandleWithName(r.igHandle, r.igDisplayName, r.customerName)}
                          </span>
                          {r.itemCodes && r.itemCodes.length > 0 && (
                            <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] text-stone-600 ring-1 ring-[#EAE4D9] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#302D29]">
                              {r.itemCodes.join(", ")}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={markingManualDispatches}
                          onClick={() => void handleMarkDispatchesManualSent([r.entryId], true)}
                          className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10.5px] font-medium text-white"
                        >
                          ติ๊กแจ้งแล้ว
                        </button>
                      </div>

                      <div className="mt-2">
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
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#181715] px-3 py-2 text-xs font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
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
                  className="rounded-xl bg-[#181715] px-4 py-2 text-xs font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {manualPaidModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-[2px]"
          onClick={() => !manualPaidModal.submitting && setManualPaidModal(null)}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl border border-[#EAE4D9] bg-white shadow-xl dark:border-[#2C2A26] dark:bg-[#191816]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#F1ECE3] px-4 py-3 dark:border-[#262420]">
              <div>
                <h3 className="text-sm font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  ยืนยันโอนแล้ว → ย้ายเข้ารอจัดส่ง
                </h3>
                <p className="mt-0.5 text-[11px] font-normal text-stone-500 dark:text-stone-400">
                  {formatHandleWithName(
                    manualPaidModal.bundle.igHandle,
                    manualPaidModal.bundle.customerName,
                    manualPaidModal.bundle.igsid
                  )}{" "}
                  · {manualPaidModal.bundle.items.map((i) => i.productCode).join(", ")}
                </p>
              </div>
              <button
                type="button"
                disabled={manualPaidModal.submitting}
                onClick={() => setManualPaidModal(null)}
                className="rounded-lg p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-xs">
              {manualPaidModal.slipNote && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11.5px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                  {manualPaidModal.slipNote}
                </div>
              )}

              {manualPaidModal.loadingProfile ? (
                <div className="flex items-center gap-2 text-[11.5px] text-stone-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>กำลังค้นหาที่อยู่เดิมจากฐานข้อมูลลูกค้า...</span>
                </div>
              ) : manualPaidModal.hasSavedProfile ? (
                <p className="text-[11.5px] text-emerald-700 dark:text-emerald-400">
                  ✓ ดึงที่อยู่เดิมจากฐานข้อมูลลูกค้าให้อัตโนมัติแล้ว (แก้ไขได้ถ้าลูกค้าเปลี่ยนที่อยู่)
                </p>
              ) : (
                <p className="text-[11.5px] text-stone-500 dark:text-stone-400">
                  ยังไม่พบที่อยู่เดิมในระบบ — กรอกด้านล่างได้เลย หรือเว้นว่างไว้แล้วไปเติมในหน้ารอจัดส่งทีหลังได้ครับ
                </p>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={manualPaidModal.customerName}
                  onChange={(e) =>
                    setManualPaidModal((prev) =>
                      prev ? { ...prev, customerName: e.target.value } : prev
                    )
                  }
                  placeholder="ชื่อ-นามสกุล ผู้รับ"
                  className="rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:outline-none dark:border-[#2C2A26] dark:bg-[#22201D] dark:text-stone-100"
                />
                <input
                  type="text"
                  value={manualPaidModal.phone}
                  onChange={(e) =>
                    setManualPaidModal((prev) =>
                      prev ? { ...prev, phone: e.target.value } : prev
                    )
                  }
                  placeholder="เบอร์โทร (เช่น 0812345678)"
                  className="rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:outline-none dark:border-[#2C2A26] dark:bg-[#22201D] dark:text-stone-100"
                />
              </div>

              <textarea
                rows={2}
                value={manualPaidModal.address}
                onChange={(e) =>
                  setManualPaidModal((prev) =>
                    prev ? { ...prev, address: e.target.value } : prev
                  )
                }
                placeholder="ที่อยู่จัดส่ง (บ้านเลขที่ / ซอย / ตำบล / อำเภอ / จังหวัด)"
                className="w-full rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:outline-none dark:border-[#2C2A26] dark:bg-[#22201D] dark:text-stone-100"
              />

              <input
                type="text"
                value={manualPaidModal.postalCode}
                onChange={(e) =>
                  setManualPaidModal((prev) =>
                    prev ? { ...prev, postalCode: e.target.value } : prev
                  )
                }
                placeholder="รหัสไปรษณีย์ (5 หลัก)"
                className="w-full rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:outline-none dark:border-[#2C2A26] dark:bg-[#22201D] dark:text-stone-100"
              />

              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#EFEAE1] bg-[#FAF8F4] px-3 py-2 text-xs text-stone-700 dark:border-[#2A2824] dark:bg-[#22201D] dark:text-stone-200">
                <input
                  type="checkbox"
                  checked={manualPaidModal.sendThankYouDm}
                  onChange={(e) =>
                    setManualPaidModal((prev) =>
                      prev ? { ...prev, sendThankYouDm: e.target.checked } : prev
                    )
                  }
                  className="h-3.5 w-3.5 rounded accent-emerald-600"
                />
                <span>ส่งข้อความขอบคุณ + สรุปออเดอร์เข้าแชท IG ลูกค้าด้วย</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#F1ECE3] bg-[#FAF8F4] px-4 py-3 dark:border-[#262420] dark:bg-[#161513]">
              <button
                type="button"
                disabled={manualPaidModal.submitting}
                onClick={() => setManualPaidModal(null)}
                className="rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-1.5 text-xs font-medium text-stone-600 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-300"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={manualPaidModal.submitting}
                onClick={() => void handleSubmitManualPaid()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {manualPaidModal.submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                <span>ยืนยันโอนแล้ว</span>
              </button>
            </div>
          </div>
        </div>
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
