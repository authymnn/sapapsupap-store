"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Instagram,
  Loader2,
  Package,
  Pencil,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import type { ShippingBatchEntry } from "@/app/api/admin/shipping-batch/route";

interface ShippingBatchModalProps {
  onClose: () => void;
}

const HOUR_OPTIONS = [
  { hours: 24, label: "24 ชม." },
  { hours: 48, label: "48 ชม." },
  { hours: 72, label: "3 วัน" },
  { hours: 168, label: "7 วัน" },
];

interface PreviewSheet {
  pageIndex: number;
  totalPages: number;
  caption: string;
  matchedCount: number;
  missingCodes: string[];
  dataUrl: string;
}

interface DmResultRow {
  entryId: string;
  customerName: string;
  igHandle?: string;
  sent: boolean;
  reason: string;
  messageText: string;
}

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

function parseCodesInput(raw: string): string[] {
  return raw
    .split(/[,\s/]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length >= 2 && !s.includes("ดูรหัส"));
}

function rebuildPackingBlock(entry: ShippingBatchEntry, codes: string[]): string {
  const head = entry.packingBlock.split(/\r?\n/).slice(0, 2).join("\n");
  return `${head}\n\n${codes.length > 0 ? codes.join(", ") : "(ดูรหัสในแชท)"}`;
}

export function ShippingBatchModal({ onClose }: ShippingBatchModalProps) {
  const [hours, setHours] = useState(48);
  const [includeIg, setIncludeIg] = useState(true);
  const [includePending, setIncludePending] = useState(true);
  const [numbered, setNumbered] = useState(true);
  const [includePrefix, setIncludePrefix] = useState(true);
  const [includePhotos, setIncludePhotos] = useState(true);
  const [notifyCustomers, setNotifyCustomers] = useState(true);
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<ShippingBatchEntry[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [codesOverride, setCodesOverride] = useState<Record<string, string>>({});
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedDmId, setCopiedDmId] = useState<string | null>(null);
  const [sendingTg, setSendingTg] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewSheets, setPreviewSheets] = useState<PreviewSheet[]>([]);
  const [dmResults, setDmResults] = useState<DmResultRow[]>([]);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadBatch = useCallback(async (h: number, withIg: boolean, withPending: boolean) => {
    setLoading(true);
    setFeedback(null);
    setPreviewSheets([]);
    try {
      const res = await fetch(
        `/api/admin/shipping-batch?hours=${h}&includeIg=${withIg ? "1" : "0"}&includePending=${withPending ? "1" : "0"}`,
        { cache: "no-store" }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "โหลดรายการรอบจัดส่งไม่สำเร็จ" });
        setEntries([]);
        setSelectedIds(new Set());
        return;
      }
      const list: ShippingBatchEntry[] = Array.isArray(data.entries) ? data.entries : [];
      setEntries(list);
      // Pre-select unshipped entries by default (if all shipped, select all)
      const unshipped = list.filter((e) => !e.dispatch);
      setSelectedIds(new Set((unshipped.length > 0 ? unshipped : list).map((e) => e.id)));
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBatch(hours, includeIg, includePending);
  }, [hours, includeIg, includePending, loadBatch]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const getCodes = useCallback(
    (entry: ShippingBatchEntry) =>
      codesOverride[entry.id] !== undefined ? parseCodesInput(codesOverride[entry.id]) : entry.itemCodes,
    [codesOverride]
  );

  // Chronological oldest -> newest so numbering 1, 2, 3 matches printed labels + Packing Photo Sheet!
  const numberedSelected = useMemo(() => {
    const selected = entries.filter((e) => selectedIds.has(e.id));
    return [...selected].reverse().map((entry, idx) => ({ entry, orderNumber: idx + 1 }));
  }, [entries, selectedIds]);

  const compiledText = useMemo(() => {
    return numberedSelected
      .map(({ entry, orderNumber }) => {
        const codes = getCodes(entry);
        const rawBlock =
          codesOverride[entry.id] !== undefined
            ? rebuildPackingBlock(entry, codes)
            : entry.packingBlock;
        const block = includePrefix ? `ที่อยู่จัดส่ง:\n${rawBlock}` : rawBlock;
        return numbered ? `${orderNumber}.\n${block}` : block;
      })
      .join("\n\n");
  }, [numberedSelected, numbered, includePrefix, getCodes, codesOverride]);

  const buildOrderPayload = () =>
    numberedSelected.map(({ entry, orderNumber }) => ({
      id: entry.id,
      orderNumber,
      source: entry.source,
      orderRef: entry.orderRef,
      customerName: entry.customerName,
      phone: entry.phone,
      igHandle: entry.igHandle,
      igScopedId: entry.igScopedId,
      itemCodes: getCodes(entry),
      itemImages: entry.itemImages,
    }));

  const handleCopyAll = async () => {
    if (!compiledText) return;
    try {
      await navigator.clipboard.writeText(compiledText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setFeedback({ type: "err", text: "ไม่สามารถคัดลอกได้ กรุณาเลือกข้อความด้านบน" });
    }
  };

  const handlePreviewPhotos = async () => {
    if (numberedSelected.length === 0) return;
    setLoadingPreview(true);
    setFeedback(null);
    try {
      const todayTh = new Intl.DateTimeFormat("th-TH", {
        timeZone: "Asia/Bangkok",
        day: "numeric",
        month: "short",
        year: "2-digit",
      }).format(new Date());
      const res = await fetch("/api/admin/shipping-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `สรุปรอบจัดส่ง (${todayTh})`,
          previewPhotosOnly: true,
          orders: buildOrderPayload(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "สร้างรูปเสื้อไม่สำเร็จ" });
        return;
      }
      setPreviewSheets(Array.isArray(data.sheets) ? data.sheets : []);
      if (!data.sheets?.length) {
        setFeedback({
          type: "err",
          text: "ยังไม่มีรหัสล็อตสินค้า (เช่น L240.26) ในออเดอร์ที่เลือก — กดปุ่มดินสอเพื่อใส่รหัสก่อนครับ",
        });
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อไม่สำเร็จ" });
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSendTelegram = async () => {
    if (!compiledText || numberedSelected.length === 0) return;
    setSendingTg(true);
    setFeedback(null);
    setDmResults([]);
    try {
      const todayTh = new Intl.DateTimeFormat("th-TH", {
        timeZone: "Asia/Bangkok",
        day: "numeric",
        month: "short",
        year: "2-digit",
      }).format(new Date());
      const res = await fetch("/api/admin/shipping-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `สรุปรอบจัดส่ง (${todayTh})`,
          count: numberedSelected.length,
          batchText: compiledText,
          includePhotos: includePhotos,
          notifyCustomers: notifyCustomers,
          orders: buildOrderPayload(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งเข้า Telegram ไม่สำเร็จ" });
        return;
      }
      setFeedback({
        type: "ok",
        text: data.message || `ส่งสรุปรอบจัดส่ง (${numberedSelected.length} ออเดอร์) เข้ากลุ่ม Telegram แล้ว`,
      });
      if (Array.isArray(data.dmResults) && data.dmResults.length > 0) {
        setDmResults(data.dmResults);
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อ Telegram ไม่สำเร็จ" });
    } finally {
      setSendingTg(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl dark:bg-[#191816]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#ECE6DC] px-4 py-3.5 dark:border-[#2C2A26]">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                สรุปรอบจัดส่ง (รันเลข + แคปรูปเสื้อ + แจ้งลูกค้า)
              </h3>
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                รันเลข 1, 2, 3 ส่ง Telegram พร้อมรูปตัวเสื้อเห็นเลขล็อต &amp; แจ้งแชทลูกค้าอัตโนมัติ
              </p>
            </div>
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

        {/* Controls */}
        <div className="space-y-2.5 border-b border-[#F1EDE5] bg-[#FAF8F4] px-4 py-3 dark:border-[#282623] dark:bg-[#141311]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {HOUR_OPTIONS.map((opt) => (
                <button
                  key={opt.hours}
                  type="button"
                  onClick={() => setHours(opt.hours)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    hours === opt.hours
                      ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                      : "bg-white text-stone-600 ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#34312D]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#34312D]">
                <input
                  type="checkbox"
                  checked={includeIg}
                  onChange={(e) => setIncludeIg(e.target.checked)}
                  className="accent-pink-600"
                />
                <Instagram className="h-3 w-3 text-pink-600 dark:text-pink-400" />
                <span>รวมแชท IG</span>
              </label>
              <button
                type="button"
                onClick={() => void loadBatch(hours, includeIg, includePending)}
                disabled={loading}
                aria-label="รีโหลดรอบจัดส่ง"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white text-stone-600 ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#34312D]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-stone-600 dark:text-stone-300">
                <input
                  type="checkbox"
                  checked={numbered}
                  onChange={(e) => setNumbered(e.target.checked)}
                  className="accent-[#181715]"
                />
                <span>รันเลข 1. 2. 3.</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-stone-600 dark:text-stone-300">
                <input
                  type="checkbox"
                  checked={includePrefix}
                  onChange={(e) => setIncludePrefix(e.target.checked)}
                  className="accent-[#181715]"
                />
                <span>ใส่หัว &quot;ที่อยู่จัดส่ง:&quot;</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-sky-800 dark:text-sky-300">
                <input
                  type="checkbox"
                  checked={includePhotos}
                  onChange={(e) => setIncludePhotos(e.target.checked)}
                  className="accent-sky-600"
                />
                <span>แคปรูปเสื้อ+เลขล็อตส่ง TG</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-pink-800 dark:text-pink-300">
                <input
                  type="checkbox"
                  checked={notifyCustomers}
                  onChange={(e) => setNotifyCustomers(e.target.checked)}
                  className="accent-pink-600"
                />
                <span>ส่งแชท &quot;จัดส่งให้แล้วครับ📮&quot; ให้ลูกค้าอัตโนมัติ</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-stone-500 dark:text-stone-400">
                <input
                  type="checkbox"
                  checked={includePending}
                  onChange={(e) => setIncludePending(e.target.checked)}
                  className="accent-amber-600"
                />
                <span>รวมรอยืนยัน</span>
              </label>
            </div>
            {entries.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.size === entries.length
                      ? new Set()
                      : new Set(entries.map((e) => e.id))
                  )
                }
                className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
              >
                {selectedIds.size === entries.length ? "ยกเลิกทั้งหมด" : "เลือกทั้งหมด"}
              </button>
            )}
          </div>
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

          {dmResults.length > 0 && (
            <div className="space-y-1.5 rounded-2xl border border-pink-200 bg-pink-50/40 p-3 dark:border-pink-900/50 dark:bg-pink-950/20">
              <p className="text-[11px] font-semibold text-pink-900 dark:text-pink-300">
                ผลส่งแชท IG ลูกค้า ({dmResults.filter((r) => r.sent).length}/{dmResults.length} สำเร็จ)
              </p>
              {dmResults.map((r) => (
                <div
                  key={r.entryId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-[11px] dark:bg-[#191816]"
                >
                  <div>
                    <strong>{r.customerName}</strong>{" "}
                    {r.igHandle && <span className="text-pink-600">@{r.igHandle}</span>}{" "}
                    <span>
                      {r.sent
                        ? "✅ ส่งแชท IG แล้ว"
                        : r.reason === "outside_24h"
                        ? "⚠️ เกิน 24 ชม. (กดก๊อปวาง)"
                        : "⚠️ ไม่พบแชท IG"}
                    </span>
                  </div>
                  {!r.sent && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(r.messageText).catch(() => {});
                          setCopiedDmId(r.entryId);
                          setTimeout(() => setCopiedDmId(null), 2400);
                          if (r.igHandle) {
                            window.open(
                              `https://ig.me/m/${encodeURIComponent(r.igHandle.replace(/^@/, ""))}`,
                              "_blank",
                              "noopener,noreferrer"
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-2 py-0.5 font-medium text-white"
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                        <span>
                          {copiedDmId === r.entryId
                            ? "ก๊อปแล้ว · เปิดแชท"
                            : r.igHandle
                            ? "ก๊อป + เปิดแชท IG"
                            : "ก๊อปข้อความ"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12 text-xs font-semibold text-stone-500 dark:text-stone-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              กำลังดึงออเดอร์ที่ยืนยันแล้วจากหน้าเว็บและแชท IG...
            </div>
          ) : entries.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DFD8CC] py-10 text-center dark:border-[#34312D]">
              <Package className="mx-auto h-7 w-7 text-stone-400" />
              <p className="mt-2 text-xs font-medium text-stone-700 dark:text-stone-200">
                ยังไม่มีออเดอร์ที่ยืนยันในช่วง {hours} ชม. นี้
              </p>
              <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
                ลองเปลี่ยนช่วงเวลาเป็น 3 วัน หรือ 7 วันด้านบน
              </p>
            </div>
          ) : (
            <>
              {/* Selectable Order Checklist with Inline Code Editor */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    เลือกออเดอร์ในรอบนี้ ({numberedSelected.length}/{entries.length})
                  </p>
                  <button
                    type="button"
                    disabled={loadingPreview || numberedSelected.length === 0}
                    onClick={() => void handlePreviewPhotos()}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 ring-1 ring-amber-200 disabled:opacity-40 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-800/70"
                  >
                    {loadingPreview ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <ImageIcon className="h-3 w-3" />
                    )}
                    <span>ดูรูปเสื้อ+เลขล็อต</span>
                  </button>
                </div>

                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                  {entries.map((entry) => {
                    const checked = selectedIds.has(entry.id);
                    const seqNum = numberedSelected.find((x) => x.entry.id === entry.id)?.orderNumber;
                    const codes = getCodes(entry);
                    const isEditing = editingCodeId === entry.id;
                    return (
                      <div
                        key={entry.id}
                        className={`rounded-xl border p-2.5 text-xs transition ${
                          checked
                            ? "border-emerald-300 bg-emerald-50/50 dark:border-emerald-800/70 dark:bg-emerald-950/30"
                            : "border-[#E6E0D5] bg-white opacity-60 dark:border-[#2C2A26] dark:bg-[#22201D]"
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleId(entry.id)}
                            className="mt-0.5 accent-emerald-600"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {seqNum && (
                                <span className="rounded bg-[#181715] px-1.5 py-0.5 font-display text-[10px] font-semibold text-white dark:bg-[#F3EFE8] dark:text-[#111110]">
                                  #{seqNum}
                                </span>
                              )}
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                  entry.source === "web"
                                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                                    : "bg-pink-100 text-pink-800 dark:bg-pink-950/70 dark:text-pink-300"
                                }`}
                              >
                                {entry.source === "web" ? "เว็บ" : "แชท IG"}
                              </span>
                              <span className="font-medium text-[#181715] dark:text-[#F5F2EB]">
                                {entry.customerName}
                              </span>
                              <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400">
                                {entry.phone}
                              </span>
                              {entry.igHandle && (
                                <span className="text-[10.5px] text-pink-700 dark:text-pink-400">
                                  @{entry.igHandle}
                                </span>
                              )}
                              {entry.dispatch && (
                                <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9.5px] font-medium text-white">
                                  ส่งแล้ว
                                </span>
                              )}
                            </div>

                            <div className="mt-0.5 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-[#233754] dark:text-[#D5C5B2]">
                                  {codes.length > 0 ? codes.join(", ") : "(ดูรหัสในแชท)"}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!isEditing && codesOverride[entry.id] === undefined) {
                                      setCodesOverride((p) => ({
                                        ...p,
                                        [entry.id]: entry.itemCodes.join(", "),
                                      }));
                                    }
                                    setEditingCodeId(isEditing ? null : entry.id);
                                  }}
                                  className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-stone-500 hover:text-[#181715]"
                                >
                                  <Pencil className="h-2.5 w-2.5" />
                                  <span>{isEditing ? "ปิด" : "แก้รหัส"}</span>
                                </button>
                              </div>
                              <span className="text-stone-400">{formatShortTime(entry.confirmedAt)}</span>
                            </div>

                            {isEditing && (
                              <input
                                type="text"
                                value={codesOverride[entry.id] ?? entry.itemCodes.join(", ")}
                                onChange={(e) =>
                                  setCodesOverride((p) => ({ ...p, [entry.id]: e.target.value }))
                                }
                                placeholder="เช่น L240.26, L239.18"
                                className="mt-1.5 w-full rounded-lg border border-[#233754] bg-white px-2 py-1 font-mono text-[11px] font-medium text-[#181715] dark:bg-[#191816] dark:text-stone-100"
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Garment Packing Sheet Preview */}
              {previewSheets.length > 0 && (
                <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/40 p-2.5 dark:border-amber-800/60 dark:bg-amber-950/20">
                  <p className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                    👕 ตัวอย่างรูปเสื้อพร้อมเลขลำดับ + เลขล็อต ({previewSheets.length} แผ่น)
                  </p>
                  {previewSheets.map((sh) => (
                    <div key={sh.pageIndex} className="rounded-xl bg-white p-2 dark:bg-[#191816]">
                      <img
                        src={sh.dataUrl}
                        alt={`Sheet ${sh.pageIndex}`}
                        className="w-full rounded-lg object-contain"
                      />
                      <div className="mt-1.5 flex items-center justify-between text-[11px]">
                        <span>
                          แผ่น {sh.pageIndex}/{sh.totalPages} (พบรูป {sh.matchedCount} ตัว)
                        </span>
                        <a
                          href={sh.dataUrl}
                          download={`packing-sheet-${sh.pageIndex}.jpg`}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#181715] px-2 py-0.5 font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                        >
                          <Download className="h-3 w-3" />
                          <span>บันทึก</span>
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Live Compiled Preview */}
              {compiledText && (
                <div>
                  <p className="mb-1 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    ตัวอย่างข้อความรวม (เรียงตามลำดับ 1 → {numberedSelected.length})
                  </p>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 font-sans text-xs leading-relaxed text-[#181715] dark:border-[#2C2A26] dark:bg-[#141311] dark:text-stone-200">
                    {compiledText}
                  </pre>
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer Buttons */}
        <div className="grid grid-cols-2 gap-2 border-t border-[#ECE6DC] bg-white px-4 py-3 dark:border-[#2C2A26] dark:bg-[#191816]">
          <button
            type="button"
            onClick={handleCopyAll}
            disabled={numberedSelected.length === 0}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#181715] px-3 py-2.5 text-xs font-medium text-white transition hover:bg-stone-800 disabled:opacity-40 dark:bg-[#F3EFE8] dark:text-[#111110]"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-600" />
                <span>ก๊อปรวมแล้ว!</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>ก๊อปรันเลข ({numberedSelected.length})</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleSendTelegram}
            disabled={sendingTg || numberedSelected.length === 0}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2.5 text-xs font-medium text-white transition hover:bg-sky-700 disabled:opacity-40"
          >
            {sendingTg ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>
              {sendingTg
                ? "กำลังส่ง..."
                : notifyCustomers
                ? "ส่ง TG + รูป + แจ้ง IG"
                : includePhotos
                ? "ส่ง TG + รูปเสื้อ"
                : "ส่งเข้า Telegram"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
