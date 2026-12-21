"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  History,
  Instagram,
  Loader2,
  Pencil,
  Phone,
  RefreshCw,
  Save,
  Send,
  ShoppingBag,
  X,
} from "lucide-react";
import type { CustomerProfile, WebOrderRecord } from "@/lib/web-orders";

interface CustomerIgHistory {
  itemCodes: string[];
  sessions: Array<{
    codes: string[];
    confirmedAt: string;
    snippet: string;
    amount?: number;
  }>;
  igTotalSpent?: number;
}

interface CustomerDetailModalProps {
  customer: CustomerProfile;
  onClose: () => void;
  onUpdated: (updated: CustomerProfile) => void;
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

export function CustomerDetailModal({
  customer,
  onClose,
  onUpdated,
}: CustomerDetailModalProps) {
  const [tab, setTab] = useState<"history" | "edit">("history");
  const [loading, setLoading] = useState(true);
  const [syncingLiveIg, setSyncingLiveIg] = useState(false);
  const [webOrders, setWebOrders] = useState<WebOrderRecord[]>([]);
  const [igHistory, setIgHistory] = useState<CustomerIgHistory>({
    itemCodes: customer.igItemCodes ?? [],
    sessions: customer.igOrderHistory ?? [],
    igTotalSpent: customer.igTotalSpent ?? 0,
  });

  // Editable form state
  const [name, setName] = useState(customer.name);
  const [address, setAddress] = useState(customer.address);
  const [postalCode, setPostalCode] = useState(customer.postalCode || "");
  const [igHandle, setIgHandle] = useState(customer.igHandle || "");
  const [igTotalSpentInput, setIgTotalSpentInput] = useState<string>(
    String(customer.igTotalSpent ?? 0)
  );
  const [saving, setSaving] = useState(false);
  const [sendingTg, setSendingTg] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/admin/customers?phone=${encodeURIComponent(customer.phone)}`,
          { cache: "no-store" }
        );
        const data = await res.json().catch(() => null);
        if (!active) return;
        if (res.ok && data?.ok) {
          setWebOrders(Array.isArray(data.webOrders) ? data.webOrders : []);
          if (data.igHistory) {
            setIgHistory(data.igHistory);
            if (typeof data.igHistory.igTotalSpent === "number") {
              setIgTotalSpentInput(String(data.igHistory.igTotalSpent));
            }
          }
        }
      } catch {
        // non-fatal
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [customer.phone]);

  const formattedAddressBlock = `${name.trim()}\n${address.trim()}${
    postalCode.trim() ? ` ${postalCode.trim()}.` : "."
  }  ${customer.phone}`;

  const handleSyncLiveIgHistory = async () => {
    setSyncingLiveIg(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/admin/customers?phone=${encodeURIComponent(customer.phone)}&liveIg=1`,
        { cache: "no-store" }
      );
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        if (data.igHistory) {
          setIgHistory(data.igHistory);
          const nextSpent =
            typeof data.igHistory.igTotalSpent === "number"
              ? data.igHistory.igTotalSpent
              : customer.igTotalSpent ?? 0;
          setIgTotalSpentInput(String(nextSpent));
          onUpdated({
            ...customer,
            igItemCodes: data.igHistory.itemCodes,
            igOrderHistory: data.igHistory.sessions,
            igTotalSpent: nextSpent,
          });
        }
        setFeedback({ type: "ok", text: "อัปเดตประวัติแชท IG ล่าสุดลง Supabase แล้ว" });
      }
    } catch {
      setFeedback({ type: "err", text: "ดึงประวัติจากแชท IG ไม่สำเร็จ" });
    } finally {
      setSyncingLiveIg(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/customers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: customer.phone,
          name,
          address,
          postalCode,
          igHandle,
          igTotalSpent: Number(igTotalSpentInput || 0),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "บันทึกไม่สำเร็จ" });
        return;
      }
      const savedCust = data.customer as CustomerProfile;
      setIgHistory((prev) => ({ ...prev, igTotalSpent: savedCust.igTotalSpent ?? 0 }));
      onUpdated(savedCust);
      setFeedback({ type: "ok", text: "บันทึกข้อมูลลูกค้าเรียบร้อยแล้ว (รอบหน้ากรอกเบอร์จะขึ้นข้อมูลใหม่ทันที)" });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อไม่สำเร็จ" });
    } finally {
      setSaving(false);
    }
  };

  const handleCopyAddress = async () => {
    try {
      await navigator.clipboard.writeText(formattedAddressBlock);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleSendAddressToTg = async () => {
    setSendingTg(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/shipping-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `ที่อยู่ลูกค้า: ${name.trim()}`,
          count: 1,
          batchText: `ที่อยู่จัดส่ง:\n${formattedAddressBlock}`,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งเข้า Telegram ไม่สำเร็จ" });
        return;
      }
      setFeedback({ type: "ok", text: "ส่งป้ายจ่าหน้าลูกค้าเข้ากลุ่ม Telegram แล้ว" });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อ Telegram ไม่สำเร็จ" });
    } finally {
      setSendingTg(false);
    }
  };

  const paidWebOrders = webOrders.filter(
    (o) =>
      o.status === "confirmed" ||
      o.status === "paid_verified" ||
      o.status === "paid_pending_review"
  );
  const webSpentTotal =
    webOrders.length > 0
      ? paidWebOrders.reduce((sum, o) => sum + (o.grandTotal || 0), 0)
      : customer.webTotalSpent ?? 0;
  const igSpentTotal = igHistory.igTotalSpent ?? customer.igTotalSpent ?? 0;
  const grandTotalSpent = webSpentTotal + igSpentTotal;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl dark:bg-[#191816]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[#ECE6DC] px-4 py-3.5 dark:border-[#2C2A26]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                {name}
              </h3>
              <span className="rounded-full bg-[#FAF8F4] px-2 py-0.5 text-[10.5px] font-semibold text-[#181715] ring-1 ring-[#E6E0D5] dark:bg-[#24221F] dark:text-stone-200 dark:ring-[#34312D]">
                {customer.orderCount} ครั้ง · {customer.itemCount ?? customer.orderCount} ตัว
              </span>
              {grandTotalSpent > 0 && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-display text-[10.5px] font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800/70">
                  รวม ฿{grandTotalSpent.toLocaleString()}
                </span>
              )}
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <Phone className="h-3 w-3" />
              <span>{customer.phone}</span>
              {igHandle && (
                <a
                  href={`https://www.instagram.com/${igHandle.replace(/^@/, "")}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-sans text-pink-600 hover:underline dark:text-pink-400"
                >
                  · @{igHandle.replace(/^@/, "")}
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิด"
            className="rounded-xl p-1.5 text-stone-500 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-[#24221F]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="grid grid-cols-2 gap-1.5 border-b border-[#F1EDE5] bg-[#FAF8F4] px-4 py-2.5 dark:border-[#282623] dark:bg-[#141311]">
          <button
            type="button"
            onClick={() => setTab("history")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition ${
              tab === "history"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "bg-white text-stone-600 ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#34312D]"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>รายการที่เคยสั่ง</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("edit")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition ${
              tab === "edit"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "bg-white text-stone-600 ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#34312D]"
            }`}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>แก้ไขชื่อ / ที่อยู่</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {feedback && (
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

          {tab === "history" ? (
            <div className="space-y-3">
              {/* Total Spent Summary Card */}
              <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/70 p-3 text-xs dark:border-emerald-800/60 dark:bg-emerald-950/30">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[10.5px] font-medium text-emerald-800 dark:text-emerald-300">
                      ยอดซื้อและจ่ายเงินสะสมทั้งหมด
                    </p>
                    <p className="mt-0.5 font-display text-xl font-semibold text-emerald-900 dark:text-emerald-200">
                      ฿{grandTotalSpent.toLocaleString()}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1 text-[10.5px] font-medium">
                    <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-emerald-800 ring-1 ring-emerald-200 dark:bg-[#191816] dark:text-emerald-300 dark:ring-emerald-800/70">
                      หน้าเว็บ ฿{webSpentTotal.toLocaleString()} ({paidWebOrders.length})
                    </span>
                    <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-pink-700 ring-1 ring-pink-200 dark:bg-[#191816] dark:text-pink-300 dark:ring-pink-800/70">
                      แชท IG ฿{igSpentTotal.toLocaleString()}
                    </span>
                  </div>
                </div>
                {igSpentTotal === 0 && (igHistory.itemCodes.length > 0 || customer.source === "ig_dm") && (
                  <p className="mt-1.5 text-[10.5px] text-emerald-800/80 dark:text-emerald-300/80">
                    แชทเก่าบางรายลูกค้าโอนตามราคาโพสต์โดยไม่ได้พิมพ์ยอดเงินในแชท · กด &quot;อัปเดตจาก IG&quot; หรือ &quot;แก้ไขชื่อ / ที่อยู่&quot; เพื่อระบุยอดสะสมได้
                  </p>
                )}
              </div>

              {/* Current Address Quick Box */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 text-xs dark:border-[#2C2A26] dark:bg-[#22201D]">
                <p className="text-[10.5px] font-medium text-stone-500 dark:text-stone-400">
                  ที่อยู่จัดส่งล่าสุด
                </p>
                <p className="mt-1 whitespace-pre-line leading-relaxed text-[#181715] dark:text-stone-200">
                  {formattedAddressBlock}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyAddress}
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 ring-1 ring-[#DFD8CC] dark:bg-[#191816] dark:text-stone-200 dark:ring-[#34312D]"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                        <span>ก๊อปแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>ก๊อปจ่าหน้า</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleSendAddressToTg}
                    disabled={sendingTg}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                  >
                    {sendingTg ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Send className="h-3 w-3" />
                    )}
                    <span>ส่งเข้า TG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("edit")}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#181715] px-2.5 py-1 text-[11px] font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>แก้ที่อยู่</span>
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="flex items-center justify-center py-8 text-xs font-semibold text-stone-500 dark:text-stone-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  กำลังโหลดประวัติการสั่งซื้อจากเว็บและแชท IG...
                </div>
              ) : (
                <>
                  {/* Web Orders History */}
                  <div>
                    <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                      <ShoppingBag className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>ออเดอร์ผ่านเว็บ ({webOrders.length})</span>
                    </p>
                    {webOrders.length === 0 ? (
                      <p className="rounded-xl bg-[#FAF8F4] px-3 py-3 text-xs text-stone-500 dark:bg-[#22201D] dark:text-stone-400">
                        ยังไม่มีออเดอร์ที่สั่งผ่านหน้าเว็บ
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {webOrders.map((o) => (
                          <div
                            key={o.orderId}
                            className="rounded-xl border border-[#E6E0D5] bg-white p-3 text-xs dark:border-[#2C2A26] dark:bg-[#22201D]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-display font-semibold text-[#181715] dark:text-[#F5F2EB]">
                                #{o.orderId} · ฿{o.grandTotal.toLocaleString()}
                              </span>
                              <span className="text-[10.5px] text-stone-500 dark:text-stone-400">
                                {formatDateTime(o.createdAt)} · {o.status}
                              </span>
                            </div>
                            <ul className="mt-1.5 space-y-1">
                              {o.items.map((it) => (
                                <li key={it.id} className="flex items-center justify-between gap-2">
                                  <span className="truncate text-stone-700 dark:text-stone-200">
                                    <strong className="text-[#233754] dark:text-[#D5C5B2]">
                                      [{it.code}]
                                    </strong>{" "}
                                    {it.title}
                                  </span>
                                  <a
                                    href={it.igPermalink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="shrink-0 text-pink-600 dark:text-pink-400"
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* IG DM Order History (Instant from Supabase!) */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                        <Instagram className="h-3.5 w-3.5 text-pink-600 dark:text-pink-400" />
                        <span>ประวัติรหัสสินค้าจากแชท IG ({igHistory.itemCodes.length} รหัส)</span>
                      </p>
                      {customer.igScopedId && (
                        <button
                          type="button"
                          onClick={handleSyncLiveIgHistory}
                          disabled={syncingLiveIg}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] px-2 py-0.5 text-[10.5px] font-medium text-stone-600 ring-1 ring-[#E2DCD1] hover:text-[#181715] disabled:opacity-50 dark:bg-[#24221F] dark:text-stone-300 dark:ring-[#34312D]"
                        >
                          <RefreshCw className={`h-2.5 w-2.5 ${syncingLiveIg ? "animate-spin" : ""}`} />
                          <span>{syncingLiveIg ? "กำลังดึง..." : "อัปเดตจาก IG"}</span>
                        </button>
                      )}
                    </div>
                    {igHistory.itemCodes.length === 0 ? (
                      <p className="rounded-xl bg-[#FAF8F4] px-3 py-3 text-xs text-stone-500 dark:bg-[#22201D] dark:text-stone-400">
                        ยังไม่มีประวัติรหัสสินค้า (Lxxx.xx) บันทึกไว้ใน Supabase
                      </p>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {igHistory.itemCodes.map((code) => (
                            <span
                              key={code}
                              className="rounded-lg bg-pink-50 px-2 py-0.5 font-display text-[11px] font-medium text-pink-800 ring-1 ring-pink-200 dark:bg-pink-950/40 dark:text-pink-300 dark:ring-pink-800/70"
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                        {igHistory.sessions.length > 0 && (
                          <div className="space-y-1.5">
                            {igHistory.sessions.map((s, idx) => (
                              <div
                                key={idx}
                                className="rounded-xl bg-[#FAF8F4] px-3 py-2 text-[11px] dark:bg-[#22201D]"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <strong className="text-[#233754] dark:text-[#D5C5B2]">
                                      {s.codes.join(", ")}
                                    </strong>
                                    {typeof s.amount === "number" && s.amount > 0 && (
                                      <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-display text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800/70">
                                        ฿{s.amount.toLocaleString()}
                                      </span>
                                    )}
                                  </div>
                                  <span className="shrink-0 text-stone-400">
                                    {formatDateTime(s.confirmedAt)}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-stone-600 dark:text-stone-300">
                                  {s.snippet}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <form onSubmit={handleSave} className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-stone-700 dark:text-stone-300">
                  เบอร์โทรศัพท์ (รหัสอ้างอิงลูกค้า)
                </label>
                <input
                  type="text"
                  value={customer.phone}
                  disabled
                  className="w-full rounded-xl border border-[#DFD8CC] bg-stone-100 px-3 py-2 font-mono font-medium text-stone-500 dark:border-[#34312D] dark:bg-[#141311] dark:text-stone-400"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700 dark:text-stone-300">
                  ชื่อ-นามสกุล
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700 dark:text-stone-300">
                  ที่อยู่จัดส่ง (ไม่ต้องใส่รหัสไปรษณีย์ซ้ำ)
                </label>
                <textarea
                  rows={3}
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] p-2.5 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium text-stone-700 dark:text-stone-300">
                    รหัสไปรษณีย์ (5 หลัก)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value.replace(/\D/g, "").slice(0, 5))}
                    placeholder="เช่น 10500"
                    className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 font-mono text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-stone-700 dark:text-stone-300">
                    ชื่อ IG ลูกค้า (ไม่ต้องใส่ @)
                  </label>
                  <input
                    type="text"
                    value={igHandle}
                    onChange={(e) => setIgHandle(e.target.value.replace(/^@/, ""))}
                    placeholder="username"
                    className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-stone-700 dark:text-stone-300">
                  ยอดซื้อสะสมจากแชท IG (บาท)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={igTotalSpentInput}
                  onChange={(e) => setIgTotalSpentInput(e.target.value.replace(/[^\d]/g, ""))}
                  placeholder="0"
                  className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 font-mono text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                />
                <p className="mt-1 text-[10.5px] text-stone-500 dark:text-stone-400">
                  ยอดจากหน้าเว็บ (฿{webSpentTotal.toLocaleString()}) จะถูกรวมให้อัตโนมัติแยกต่างหาก
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTab("history")}
                  className="rounded-xl border border-[#DFD8CC] px-4 py-2 font-semibold text-stone-600 dark:border-[#34312D] dark:text-stone-300"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>{saving ? "กำลังบันทึก..." : "บันทึกข้อมูลลูกค้า"}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
