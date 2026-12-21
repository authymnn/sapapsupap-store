"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Layers,
  Loader2,
  MessageSquare,
  QrCode,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";

interface IgBotSettings {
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

interface IgCommentQueueRecord {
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
  reminderSentAt?: string | null;
  createdAt: string;
}

interface ManualFallbackPayload {
  customerKey: string;
  igHandle: string;
  customerName?: string;
  summaryText: string;
  qrImageUrl: string;
  itemCodes: string[];
  grandTotal: number | null;
  reason: string;
}

function formatIgHandleWithName(handle?: string, name?: string, fallbackId?: string): string {
  const cleanHandle = (handle || "").trim().replace(/^@/, "");
  const cleanName = (name || "").trim();
  if (cleanHandle && cleanName && cleanName.toLowerCase() !== cleanHandle.toLowerCase()) {
    return `@${cleanHandle} (${cleanName})`;
  }
  if (cleanHandle) return `@${cleanHandle}`;
  if (cleanName) return cleanName;
  return fallbackId || "ลูกค้า IG";
}

const QUEUE_STATUS_META: Record<
  IgCommentQueueRecord["status"],
  { label: string; cls: string }
> = {
  queued: {
    label: "รอยืนยันรวมยอด",
    cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300",
  },
  confirmed: {
    label: "ส่งยอด + QR แล้ว (รอโอน)",
    cls: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300",
  },
  paid: {
    label: "โอนส่งสลิปแล้ว",
    cls: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300",
  },
  cancelled: {
    label: "ยกเลิกคิว",
    cls: "border-stone-200 bg-stone-100 text-stone-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-400",
  },
};

function formatShortTime(iso: string): string {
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

export default function AdminIgBotPanel({
  onToast,
}: {
  onToast?: (msg: string) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const [runningReminders, setRunningReminders] = useState(false);
  const [busyQueueId, setBusyQueueId] = useState<number | null>(null);
  const [busyBundleKey, setBusyBundleKey] = useState<string | null>(null);
  const [settings, setSettings] = useState<IgBotSettings | null>(null);
  const [queues, setQueues] = useState<IgCommentQueueRecord[]>([]);
  const [qrPreviewUrl, setQrPreviewUrl] = useState<string | null>(null);
  const [hasTungNgernQr, setHasTungNgernQr] = useState(true);
  const [shippingFeeDraft, setShippingFeeDraft] = useState("40");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [manualFallback, setManualFallback] = useState<ManualFallbackPayload | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/ig-bot", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        settings?: IgBotSettings;
        queues?: IgCommentQueueRecord[];
        qrPreviewUrl?: string;
        hasTungNgernQr?: boolean;
      };
      if (data.settings) {
        setSettings(data.settings);
        setShippingFeeDraft(String(data.settings.shippingFee ?? 40));
      }
      if (Array.isArray(data.queues)) {
        setQueues(data.queues);
      }
      if (data.qrPreviewUrl) {
        setQrPreviewUrl(data.qrPreviewUrl);
      }
      if (typeof data.hasTungNgernQr === "boolean") {
        setHasTungNgernQr(data.hasTungNgernQr);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Group all pending Queue 1 items by customer so Admin can confirm & send ALL items in 1 tap!
  const pendingCustomerBundles = useMemo(() => {
    const groups = new Map<
      string,
      {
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
    >();

    for (const q of queues) {
      if (q.status !== "queued") continue;
      if (q.queueNumber !== 1 && !q.privateDmSent) continue;
      const handle = q.commenterUsername.replace(/^@/, "");
      const key = q.commenterIgsid || handle.toLowerCase() || `q_${q.id}`;
      const existing = groups.get(key);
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
          latestAt: q.createdAt,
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
        if (new Date(q.createdAt).getTime() > new Date(existing.latestAt).getTime()) {
          existing.latestAt = q.createdAt;
        }
      }
    }

    return Array.from(groups.values()).sort(
      (a, b) => new Date(b.latestAt).getTime() - new Date(a.latestAt).getTime()
    );
  }, [queues]);

  const handleToggle = async (
    field:
      | "enableCommentFBot"
      | "enablePublicCommentReply"
      | "enableDmAutoSummary"
      | "enable1hReminder"
      | "enableAdminEchoConfirm",
    nextVal: boolean
  ) => {
    if (!settings) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: nextVal }),
      });
      const data = (await res.json()) as { settings?: IgBotSettings; error?: string };
      if (!res.ok || !data.settings) {
        setFeedback({ type: "error", text: data.error || "บันทึกไม่สำเร็จ" });
        return;
      }
      setSettings(data.settings);
      const labelMap: Record<typeof field, string> = {
        enableCommentFBot: "บอทรับคิว F + ทักแชท DM + แจ้ง Telegram",
        enablePublicCommentReply: "ตอบคอมเมนต์สาธารณะใต้โพสต์ IG",
        enableDmAutoSummary: "บอทสรุปออเดอร์แชท IG อัตโนมัติ",
        enableAdminEchoConfirm: "จับคำสั่งแอดมินพิมพ์ยืนยันในแชท IG",
        enable1hReminder: "จี้ถามลูกค้าอัตโนมัติหลังเกิน 1 ชม.",
      };
      const msg = `${nextVal ? "เปิดใช้งาน" : "ปิดไว้"} ${labelMap[field]} แล้ว`;
      setFeedback({ type: "success", text: msg });
      onToast?.(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveShippingFee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const feeNum = Math.max(0, Math.min(500, Math.round(Number(shippingFeeDraft) || 40)));
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shippingFee: feeNum }),
      });
      const data = (await res.json()) as { settings?: IgBotSettings; error?: string };
      if (!res.ok || !data.settings) {
        setFeedback({ type: "error", text: data.error || "บันทึกค่าส่งไม่สำเร็จ" });
        return;
      }
      setSettings(data.settings);
      setShippingFeeDraft(String(data.settings.shippingFee));
      const msg = `บันทึกค่าส่งเหมา ${data.settings.shippingFee} บาท สำหรับรูป QR รวมยอดแล้ว!`;
      setFeedback({ type: "success", text: msg });
      onToast?.(msg);
      void loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCustomerBundle = async (
    customerKey: string,
    igHandle: string,
    customerName: string | undefined,
    items: IgCommentQueueRecord[]
  ) => {
    setBusyBundleKey(customerKey);
    setFeedback(null);
    setManualFallback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "confirm_and_send_bundle",
          queueIds: items.map((it) => it.id),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        allDeleted?: boolean;
        deletedCodes?: string[];
        dmSent?: boolean;
        qrSent?: boolean;
        needsManualCopy?: boolean;
        summaryText?: string;
        qrImageUrl?: string;
        igHandle?: string;
        customerName?: string;
        itemCodes?: string[];
        grandTotal?: number | null;
        queues?: IgCommentQueueRecord[];
        error?: string;
      };
      if (Array.isArray(data.queues)) setQueues(data.queues);

      if (!res.ok || !data.ok) {
        setFeedback({ type: "error", text: data.error || "ยืนยันรวมยอดไม่สำเร็จ" });
        return;
      }

      const deletedSuffix =
        data.deletedCodes && data.deletedCodes.length > 0
          ? ` (ตัดตัวที่ลูกค้าลบเม้นต์ออกอัตโนมัติ: ${data.deletedCodes.join(", ")})`
          : "";
      const activeCount = data.itemCodes?.length ?? items.length;
      const label = formatIgHandleWithName(data.igHandle || igHandle, data.customerName || customerName);

      if (data.dmSent) {
        const msg = `ยืนยันรวม ${activeCount} ชิ้น + ส่งยอดและรูป QR ให้ ${label} ในแชท IG เรียบร้อยแล้ว!${deletedSuffix}`;
        setFeedback({ type: "success", text: msg });
        onToast?.(msg);
      } else if (data.needsManualCopy && data.summaryText && data.qrImageUrl) {
        setManualFallback({
          customerKey,
          igHandle: data.igHandle || igHandle,
          customerName: data.customerName || customerName,
          summaryText: data.summaryText,
          qrImageUrl: data.qrImageUrl,
          itemCodes: data.itemCodes ?? items.map((i) => i.productCode),
          grandTotal: data.grandTotal ?? null,
          reason:
            data.error ||
            "ลูกค้ายังไม่เคยพิมพ์ตอบกลับในแชท (ติดกรอบ 24 ชม. ของ Meta) — แอดมินกดก๊อปข้อความ & เปิดรูป QR ด้านล่างส่งได้ทันทีครับ",
        });
        const msg = `บันทึกยืนยันรวม ${activeCount} ชิ้นแล้ว (กดก๊อปส่งในแชท ${label} ด้านล่างได้เลย)${deletedSuffix}`;
        setFeedback({ type: "success", text: msg });
      }
    } finally {
      setBusyBundleKey(null);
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
      const data = (await res.json()) as {
        ok?: boolean;
        customersChecked?: number;
        dmRemindedCount?: number;
        telegramNotifiedCount?: number;
        deletedCount?: number;
        queues?: IgCommentQueueRecord[];
        error?: string;
      };
      if (Array.isArray(data.queues)) setQueues(data.queues);
      if (!res.ok || !data.ok) {
        setFeedback({ type: "error", text: data.error || "ตรวจคิวค้างเกิน 1 ชม. ไม่สำเร็จ" });
        return;
      }
      const msg =
        (data.telegramNotifiedCount ?? 0) > 0 || (data.dmRemindedCount ?? 0) > 0
          ? `ตรวจคิวค้างเกิน 1 ชม. (${data.customersChecked ?? 0} คน) · ทักถามในแชท IG แล้ว ${
              data.dmRemindedCount ?? 0
            } คน + ส่งแจ้งเตือนใน Telegram แล้ว ${data.telegramNotifiedCount ?? 0} รายการ!`
          : (data.deletedCount ?? 0) > 0
          ? `ตรวจพบลูกค้าลบเม้นต์ ${data.deletedCount} รายการ (ตัดคิว/เลื่อนคิว 2 อัตโนมัติแล้ว) · ไม่มีคิวค้างเกิน 1 ชม. ที่ต้องจี้ถามเพิ่มครับ`
          : "ยังไม่มีลูกค้าที่ F เกิน 1 ชม. แล้วค้างรอยืนยันครับ ✅";
      setFeedback({ type: "success", text: msg });
      onToast?.(msg);
    } finally {
      setRunningReminders(false);
    }
  };

  const handleRevalidateComments = async () => {
    setRevalidating(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revalidate_queues" }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        checkedCount?: number;
        deletedCount?: number;
        deletedCodes?: string[];
        promotedCount?: number;
        promotedHandles?: string[];
        queues?: IgCommentQueueRecord[];
        error?: string;
      };
      if (Array.isArray(data.queues)) setQueues(data.queues);
      if (!res.ok || !data.ok) {
        setFeedback({ type: "error", text: data.error || "ตรวจเช็กเม้นต์จริงไม่สำเร็จ" });
        return;
      }
      const msg =
        (data.deletedCount ?? 0) > 0
          ? `ตรวจเม้นต์จริง ${data.checkedCount ?? 0} คิว · พบคนลบเม้นต์ ${
              data.deletedCount
            } รายการ (${(data.deletedCodes ?? []).join(", ")})${
              (data.promotedCount ?? 0) > 0
                ? ` → เลื่อนคิว 2 อัตโนมัติ ${data.promotedCount} คน (@${(
                    data.promotedHandles ?? []
                  ).join(", @")}) แล้ว!`
                : " → ตัดคิวออกแล้ว"
            }`
          : `ตรวจเม้นต์จริงบน IG ครบ ${data.checkedCount ?? 0} คิวแล้ว — ทุกคอมเมนต์ยังอยู่ครบ ไม่มีใครลบเม้นต์ครับ ✅`;
      setFeedback({ type: "success", text: msg });
      onToast?.(msg);
    } finally {
      setRevalidating(false);
    }
  };

  const handleQueueAction = async (
    queueId: number,
    payload: Record<string, unknown>,
    successMsg: string
  ) => {
    setBusyQueueId(queueId);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/ig-bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ queueId, ...payload }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        promotedHandle?: string | null;
        promotedDmSent?: boolean;
        queues?: IgCommentQueueRecord[];
        error?: string;
      };
      if (Array.isArray(data.queues)) setQueues(data.queues);
      if (!res.ok || !data.ok) {
        setFeedback({ type: "error", text: data.error || "ดำเนินการไม่สำเร็จ" });
      } else {
        const finalMsg = data.promotedHandle
          ? `${successMsg} → เลื่อน @${data.promotedHandle} ขึ้นเป็นคิว 1${
              data.promotedDmSent ? " + ทักแชทให้แล้ว!" : " แล้ว!"
            }`
          : successMsg;
        setFeedback({ type: "success", text: finalMsg });
        onToast?.(finalMsg);
      }
    } finally {
      setBusyQueueId(null);
    }
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  };

  const shipFee = settings?.shippingFee ?? 40;

  return (
    <div className="space-y-4 lg:col-span-12">
      {/* Main IG Auto-Bot Controls Card */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                บอทอัตโนมัติ IG (คิว F หลายตัวรวมยอด + ส่งรูป QR ถุงเงิน + สรุปออเดอร์อัตโนมัติ)
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              ทำงานแบบเรียลไทม์ผ่าน IG Webhook และแจ้งเตือนเข้ากลุ่ม Telegram ทันที
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleRun1HourReminders()}
              disabled={runningReminders || loading}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-900 transition hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-indigo-200"
            >
              {runningReminders ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BellRing className="h-3.5 w-3.5" />
              )}
              <span>{runningReminders ? "กำลังจี้คิว..." : "เช็ก & จี้คิวเกิน 1 ชม."}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRevalidateComments()}
              disabled={revalidating || loading}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {revalidating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" />
              )}
              <span>{revalidating ? "กำลังเช็กเม้นต์..." : "เช็กเม้นต์ลบ + เลื่อนคิว"}</span>
            </button>

            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#181715] transition hover:border-[#181715] disabled:opacity-50 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>รีเฟรชคิว</span>
            </button>
          </div>
        </div>

        {/* Toggle Cards */}
        <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="text-xs font-semibold text-[#181715] dark:text-stone-100">
                  1. บอทรับคิว F → ทักแชท DM คิว 1 + แจ้ง Telegram
                </p>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-400">
                ลูกค้าเม้นต์ F → จดคิว + ทักแชท DM แจ้งคิว 1 โดยตรง (ไม่ยิงเม้นต์ใต้โพสต์) + แจ้ง Telegram ให้แอดมินกดยืนยันรวมยอดส่ง QR
              </p>
            </div>
            <button
              type="button"
              disabled={saving || !settings}
              onClick={() =>
                settings && void handleToggle("enableCommentFBot", !settings.enableCommentFBot)
              }
              aria-label="เปิดปิดบอทรับคิว F"
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                settings?.enableCommentFBot
                  ? "bg-emerald-600"
                  : "bg-stone-300 dark:bg-stone-700"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                  settings?.enableCommentFBot ? "translate-x-5.5" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                <p className="text-xs font-semibold text-[#181715] dark:text-stone-100">
                  2. สรุปออเดอร์อัตโนมัติ (สลิป + ที่อยู่ / ดึงที่อยู่เดิม)
                </p>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-400">
                ตรวจสลิปธนาคารจริง + ที่อยู่ (ลูกค้าเก่าส่งแค่สลิปหรือพิมพ์ &ldquo;ที่อยู่เดิม&rdquo; ระบบดึงที่อยู่จากประวัติให้ทันที) → สรุปลงแชท + Telegram + หน้ารอจัดส่ง
              </p>
            </div>
            <button
              type="button"
              disabled={saving || !settings}
              onClick={() =>
                settings &&
                void handleToggle("enableDmAutoSummary", !settings.enableDmAutoSummary)
              }
              aria-label="เปิดปิดบอทสรุปออเดอร์อัตโนมัติ"
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                settings?.enableDmAutoSummary
                  ? "bg-emerald-600"
                  : "bg-stone-300 dark:bg-stone-700"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                  settings?.enableDmAutoSummary ? "translate-x-5.5" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <p className="text-xs font-semibold text-[#181715] dark:text-stone-100">
                  3. จับคำสั่งแอดมินพิมพ์ยืนยันในแชท IG
                </p>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-400">
                เมื่อแอดมินพิมพ์ &ldquo;ยืนยัน&rdquo;, &ldquo;ยืนยันครับ&rdquo;, &ldquo;สรุปยอด&rdquo; หรือ &ldquo;/cf&rdquo; ในแชทลูกค้า → บอทรวมคิว 1 ทุกตัวส่งสรุป + รูป QR ทันที
              </p>
            </div>
            <button
              type="button"
              disabled={saving || !settings}
              onClick={() =>
                settings &&
                void handleToggle("enableAdminEchoConfirm", !settings.enableAdminEchoConfirm)
              }
              aria-label="เปิดปิดจับคำสั่งแอดมินยืนยันในแชท IG"
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                settings?.enableAdminEchoConfirm
                  ? "bg-emerald-600"
                  : "bg-stone-300 dark:bg-stone-700"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                  settings?.enableAdminEchoConfirm ? "translate-x-5.5" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <BellRing className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                <p className="text-xs font-semibold text-[#181715] dark:text-stone-100">
                  4. จี้ถามอัตโนมัติเมื่อลูกค้า F เกิน 1 ชม.
                </p>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-400">
                ถ้าลูกค้าเม้นต์ F คิว 1 เกิน 1 ชม. ยังไม่ยืนยัน → บอทเช็กเม้นต์จริงแล้วทักถามในแชท 1 ครั้ง + แจ้ง Telegram
              </p>
            </div>
            <button
              type="button"
              disabled={saving || !settings}
              onClick={() =>
                settings && void handleToggle("enable1hReminder", !settings.enable1hReminder)
              }
              aria-label="เปิดปิดระบบจี้ถามอัตโนมัติเกิน 1 ชม."
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                settings?.enable1hReminder
                  ? "bg-emerald-600"
                  : "bg-stone-300 dark:bg-stone-700"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                  settings?.enable1hReminder ? "translate-x-5.5" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          <div className="flex items-start justify-between gap-3 rounded-2xl border border-amber-200/80 bg-amber-50/40 p-3.5 sm:col-span-2 dark:border-amber-900/50 dark:bg-amber-950/20">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="text-xs font-semibold text-[#181715] dark:text-stone-100">
                  ตอบคอมเมนต์สาธารณะใต้โพสต์ IG (แนะนำให้ปิดไว้เพื่อความปลอดภัยบัญชี)
                </p>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-400">
                ปิดอยู่ = บอทไม่ไปเม้นต์ใต้โพสต์สาธารณะเลย ทักแชท DM คิว 1 และแจ้ง Telegram อย่างเดียว ป้องกัน IG ล็อกบัญชีชั่วคราวช่วงลงล็อตใหญ่
              </p>
            </div>
            <button
              type="button"
              disabled={saving || !settings}
              onClick={() =>
                settings &&
                void handleToggle(
                  "enablePublicCommentReply",
                  !settings.enablePublicCommentReply
                )
              }
              aria-label="เปิดปิดการตอบคอมเมนต์ใต้โพสต์ IG"
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                settings?.enablePublicCommentReply
                  ? "bg-amber-600"
                  : "bg-stone-300 dark:bg-stone-700"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                  settings?.enablePublicCommentReply ? "translate-x-5.5" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        </div>

        {/* Live Multi-Item QR Card Preview + Shipping Fee Config */}
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#EEE8DD] pt-4 sm:grid-cols-12 dark:border-[#2B2824]">
          <div className="space-y-3 sm:col-span-7">
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <p className="text-xs font-semibold text-[#181715] dark:text-stone-100">
                รูป QR ถุงเงินรวมยอด (ส่งให้เมื่อลูกค้าพิมพ์ &ldquo;ยืนยัน&rdquo; หรือแอดมินกดยืนยันรวมยอด)
              </p>
            </div>

            <div
              className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed font-semibold ${
                hasTungNgernQr
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200"
                  : "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
              }`}
            >
              {hasTungNgernQr
                ? "✅ เชื่อมต่อ QR ถุงเงิน (กรุงไทย · น.ส. ญาณิศา เนื่องโนราช) พร้อมใช้งานแล้ว — เมื่อรวมยอดหลายตัว ระบบคิดค่าส่งเหมาครั้งเดียว (+฿" +
                  shipFee +
                  ") และล็อกยอดสุทธิบน QR ให้อัตโนมัติ"
                : "⚠️ ยังไม่ได้ตั้งค่า TUNGNGERN_QR_PAYLOAD บนเซิร์ฟเวอร์"}
            </div>

            <form onSubmit={handleSaveShippingFee} className="flex flex-wrap items-center gap-2.5">
              <label className="text-xs font-medium text-stone-600 dark:text-stone-400">
                ค่าส่งเหมาต่อออเดอร์ (บาท):
              </label>
              <input
                type="number"
                min={0}
                max={500}
                value={shippingFeeDraft}
                onChange={(e) => setShippingFeeDraft(e.target.value)}
                className="w-20 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
              />
              <button
                type="submit"
                disabled={saving || loading}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-3.5 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110]"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>บันทึกค่าส่ง</span>
              </button>
            </form>

            {qrPreviewUrl && (
              <div className="pt-1">
                <a
                  href={qrPreviewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#181715] hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>เปิดดูตัวอย่างรูป QR รวมหลายตัวเต็มจอ</span>
                </a>
              </div>
            )}
          </div>

          {/* Live Thumbnail Preview of Multi-Item QR Card */}
          {qrPreviewUrl && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 sm:col-span-5 dark:border-[#2E2B27] dark:bg-[#22201D]">
              <p className="mb-2 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                ตัวอย่างรูป QR รวมยอดหลายตัว
              </p>
              <a
                href={qrPreviewUrl}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-xl border border-[#DFD8CC] shadow-sm transition hover:scale-[1.01] dark:border-[#34312D]"
              >
                <img
                  src={qrPreviewUrl}
                  alt="ตัวอย่างรูป QR ถุงเงินรวมหลายตัว"
                  className="h-auto w-52 sm:w-56"
                />
              </a>
            </div>
          )}
        </div>

        {feedback && (
          <div
            className={`mt-3 rounded-xl border px-3 py-2 text-xs font-semibold ${
              feedback.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300"
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* GROUPED CUSTOMER BUNDLES: Ready for 1-Tap Admin Confirm + Combined QR Send! */}
      <div className="rounded-2xl border-2 border-emerald-200/90 bg-white p-4 shadow-2xs sm:p-5 dark:border-emerald-900/60 dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                รอยืนยันรวมยอดส่งให้ลูกค้า ({pendingCustomerBundles.length} คน)
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              รวมสินค้าคิว 1 ทุกตัวของลูกค้าแต่ละคนไว้ด้วยกัน — กดปุ่มเดียวเพื่อส่งสรุปยอดรวม + รูป QR ถุงเงินเข้าแชท IG ของลูกค้าทีเดียวทั้งหมด
            </p>
          </div>
        </div>

        {manualFallback && (
          <div className="mt-3 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs dark:border-amber-800 dark:bg-amber-950/40">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-amber-950 dark:text-amber-200">
                ส่งข้อความให้{" "}
                {formatIgHandleWithName(manualFallback.igHandle, manualFallback.customerName)} แบบกดก๊อป (เนื่องจากติดกรอบ 24 ชม. ของ Meta)
              </p>
              <button
                type="button"
                onClick={() => setManualFallback(null)}
                className="text-amber-700 hover:text-amber-950 dark:text-amber-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-[11px] text-amber-900/85 dark:text-amber-200/80">
              {manualFallback.reason}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyText("manual_bundle", manualFallback.summaryText)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-3 py-1.5 text-[11.5px] font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
              >
                {copiedKey === "manual_bundle" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>
                  {copiedKey === "manual_bundle" ? "ก๊อปข้อความแล้ว!" : "1. ก๊อปข้อความสรุปยอดรวม"}
                </span>
              </button>
              <a
                href={manualFallback.qrImageUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400 bg-white px-3 py-1.5 text-[11.5px] font-medium text-amber-950 dark:border-amber-700 dark:bg-[#22201D] dark:text-amber-100"
              >
                <QrCode className="h-3.5 w-3.5" />
                <span>2. เปิดรูป QR รวมยอด</span>
              </a>
              {manualFallback.igHandle && (
                <a
                  href={`https://ig.me/m/${encodeURIComponent(manualFallback.igHandle)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3 py-1.5 text-[11.5px] font-medium text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>3. เปิดแชท @{manualFallback.igHandle}</span>
                </a>
              )}
            </div>
          </div>
        )}

        {pendingCustomerBundles.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-[#DFD8CC] bg-[#FAF8F4] px-4 py-5 text-center text-xs text-stone-500 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-400">
            ยังไม่มีลูกค้าคิว 1 ที่รอแอดมินยืนยันรวมยอดในขณะนี้ (หากลูกค้าพิมพ์ &ldquo;ยืนยัน&rdquo; ในแชทเอง บอทจะรวมยอดส่งรูป QR ให้ทันทีครับ)
          </div>
        ) : (
          <div className="mt-3 space-y-2.5">
            {pendingCustomerBundles.map((bundle) => {
              const isBusy = busyBundleKey === bundle.key;
              const grandTotal = bundle.allPriced ? bundle.subtotal + shipFee : null;
              return (
                <div
                  key={bundle.key}
                  className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#181715] dark:text-stone-100">
                        {formatIgHandleWithName(bundle.igHandle, bundle.customerName, bundle.igsid)}
                      </span>
                      <span className="rounded-full bg-[#181715] px-2.5 py-0.5 text-[11px] font-semibold text-white dark:bg-[#F3EFE8] dark:text-[#111110]">
                        {bundle.items.length} ชิ้น
                      </span>
                      {bundle.reminded && (
                        <span className="rounded-full border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">
                          ⏰ จี้ถามแล้ว
                        </span>
                      )}
                      {bundle.ccStrikes > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                          <AlertTriangle className="h-3 w-3" />
                          <span>เคยลบเม้นต์ {bundle.ccStrikes} ครั้ง</span>
                        </span>
                      )}
                      <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                        {grandTotal !== null
                          ? `รวมส่ง ฿${grandTotal.toLocaleString()} (สินค้า ฿${bundle.subtotal.toLocaleString()} + ส่ง ฿${shipFee})`
                          : `ค่าส่งเหมา ฿${shipFee}`}
                      </span>
                    </div>
                    <span className="text-[11px] text-stone-400">
                      ล่าสุด {formatShortTime(bundle.latestAt)}
                    </span>
                  </div>

                  {/* Individual items chips with quick remove */}
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {bundle.items.map((it) => (
                      <div
                        key={it.id}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-white px-2.5 py-1 text-xs dark:border-[#34312D] dark:bg-[#191816]"
                      >
                        <span className="font-mono font-semibold text-[#181715] dark:text-stone-100">
                          {it.productCode || "IG"}
                        </span>
                        {it.productPrice ? (
                          <span className="font-medium text-stone-600 dark:text-stone-300">
                            ฿{it.productPrice.toLocaleString()}
                          </span>
                        ) : null}
                        <button
                          type="button"
                          title="ตัดตัวนี้ออก (ยกเลิกคิว)"
                          disabled={busyQueueId === it.id}
                          onClick={() =>
                            void handleQueueAction(
                              it.id,
                              { action: "update_queue_status", status: "cancelled" },
                              `ตัดรายการ [${it.productCode}] ออกจากคิวแล้ว`
                            )
                          }
                          className="rounded-full p-0.5 text-stone-400 hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-950"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleConfirmCustomerBundle(
                          bundle.key,
                          bundle.igHandle,
                          bundle.customerName,
                          bundle.items
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      <span>
                        ยืนยันรวม {bundle.items.length} ชิ้น + ส่งยอด & รูป QR เข้าแชท IG
                      </span>
                    </button>

                    {bundle.igHandle && (
                      <a
                        href={`https://ig.me/m/${encodeURIComponent(bundle.igHandle)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-white px-3 py-2 text-xs font-medium text-[#181715] hover:border-[#181715] dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>เปิดแชท IG</span>
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Full Chronological Comment F Queue Log (Includes Queue 2 / Queue 3 + Promotion Button) */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
              ประวัติคิวเม้นต์ F ทั้งหมด ({queues.length})
            </h3>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              แสดงทั้ง คิว 1, คิว 2, คิว 3 — ถ้าคิว 1 หลุด กดปุ่ม <strong>ทักส่งรูป QR</strong> ให้คิว 2 ต่อได้ทันที
            </p>
          </div>
        </div>

        {loading && queues.length === 0 ? (
          <div className="mt-3 flex items-center justify-center py-6 text-xs text-stone-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            กำลังโหลดรายการคิว...
          </div>
        ) : queues.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-[#DFD8CC] bg-[#FAF8F4] px-4 py-5 text-center text-xs text-stone-500 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-400">
            ยังไม่มีคิวลูกค้าเม้นต์ F เข้ามา — เมื่อลูกค้าเม้นต์ F / CF / เอฟ ใต้โพสต์ IG ระบบจะแสดงคิว 1, คิว 2 ที่นี่ทันที
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {queues.map((q) => {
              const statusMeta = QUEUE_STATUS_META[q.status];
              const isBusy = busyQueueId === q.id;
              const handle = q.commenterUsername.replace(/^@/, "");
              return (
                <div
                  key={q.id}
                  className="flex flex-col gap-2 rounded-xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 sm:flex-row sm:items-center sm:justify-between dark:border-[#2E2B27] dark:bg-[#22201D]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          q.queueNumber === 1
                            ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                            : "bg-stone-200 text-stone-800 dark:bg-stone-700 dark:text-stone-100"
                        }`}
                      >
                        คิว {q.queueNumber}
                      </span>
                      <span className="rounded-md bg-white px-2 py-0.5 font-mono text-xs font-semibold text-[#181715] dark:bg-[#191816] dark:text-stone-100">
                        {q.productCode || "IG"}
                      </span>
                      {q.productPrice ? (
                        <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                          ฿{q.productPrice.toLocaleString()}
                        </span>
                      ) : null}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                          q.status === "cancelled" && q.cancelReason === "deleted_comment"
                            ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                            : statusMeta.cls
                        }`}
                      >
                        {q.status === "cancelled" && q.cancelReason === "deleted_comment"
                          ? "ลบเม้นต์หนี (ตัดคิวแล้ว)"
                          : statusMeta.label}
                      </span>
                      {q.promotedFromQueue && q.promotedFromQueue > 1 && (
                        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-medium text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">
                          เลื่อนจากคิว {q.promotedFromQueue} → คิว 1
                        </span>
                      )}
                      {q.reminderSentAt && q.status === "queued" && (
                        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-medium text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">
                          ⏰ จี้ถามแล้ว
                        </span>
                      )}
                      {(q.ccStrikes ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-medium text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          <span>ลบเม้นต์ {q.ccStrikes} ครั้ง</span>
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-stone-700 dark:text-stone-300">
                      <strong>
                        {formatIgHandleWithName(handle, q.commenterName, q.commenterIgsid)}
                      </strong>{" "}
                      · เม้นต์ &ldquo;{q.commentText}&rdquo;{" "}
                      <span className="text-[11px] text-stone-400">
                        ({formatShortTime(q.createdAt)})
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {q.status === "queued" && q.queueNumber > 1 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleQueueAction(
                            q.id,
                            { action: "send_payment_dm" },
                            `ส่งรูป QR โอนเงินให้ @${handle || "ลูกค้า"} (คิว ${q.queueNumber}) แล้ว!`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        <span>ทักส่งรูป QR</span>
                      </button>
                    )}

                    {handle && (
                      <a
                        href={`https://ig.me/m/${encodeURIComponent(handle)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#DFD8CC] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#181715] hover:border-[#181715] dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>แชท IG</span>
                      </a>
                    )}

                    {(q.status === "queued" || q.status === "confirmed") && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleQueueAction(
                            q.id,
                            { action: "update_queue_status", status: "cancelled" },
                            `ยกเลิกคิว ${q.queueNumber} ของ [${q.productCode}] แล้ว`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                      >
                        <XCircle className="h-3 w-3" />
                        <span>ยกเลิกคิว</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Meta Webhook Verification Reminder with Direct App Link */}
      <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/70 p-3.5 text-[11.5px] leading-relaxed text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">
            ลิงก์ตรวจตั้งค่า Webhook บน Meta Developers (แอป sapapsupap.store):
          </p>
          <a
            href="https://developers.facebook.com/apps/1116941697841564/webhooks/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700"
          >
            <span>เปิดหน้า Webhooks</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <ol className="mt-1.5 list-decimal space-y-1 pl-4">
          <li>
            ตรวจ Callback URL:{" "}
            <button
              type="button"
              onClick={() =>
                void copyText("url", "https://sapapsupap-store.vercel.app/api/ig-webhook")
              }
              className="inline-flex items-center gap-1 rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-indigo-900 hover:bg-white dark:bg-indigo-900/50 dark:text-indigo-100"
            >
              <span>https://sapapsupap-store.vercel.app/api/ig-webhook</span>
              {copiedKey === "url" ? (
                <Check className="h-3 w-3 text-emerald-600" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>{" "}
            · Verify Token:{" "}
            <button
              type="button"
              onClick={() => void copyText("token", "sapapsupap_ig_verify_2026")}
              className="inline-flex items-center gap-1 rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-indigo-900 hover:bg-white dark:bg-indigo-900/50 dark:text-indigo-100"
            >
              <span>sapapsupap_ig_verify_2026</span>
              {copiedKey === "token" ? (
                <Check className="h-3 w-3 text-emerald-600" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          </li>
          <li>
            เลือก Object ด้านบนเป็น <strong>Instagram</strong> → ตรวจว่าปุ่ม <strong>Subscribe</strong> ของ <strong>comments</strong> และ <strong>messages</strong> เปิดอยู่ทั้งคู่
          </li>
          <li>
            ตรวจสวิตช์ด้านบนสุดของหน้า Meta Developers ให้เป็นโหมด <strong>ใช้งานจริง (Live)</strong>
          </li>
        </ol>
      </div>
    </div>
  );
}
