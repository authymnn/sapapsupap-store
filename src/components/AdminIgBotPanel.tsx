"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bot,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquare,
  QrCode,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  XCircle,
} from "lucide-react";

interface IgBotSettings {
  id: string;
  enableCommentFBot: boolean;
  enableDmAutoSummary: boolean;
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
  commentText: string;
  queueNumber: number;
  status: "queued" | "paid" | "confirmed" | "cancelled";
  publicReplyId?: string;
  privateDmSent: boolean;
  privateDmError?: string;
  createdAt: string;
}

const QUEUE_STATUS_META: Record<
  IgCommentQueueRecord["status"],
  { label: string; cls: string }
> = {
  queued: {
    label: "รอโอน",
    cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300",
  },
  paid: {
    label: "ส่งสลิปแล้ว",
    cls: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300",
  },
  confirmed: {
    label: "ยืนยันแล้ว",
    cls: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300",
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
  const [busyQueueId, setBusyQueueId] = useState<number | null>(null);
  const [settings, setSettings] = useState<IgBotSettings | null>(null);
  const [queues, setQueues] = useState<IgCommentQueueRecord[]>([]);
  const [qrPreviewUrl, setQrPreviewUrl] = useState<string | null>(null);
  const [hasTungNgernQr, setHasTungNgernQr] = useState(true);
  const [shippingFeeDraft, setShippingFeeDraft] = useState("40");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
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

  const handleToggle = async (
    field: "enableCommentFBot" | "enableDmAutoSummary",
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
      const label =
        field === "enableCommentFBot"
          ? "บอทตอบเม้นต์ F + ส่งรูป QR คิว 1"
          : "บอทสรุปออเดอร์แชท IG อัตโนมัติ";
      const msg = `${nextVal ? "เปิดใช้งาน" : "ปิดชั่วคราว"} ${label} แล้ว`;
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
      const msg = `บันทึกค่าส่งเหมา ${data.settings.shippingFee} บาท สำหรับรูป QR อัตโนมัติแล้ว!`;
      setFeedback({ type: "success", text: msg });
      onToast?.(msg);
      void loadData();
    } finally {
      setSaving(false);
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
        queues?: IgCommentQueueRecord[];
        error?: string;
      };
      if (Array.isArray(data.queues)) setQueues(data.queues);
      if (!res.ok || !data.ok) {
        setFeedback({ type: "error", text: data.error || "ดำเนินการไม่สำเร็จ" });
      } else {
        setFeedback({ type: "success", text: successMsg });
        onToast?.(successMsg);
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

  return (
    <div className="space-y-4 lg:col-span-12">
      {/* Main IG Auto-Bot Controls Card */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                บอทอัตโนมัติ IG (ตอบเม้นต์ F ส่งรูป QR ถุงเงิน + สรุปออเดอร์เมื่อส่งสลิปพร้อมที่อยู่)
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              ทำงานแบบเรียลไทม์ผ่าน IG Webhook และแจ้งเตือนเข้ากลุ่ม Telegram ทันที
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-1.5 text-xs font-bold text-[#181715] transition hover:border-[#181715] disabled:opacity-50 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>รีเฟรชคิว</span>
          </button>
        </div>

        {/* Two ON/OFF Toggle Cards */}
        <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="text-xs font-extrabold text-[#181715] dark:text-stone-100">
                  1. บอทตอบเม้นต์ F + ส่งรูป QR (คิว 1 / คิว 2)
                </p>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-400">
                ลูกค้าเม้นต์ F/CF/เอฟ/รับ → บอทตอบ <strong>🤖 คิว 1 รอแอดมินยืนยัน</strong> + ส่ง <strong>รูป QR ถุงเงินระบุยอดอัตโนมัติ</strong> เข้าแชท IG ทันที · คนถัดไปตอบ <strong>🤖 คิว 2</strong>
              </p>
            </div>
            <button
              type="button"
              disabled={saving || !settings}
              onClick={() =>
                settings && void handleToggle("enableCommentFBot", !settings.enableCommentFBot)
              }
              aria-label="เปิดปิดบอทตอบเม้นต์ F"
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
                <p className="text-xs font-extrabold text-[#181715] dark:text-stone-100">
                  2. สรุปออเดอร์อัตโนมัติ (สลิป + ที่อยู่ครบ)
                </p>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-400">
                เมื่อลูกค้าส่ง <strong>สลิปธนาคารจริง + ที่อยู่จัดส่งครบ</strong> ในแชท IG → บอทรันเลขออเดอร์ + สรุปส่งแชทลูกค้า + แจ้ง Telegram + ลงหน้ารอจัดส่งทันที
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
        </div>

        {/* Live QR Card Preview + Shipping Fee Config */}
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#EEE8DD] pt-4 sm:grid-cols-12 dark:border-[#2B2824]">
          <div className="space-y-3 sm:col-span-7">
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <p className="text-xs font-extrabold text-[#181715] dark:text-stone-100">
                รูป QR โอนเงินถุงเงิน (ส่งอัตโนมัติเข้าแชทลูกค้าคิว 1)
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
                ? "✅ เชื่อมต่อ QR ถุงเงิน (กรุงไทย · น.ส. ญาณิศา เนื่องโนราช) พร้อมใช้งานแล้ว — บอทจะสร้างรูป QR พร้อมล็อกยอดโอน (ราคาสินค้า + ค่าส่งเหมา) ส่งเข้าแชทคิว 1 ให้อัตโนมัติ ไม่ต้องกรอกเลขบัญชี"
                : "⚠️ ยังไม่ได้ตั้งค่า TUNGNGERN_QR_PAYLOAD บนเซิร์ฟเวอร์"}
            </div>

            <form onSubmit={handleSaveShippingFee} className="flex flex-wrap items-center gap-2.5">
              <label className="text-xs font-bold text-stone-600 dark:text-stone-400">
                ค่าส่งเหมาที่บวกใน QR (บาท):
              </label>
              <input
                type="number"
                min={0}
                max={500}
                value={shippingFeeDraft}
                onChange={(e) => setShippingFeeDraft(e.target.value)}
                className="w-20 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-bold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
              />
              <button
                type="submit"
                disabled={saving || loading}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-3.5 py-1.5 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110]"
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-1.5 text-xs font-bold text-[#181715] hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>เปิดดูรูป QR ตัวอย่างเต็มจอ</span>
                </a>
              </div>
            )}
          </div>

          {/* Live Thumbnail Preview of the Exact QR Card Sent to IG DM */}
          {qrPreviewUrl && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 sm:col-span-5 dark:border-[#2E2B27] dark:bg-[#22201D]">
              <p className="mb-2 text-[11px] font-bold text-stone-500 dark:text-stone-400">
                ตัวอย่างรูป QR ที่ส่งเข้าแชทลูกค้าคิว 1
              </p>
              <a
                href={qrPreviewUrl}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-xl border border-[#DFD8CC] shadow-sm transition hover:scale-[1.01] dark:border-[#34312D]"
              >
                <img
                  src={qrPreviewUrl}
                  alt="ตัวอย่างรูป QR ถุงเงินที่ส่งให้ลูกค้าคิว 1"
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

        {/* Meta Webhook Verification Reminder with Direct App Link */}
        <div className="mt-4 rounded-2xl border border-indigo-200/80 bg-indigo-50/70 p-3.5 text-[11.5px] leading-relaxed text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-extrabold">
              ลิงก์ตรวจตั้งค่า Webhook บน Meta Developers (แอป sapapsupap.store):
            </p>
            <a
              href="https://developers.facebook.com/apps/1116941697841564/webhooks/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700"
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
                className="inline-flex items-center gap-1 rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-indigo-900 hover:bg-white dark:bg-indigo-900/50 dark:text-indigo-100"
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
                className="inline-flex items-center gap-1 rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-indigo-900 hover:bg-white dark:bg-indigo-900/50 dark:text-indigo-100"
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
              ตรวจสวิตช์ด้านบนสุดของหน้า Meta Developers ให้เป็นโหมด <strong>ใช้งานจริง (Live)</strong> เพื่อให้ลูกค้าทุกคนใช้งานได้
            </li>
          </ol>
        </div>
      </div>

      {/* Live Comment F Queue List */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
              คิวลูกค้าเม้นต์ F ล่าสุด ({queues.length})
            </h3>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              ถ้าคิว 1 หลุดหรือยกเลิก สามารถกดปุ่ม <strong>ทักส่งรูป QR</strong> ให้คิว 2 ต่อได้ทันที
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
                        className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                          q.queueNumber === 1
                            ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                            : "bg-stone-200 text-stone-800 dark:bg-stone-700 dark:text-stone-100"
                        }`}
                      >
                        คิว {q.queueNumber}
                      </span>
                      <span className="rounded-md bg-white px-2 py-0.5 font-mono text-xs font-extrabold text-[#181715] dark:bg-[#191816] dark:text-stone-100">
                        {q.productCode || "IG"}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${statusMeta.cls}`}
                      >
                        {statusMeta.label}
                      </span>
                      {q.privateDmSent ? (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                          ส่งรูป QR ในแชทแล้ว
                        </span>
                      ) : q.privateDmError ? (
                        <span
                          title={q.privateDmError}
                          className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                        >
                          ส่งรูป QR ไม่สำเร็จ
                        </span>
                      ) : null}
                    </div>

                    <p className="text-xs text-stone-700 dark:text-stone-300">
                      <strong>@{handle || q.commenterIgsid}</strong> · เม้นต์ &ldquo;{q.commentText}&rdquo;{" "}
                      <span className="text-[11px] text-stone-400">
                        ({formatShortTime(q.createdAt)})
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {q.status === "queued" && (!q.privateDmSent || q.queueNumber > 1) && (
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
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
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
                        className="inline-flex items-center gap-1 rounded-lg border border-[#DFD8CC] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#181715] hover:border-[#181715] dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>แชท IG</span>
                      </a>
                    )}

                    {q.status === "queued" && (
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
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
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
    </div>
  );
}
