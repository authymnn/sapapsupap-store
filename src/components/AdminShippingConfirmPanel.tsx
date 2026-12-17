"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  DownloadCloud,
  ExternalLink,
  Image as ImageIcon,
  Instagram,
  Loader2,
  MessageCircle,
  Package,
  Pencil,
  RefreshCw,
  Search,
  Send,
  Truck,
} from "lucide-react";
import type { ShippingBatchEntry } from "@/app/api/admin/shipping-batch/route";
import { getThumbUrl } from "@/lib/image-url";
import type { ShippingDispatchRecord } from "@/lib/web-orders";

const SHOP_LINE_OPENCHAT_URL =
  "https://line.me/ti/g2/S7dUMvJhxJb4REdPgEg5Y2kVS_HOJSZqnhZm_g?utm_source=invitation&utm_medium=link_copy&utm_campaign=default";

const DEFAULT_SHIPPED_TEMPLATE = `จัดส่งให้แล้วครับ📮

เช็คได้ที่ ❗️โน้ต LINE OPEN CHAT❗️
👇🏻👇🏻👇🏻
${SHOP_LINE_OPENCHAT_URL}

🛋 รีวิวแล้วแท็กทางร้านรับสิทธิ ‘ส่งฟรี’ ในครั้งถัดไป
📍 ไม่ได้รับพัสดุภายใน 6 วันกรุณาติดต่อกลับ 📍
🤎ขอบคุณที่อุดหนุนกันนะครับ
_________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`;

const HOUR_OPTIONS = [
  { hours: 24, label: "24 ชม." },
  { hours: 48, label: "48 ชม." },
  { hours: 72, label: "3 วัน" },
  { hours: 168, label: "7 วัน" },
];

const CARRIER_PRESETS = ["Flash", "J&T", "ไปรษณีย์ไทย", "SPX", "Kerry"];

interface DispatchFeedbackRow {
  entryId: string;
  customerName: string;
  igHandle?: string;
  trackingNumber?: string;
  sent: boolean;
  reason: string;
  messageText: string;
  error?: string;
}

interface PreviewSheet {
  pageIndex: number;
  totalPages: number;
  caption: string;
  matchedCount: number;
  missingCodes: string[];
  dataUrl: string;
}

function formatThaiTime(iso: string): string {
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

function rebuildPackingBlockWithCodes(entry: ShippingBatchEntry, codes: string[]): string {
  const lines = entry.packingBlock.split(/\r?\n/);
  // Replace last non-empty code line if present
  const head = lines.slice(0, 2).join("\n");
  const codeLine = codes.length > 0 ? codes.join(", ") : "(ดูรหัสในแชท)";
  return `${head}\n\n${codeLine}`;
}

function buildLocalShippedMessage(params: {
  orderRef?: string;
  itemCodes?: string[];
  trackingNumber?: string;
  carrier?: string;
  customBody?: string;
}): string {
  const baseBody = (params.customBody || "").trim() || DEFAULT_SHIPPED_TEMPLATE;
  const infoLines: string[] = [];

  const cleanRef = (params.orderRef || "").trim();
  const codes = (params.itemCodes || [])
    .map((c) => c.trim())
    .filter((c) => Boolean(c) && !c.includes("ดูรหัส"));

  if (cleanRef && /^#?\d+$/.test(cleanRef.replace(/^#/, ""))) {
    const refStr = cleanRef.startsWith("#") ? cleanRef : `#${cleanRef}`;
    infoLines.push(
      codes.length > 0 ? `ออเดอร์ ${refStr} (${codes.join(", ")})` : `ออเดอร์ ${refStr}`
    );
  } else if (codes.length > 0) {
    infoLines.push(`รหัสสินค้า: ${codes.join(", ")}`);
  }

  const tracking = (params.trackingNumber || "").trim();
  if (tracking) {
    const carrierStr = params.carrier?.trim() ? ` (${params.carrier.trim()})` : "";
    infoLines.push(`📦 เลขพัสดุ${carrierStr}: ${tracking}`);
  }

  if (infoLines.length === 0) return baseBody;

  const lines = baseBody.split(/\r?\n/);
  if (lines.length >= 2 && lines[0].includes("จัดส่ง")) {
    return [lines[0], ...infoLines, ...lines.slice(1)].join("\n");
  }
  return `${infoLines.join("\n")}\n\n${baseBody}`;
}

function getIgDirectChatUrl(igHandle?: string): string | null {
  const clean = (igHandle || "").trim().replace(/^@/, "");
  if (!clean) return null;
  return `https://ig.me/m/${encodeURIComponent(clean)}`;
}

async function copyTextReliable(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function AdminShippingConfirmPanel() {
  const [subTab, setSubTab] = useState<"pending" | "shipped">("pending");
  const [hours, setHours] = useState(48);
  const [includePending, setIncludePending] = useState(true);
  const [igPulled, setIgPulled] = useState(false);

  const [loading, setLoading] = useState(true);
  const [pullingIg, setPullingIg] = useState(false);
  const [entries, setEntries] = useState<ShippingBatchEntry[]>([]);
  const [dispatches, setDispatches] = useState<ShippingDispatchRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");

  // Per-entry editable states: tracking number, carrier, custom item codes
  const [trackingMap, setTrackingMap] = useState<Record<string, string>>({});
  const [carrierMap, setCarrierMap] = useState<Record<string, string>>({});
  const [codesOverrideMap, setCodesOverrideMap] = useState<Record<string, string>>({});
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);

  // Message template & Telegram batch options
  const [customDmBody, setCustomDmBody] = useState(DEFAULT_SHIPPED_TEMPLATE);
  const [showTemplateEditor, setShowTemplateEditor] = useState(false);
  const [includePhotosTg, setIncludePhotosTg] = useState(true);
  const [notifyCustomersOnBatch, setNotifyCustomersOnBatch] = useState(false);

  // Busy & preview states
  const [sendingTg, setSendingTg] = useState(false);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [confirmingSingleId, setConfirmingSingleId] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewSheets, setPreviewSheets] = useState<PreviewSheet[]>([]);

  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [lastDmResults, setLastDmResults] = useState<DispatchFeedbackRow[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fetchOrders = useCallback(
    async (withIg: boolean, h: number, withPending: boolean) => {
      if (withIg) setPullingIg(true);
      else setLoading(true);
      setFeedback(null);
      try {
        const res = await fetch(
          `/api/admin/shipping-batch?hours=${h}&includeIg=${withIg ? "1" : "0"}&includePending=${withPending ? "1" : "0"}`,
          { cache: "no-store" }
        );
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          setFeedback({ type: "err", text: data?.error || "โหลดรายการจัดส่งไม่สำเร็จ" });
          return;
        }
        const list: ShippingBatchEntry[] = Array.isArray(data.entries) ? data.entries : [];
        const hist: ShippingDispatchRecord[] = Array.isArray(data.dispatches) ? data.dispatches : [];
        setEntries(list);
        setDispatches(hist);
        if (withIg) setIgPulled(true);

        // Pre-select all unshipped entries
        const unshipped = list.filter((e) => !e.dispatch);
        setSelectedIds(new Set(unshipped.map((e) => e.id)));

        if (withIg) {
          const igCount = list.filter((e) => e.source === "ig_dm").length;
          const webCount = list.filter((e) => e.source === "web").length;
          setFeedback({
            type: "ok",
            text: `ดึงออเดอร์เรียบร้อย! พบออเดอร์แชท IG ${igCount} รายการ + ออเดอร์เว็บ ${webCount} รายการ (รอจัดส่ง ${unshipped.length} รายการ)`,
          });
        }
      } catch {
        setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
      } finally {
        setLoading(false);
        setPullingIg(false);
      }
    },
    []
  );

  // Initial load: fetch web orders + shipped history quickly (admin clicks "ดึงออเดอร์จาก IG" to pull IG DM chats in!)
  useEffect(() => {
    void fetchOrders(false, hours, includePending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getEffectiveCodes = useCallback(
    (entry: ShippingBatchEntry): string[] => {
      const ov = codesOverrideMap[entry.id];
      if (ov !== undefined) return parseCodesInput(ov);
      return entry.itemCodes;
    },
    [codesOverrideMap]
  );

  // Chronological oldest -> newest so order numbers #1, #2, #3 match printed shipping labels
  const unshippedEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = entries.filter((e) => !e.dispatch);
    const ordered = [...list].reverse();
    if (!q) return ordered;
    return ordered.filter((e) => {
      const codes = getEffectiveCodes(e).join(" ");
      const hay = `${e.customerName} ${e.phone} ${e.igHandle || ""} ${e.orderRef} ${codes} ${e.address || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [entries, searchQuery, getEffectiveCodes]);

  const filteredDispatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return dispatches;
    return dispatches.filter((d) => {
      const hay = `${d.customerName} ${d.phone} ${d.igHandle || ""} ${d.orderRef} ${d.trackingNumber || ""} ${(d.itemCodes || []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [dispatches, searchQuery]);

  const selectedUnshipped = useMemo(
    () => unshippedEntries.filter((e) => selectedIds.has(e.id)),
    [unshippedEntries, selectedIds]
  );

  // Assign deterministic 1-based sequence number to selected items
  const numberedSelected = useMemo(
    () => selectedUnshipped.map((entry, idx) => ({ entry, orderNumber: idx + 1 })),
    [selectedUnshipped]
  );

  const compiledBatchText = useMemo(() => {
    return numberedSelected
      .map(({ entry, orderNumber }) => {
        const codes = getEffectiveCodes(entry);
        const block =
          codesOverrideMap[entry.id] !== undefined
            ? rebuildPackingBlockWithCodes(entry, codes)
            : entry.packingBlock;
        return `${orderNumber}.\nที่อยู่จัดส่ง:\n${block}`;
      })
      .join("\n\n");
  }, [numberedSelected, getEffectiveCodes, codesOverrideMap]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextReliable(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2200);
    }
  };

  const handleCopyAndOpenIgChat = (
    key: string,
    igHandle: string | undefined,
    messageText: string
  ) => {
    // Trigger clipboard copy + window.open synchronously inside click gesture so iOS Safari never blocks popup!
    void copyTextReliable(messageText);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2800);

    const chatUrl = getIgDirectChatUrl(igHandle);
    if (chatUrl) {
      window.open(chatUrl, "_blank", "noopener,noreferrer");
      setFeedback({
        type: "ok",
        text: `คัดลอกข้อความแล้ว + กำลังเปิดแชท @${igHandle?.replace(/^@/, "")} บน IG (กดวางแล้วส่งได้เลยครับ)`,
      });
    } else {
      setFeedback({
        type: "ok",
        text: "คัดลอกข้อความแจ้งจัดส่งแล้ว (ออเดอร์นี้ยังไม่มีชื่อ @IG — เปิดแอป IG กดวางส่งลูกค้าได้เลยครับ)",
      });
    }
  };

  const buildOrderPayload = (entry: ShippingBatchEntry, orderNumber: number) => ({
    id: entry.id,
    entryId: entry.id,
    orderNumber,
    source: entry.source,
    orderRef: entry.orderRef,
    customerName: entry.customerName,
    phone: entry.phone,
    igHandle: entry.igHandle,
    igScopedId: entry.igScopedId,
    itemCodes: getEffectiveCodes(entry),
    itemImages: entry.itemImages,
    trackingNumber: (trackingMap[entry.id] || "").trim() || undefined,
    carrier: (carrierMap[entry.id] || "").trim() || undefined,
  });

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
          title: `รอบจัดส่ง (${todayTh})`,
          previewPhotosOnly: true,
          orders: numberedSelected.map(({ entry, orderNumber }) =>
            buildOrderPayload(entry, orderNumber)
          ),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "สร้างรูป Packing Sheet ไม่สำเร็จ" });
        return;
      }
      setPreviewSheets(Array.isArray(data.sheets) ? data.sheets : []);
      if (!data.sheets?.length) {
        setFeedback({
          type: "err",
          text: "ยังไม่มีรหัสสินค้า (เช่น L240.26) ในออเดอร์ที่เลือก — กดปุ่ม 'แก้รหัส' เพื่อกรอกรหัสเสื้อก่อนสร้างรูปครับ",
        });
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อไม่สำเร็จ" });
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSendSummaryToTelegram = async () => {
    if (numberedSelected.length === 0) return;
    setSendingTg(true);
    setFeedback(null);
    setLastDmResults([]);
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
          batchText: compiledBatchText,
          includePhotos: includePhotosTg,
          notifyCustomers: notifyCustomersOnBatch,
          customDmBody,
          orders: numberedSelected.map(({ entry, orderNumber }) =>
            buildOrderPayload(entry, orderNumber)
          ),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งสรุปเข้า Telegram ไม่สำเร็จ" });
        return;
      }
      setFeedback({ type: "ok", text: data.message || "ส่งสรุปรอบจัดส่งเข้า Telegram แล้ว!" });
      if (Array.isArray(data.dmResults) && data.dmResults.length > 0) {
        setLastDmResults(data.dmResults);
        await fetchOrders(igPulled, hours, includePending);
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อ Telegram ไม่สำเร็จ" });
    } finally {
      setSendingTg(false);
    }
  };

  const handleConfirmShipOrders = async (
    targets: Array<{ entry: ShippingBatchEntry; orderNumber: number }>,
    singleId?: string
  ) => {
    if (targets.length === 0) return;
    if (singleId) setConfirmingSingleId(singleId);
    else setConfirmingAll(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/admin/shipping-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sendIgDm: true,
          customDmBody,
          orders: targets.map(({ entry, orderNumber }) => buildOrderPayload(entry, orderNumber)),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ยืนยันการจัดส่งไม่สำเร็จ" });
        return;
      }

      const rows: DispatchFeedbackRow[] = Array.isArray(data.results) ? data.results : [];
      setLastDmResults(rows);

      // Update local state immediately so confirmed orders move cleanly to "จัดส่งแล้ว"
      const dispatchMap = new Map<string, ShippingDispatchRecord>();
      for (const r of data.results || []) {
        if (r.dispatch) dispatchMap.set(r.entryId, r.dispatch);
      }
      setEntries((prev) =>
        prev.map((e) => (dispatchMap.has(e.id) ? { ...e, dispatch: dispatchMap.get(e.id)! } : e))
      );
      setDispatches((prev) => {
        const next = [...prev];
        for (const d of dispatchMap.values()) {
          const idx = next.findIndex((x) => x.entryId === d.entryId);
          if (idx >= 0) next[idx] = d;
          else next.unshift(d);
        }
        return next;
      });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const t of targets) next.delete(t.entry.id);
        return next;
      });

      setFeedback({
        type: "ok",
        text: `ยืนยันจัดส่งแล้ว ${data.total} ออเดอร์ · ส่งแจ้งเตือนเข้าแชท IG สำเร็จ ${data.sentCount}/${data.total} ราย${
          data.failedCount > 0
            ? ` (อีก ${data.failedCount} รายเกิน 24 ชม. หรือยังไม่พบแชท — กดปุ่มก๊อปวางด้านล่างได้เลย)`
            : ""
        }`,
      });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
    } finally {
      setConfirmingSingleId(null);
      setConfirmingAll(false);
    }
  };

  const handleResendDispatchDm = async (d: ShippingDispatchRecord) => {
    setConfirmingSingleId(d.entryId);
    setFeedback(null);
    try {
      const tracking = (trackingMap[d.entryId] ?? d.trackingNumber ?? "").trim();
      const carrier = (carrierMap[d.entryId] ?? d.carrier ?? "").trim();
      const res = await fetch("/api/admin/shipping-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sendIgDm: true,
          customDmBody,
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
              carrier: carrier || undefined,
            },
          ],
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งซ้ำไม่สำเร็จ" });
        return;
      }
      const r = data.results?.[0];
      if (r?.dispatch) {
        setDispatches((prev) =>
          prev.map((x) => (x.entryId === d.entryId ? r.dispatch : x))
        );
      }
      setLastDmResults(r ? [r] : []);
      setFeedback({
        type: r?.sent ? "ok" : "err",
        text: r?.sent
          ? `ส่งแจ้งเตือนจัดส่งเข้าแชท IG ${d.igHandle ? `@${d.igHandle}` : d.customerName} เรียบร้อยแล้ว!`
          : `ส่งแชท IG ไม่สำเร็จ (${r?.reason === "outside_24h" ? "เกิน 24 ชม. ตามกฎ Meta" : r?.error || "ยังไม่พบแชท"}) — กดปุ่มก๊อปวางได้เลย`,
      });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อไม่สำเร็จ" });
    } finally {
      setConfirmingSingleId(null);
    }
  };

  return (
    <section className="space-y-3.5">
      {/* Step 1 Hero: Pull Orders from IG DM + Timeframe Controls */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs sm:p-4 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-[#233754] text-white shadow-xs">
              <Truck className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                ยืนยันจัดส่ง &amp; รวบรวมออเดอร์จาก IG
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                1) กดดึงออเดอร์จากแชท IG มารวมกับออเดอร์เว็บ → 2) ส่งสรุปพร้อมรูปเสื้อเข้า Telegram → 3) ใส่ Tracking &amp; กดยืนยันจัดส่งเพื่อแจ้งแชทลูกค้าอัตโนมัติ
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={pullingIg}
            onClick={() => void fetchOrders(true, hours, includePending)}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:brightness-105 active:scale-[0.98] disabled:opacity-55"
          >
            {pullingIg ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <DownloadCloud className="h-4 w-4" />
            )}
            <span>
              {pullingIg
                ? "กำลังดึงออเดอร์จากแชท IG..."
                : igPulled
                ? "ดึงออเดอร์ IG อัปเดตใหม่"
                : "ดึงออเดอร์จากแชท IG มารวมที่นี่"}
            </span>
          </button>
        </div>

        {/* Timeframe & Filter Controls */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1EDE5] pt-3 dark:border-[#282623]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-stone-500 dark:text-stone-400">ย้อนหลัง:</span>
            {HOUR_OPTIONS.map((opt) => (
              <button
                key={opt.hours}
                type="button"
                onClick={() => {
                  setHours(opt.hours);
                  void fetchOrders(igPulled, opt.hours, includePending);
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  hours === opt.hours
                    ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                    : "bg-[#FAF8F4] text-stone-600 ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#34312D]"
                }`}
              >
                {opt.label}
              </button>
            ))}

            <label className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#FAF8F4] px-2 py-1 text-[11px] font-semibold text-stone-600 ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#34312D]">
              <input
                type="checkbox"
                checked={includePending}
                onChange={(e) => {
                  setIncludePending(e.target.checked);
                  void fetchOrders(igPulled, hours, e.target.checked);
                }}
                className="accent-amber-600"
              />
              <span>รวมออเดอร์เว็บรอยืนยัน</span>
            </label>
          </div>

          <button
            type="button"
            onClick={() => setShowTemplateEditor((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-bold text-stone-700 hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-200"
          >
            <MessageCircle className="h-3.5 w-3.5 text-pink-600 dark:text-pink-400" />
            <span>ข้อความแจ้งลูกค้า</span>
            {showTemplateEditor ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>

        {/* Editable Customer DM Message Template */}
        {showTemplateEditor && (
          <div className="mt-3 rounded-2xl border border-pink-200 bg-pink-50/40 p-3 dark:border-pink-900/50 dark:bg-pink-950/20">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-extrabold text-pink-900 dark:text-pink-300">
                ข้อความที่จะส่งเข้าแชท IG ลูกค้าอัตโนมัติเมื่อกดยืนยันจัดส่ง (ระบบแทรกเลขออเดอร์ + เลข Tracking ด้านบนให้เอง)
              </p>
              <button
                type="button"
                onClick={() => setCustomDmBody(DEFAULT_SHIPPED_TEMPLATE)}
                className="text-[10.5px] font-bold text-stone-500 underline hover:text-[#181715] dark:text-stone-400"
              >
                คืนค่าเดิม
              </button>
            </div>
            <textarea
              rows={7}
              value={customDmBody}
              onChange={(e) => setCustomDmBody(e.target.value)}
              className="mt-2 w-full rounded-xl border border-[#DFD8CC] bg-white p-2.5 font-sans text-xs leading-relaxed text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
            />
          </div>
        )}

        {feedback && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300"
            }`}
          >
            {feedback.type === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* Per-Customer IG DM Delivery Results + Fallback Copy Button */}
      {lastDmResults.length > 0 && (
        <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs dark:border-[#2C2A26] dark:bg-[#191816]">
          <div className="flex items-center justify-between">
            <p className="text-xs font-extrabold text-[#181715] dark:text-[#F5F2EB]">
              ผลการแจ้งเตือนเข้าแชท IG ลูกค้า ({lastDmResults.filter((r) => r.sent).length}/{lastDmResults.length} สำเร็จ)
            </p>
            <button
              type="button"
              onClick={() => setLastDmResults([])}
              className="text-[11px] font-bold text-stone-400 hover:text-stone-700"
            >
              ซ่อน
            </button>
          </div>
          <div className="mt-2 space-y-1.5">
            {lastDmResults.map((r) => (
              <div
                key={r.entryId}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                  r.sent
                    ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/60 dark:bg-emerald-950/30"
                    : "border-amber-200 bg-amber-50/70 dark:border-amber-800/60 dark:bg-amber-950/30"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-[#181715] dark:text-white">
                    {r.customerName}
                  </span>{" "}
                  {r.igHandle && (
                    <span className="text-pink-700 dark:text-pink-400">@{r.igHandle}</span>
                  )}
                  {r.trackingNumber && (
                    <span className="ml-1.5 rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-stone-700 dark:bg-[#191816] dark:text-stone-200">
                      {r.trackingNumber}
                    </span>
                  )}
                  <p className="text-[11px] text-stone-600 dark:text-stone-300">
                    {r.sent
                      ? "✅ ส่งข้อความแจ้งจัดส่งเข้าแชท IG อัตโนมัติแล้ว"
                      : r.reason === "outside_24h"
                      ? "⚠️ เกิน 24 ชม. หลังลูกค้าทักล่าสุด (Meta จำกัดบอทส่ง) — กดก๊อปข้อความส่งเองได้เลย"
                      : "⚠️ ยังไม่พบห้องแชท IG ของลูกค้า — กดก๊อปข้อความส่งทางแชทได้"}
                  </p>
                </div>

                {!r.sent && r.messageText && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyAndOpenIgChat(
                          `dm_open_${r.entryId}`,
                          r.igHandle,
                          r.messageText
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs"
                    >
                      {copiedKey === `dm_open_${r.entryId}` ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span>ก๊อปแล้ว · เปิดแชท</span>
                        </>
                      ) : (
                        <>
                          <Instagram className="h-3 w-3" />
                          <span>
                            {r.igHandle ? "ก๊อป + เปิดแชท IG" : "ก๊อปข้อความส่งเอง"}
                          </span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(`dm_${r.entryId}`, r.messageText)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#181715] px-2 py-1 text-[11px] font-bold text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                    >
                      {copiedKey === `dm_${r.entryId}` ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span>ก๊อปแล้ว</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>ก๊อปอย่างเดียว</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sub-tabs: รอจัดส่ง / จัดส่งแล้ว + Search */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid grid-cols-2 gap-1.5 sm:flex">
          <button
            type="button"
            onClick={() => setSubTab("pending")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === "pending"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26]"
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            <span>รอจัดส่ง ({unshippedEntries.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab("shipped")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === "shipped"
                ? "bg-emerald-600 text-white"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#2C2A26]"
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>จัดส่งแล้ว ({dispatches.length})</span>
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาชื่อ, เบอร์, @IG, รหัส L240..."
            className="w-full rounded-xl border border-[#DFD8CC] bg-white py-2 pr-3 pl-8 text-xs text-[#181715] placeholder:text-stone-400 focus:border-[#181715] focus:outline-none dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
          />
        </div>
      </div>

      {/* ==================== SUB-TAB: PENDING SHIPMENT ==================== */}
      {subTab === "pending" && (
        <div className="space-y-3">
          {!igPulled && !loading && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-pink-200 bg-pink-50/70 px-3.5 py-2.5 text-xs dark:border-pink-900/60 dark:bg-pink-950/30">
              <div className="flex items-center gap-2 text-pink-900 dark:text-pink-200">
                <Instagram className="h-4 w-4 shrink-0 text-pink-600 dark:text-pink-400" />
                <span>
                  ตอนนี้แสดงเฉพาะออเดอร์หน้าเว็บ — กดปุ่ม <strong>ดึงออเดอร์จากแชท IG</strong> เพื่อรวมลูกค้าที่โอนผ่านแชท IG เข้ามาจัดส่งพร้อมกันครับ
                </span>
              </div>
              <button
                type="button"
                disabled={pullingIg}
                onClick={() => void fetchOrders(true, hours, includePending)}
                className="rounded-lg bg-pink-600 px-3 py-1 text-[11px] font-extrabold text-white hover:bg-pink-700 disabled:opacity-50"
              >
                ดึงจาก IG เลย
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center rounded-2xl border border-[#E6E0D5] bg-white py-12 text-xs font-semibold text-stone-500 dark:border-[#2C2A26] dark:bg-[#191816]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              กำลังโหลดรายการรอจัดส่ง...
            </div>
          ) : unshippedEntries.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DFD8CC] bg-white py-12 text-center dark:border-[#34312D] dark:bg-[#191816]">
              <Truck className="mx-auto h-8 w-8 text-stone-400" />
              <p className="mt-2 text-sm font-bold text-stone-700 dark:text-stone-200">
                ไม่มีออเดอร์ค้างรอจัดส่งในช่วง {hours} ชม. นี้
              </p>
              <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                ลองกด &quot;ดึงออเดอร์จากแชท IG มารวมที่นี่&quot; หรือขยายช่วงเวลาเป็น 3 วัน / 7 วันด้านบน
              </p>
            </div>
          ) : (
            <>
              {/* Select All + Packing Toolbar */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs dark:border-[#2C2A26] dark:bg-[#191816]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds(
                          selectedIds.size === unshippedEntries.length
                            ? new Set()
                            : new Set(unshippedEntries.map((e) => e.id))
                        )
                      }
                      className="rounded-lg bg-[#FAF8F4] px-2.5 py-1 font-bold text-emerald-700 ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-emerald-400 dark:ring-[#34312D]"
                    >
                      {selectedIds.size === unshippedEntries.length
                        ? "ยกเลิกเลือกทั้งหมด"
                        : `เลือกทั้งหมด (${unshippedEntries.length})`}
                    </button>
                    <span className="font-semibold text-stone-500 dark:text-stone-400">
                      เลือกแล้ว <strong className="text-[#181715] dark:text-white">{numberedSelected.length}</strong> ออเดอร์ (รันเลข 1 → {numberedSelected.length})
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={numberedSelected.length === 0}
                      onClick={() => void handleCopy("batch_text", compiledBatchText)}
                      className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-[11px] font-bold text-[#181715] disabled:opacity-40 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    >
                      {copiedKey === "batch_text" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span>ก๊อปรันเลขแล้ว</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>ก๊อปที่อยู่รันเลข</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={loadingPreview || numberedSelected.length === 0}
                      onClick={() => void handlePreviewPhotos()}
                      className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-900 disabled:opacity-40 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
                    >
                      {loadingPreview ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ImageIcon className="h-3.5 w-3.5" />
                      )}
                      <span>ดูรูปเสื้อ+เลขล็อต</span>
                    </button>
                  </div>
                </div>

                {/* Telegram + Auto-DM Options Row */}
                <div className="mt-2.5 flex flex-wrap items-center gap-3 border-t border-[#F1EDE5] pt-2.5 text-[11px] dark:border-[#282623]">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-stone-700 dark:text-stone-300">
                    <input
                      type="checkbox"
                      checked={includePhotosTg}
                      onChange={(e) => setIncludePhotosTg(e.target.checked)}
                      className="accent-sky-600"
                    />
                    <span>แนบรูปตัวเสื้อ + เลขลำดับ + เลขล็อต ส่งเข้า Telegram ด้วย</span>
                  </label>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-pink-800 dark:text-pink-300">
                    <input
                      type="checkbox"
                      checked={notifyCustomersOnBatch}
                      onChange={(e) => setNotifyCustomersOnBatch(e.target.checked)}
                      className="accent-pink-600"
                    />
                    <span>แจ้งแชทลูกค้า &quot;จัดส่งให้แล้วครับ📮&quot; ทันทีตอนกดส่งสรุป TG</span>
                  </label>
                </div>

                {/* Primary 2 Action Buttons */}
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={sendingTg || numberedSelected.length === 0}
                    onClick={() => void handleSendSummaryToTelegram()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2.5 text-xs font-extrabold text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-45"
                  >
                    {sendingTg ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    <span>
                      {sendingTg
                        ? "กำลังส่งสรุป & รูปเสื้อเข้า TG..."
                        : `ส่งสรุปรันเลข${includePhotosTg ? " + รูปเสื้อ" : ""}เข้า Telegram (${numberedSelected.length})`}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={confirmingAll || numberedSelected.length === 0}
                    onClick={() => void handleConfirmShipOrders(numberedSelected)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-xs font-extrabold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-45"
                  >
                    {confirmingAll ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Truck className="h-4 w-4" />
                    )}
                    <span>
                      {confirmingAll
                        ? "กำลังยืนยัน & ส่งแชท IG ลูกค้า..."
                        : `ยืนยันจัดส่งแล้ว (${numberedSelected.length}) + แจ้งแชท IG อัตโนมัติ`}
                    </span>
                  </button>
                </div>
              </div>

              {/* Packing Photo Sheet Preview (when clicked) */}
              {previewSheets.length > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3.5 dark:border-amber-800/60 dark:bg-amber-950/20">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-extrabold text-amber-950 dark:text-amber-200">
                      👕 ตัวอย่างรูปตัวเสื้อ + เลขลำดับ &amp; เลขล็อต ({previewSheets.length} แผ่น)
                    </p>
                    <button
                      type="button"
                      onClick={() => setPreviewSheets([])}
                      className="text-[11px] font-bold text-stone-500 hover:text-stone-800"
                    >
                      ปิดตัวอย่าง
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {previewSheets.map((sh) => (
                      <div
                        key={sh.pageIndex}
                        className="overflow-hidden rounded-xl border border-[#E6E0D5] bg-white p-2 dark:border-[#302D29] dark:bg-[#191816]"
                      >
                        <img
                          src={sh.dataUrl}
                          alt={`Packing Sheet ${sh.pageIndex}`}
                          className="w-full rounded-lg object-contain"
                        />
                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-stone-600 dark:text-stone-300">
                            แผ่น {sh.pageIndex}/{sh.totalPages} · พบรูป {sh.matchedCount} ตัว
                          </span>
                          <a
                            href={sh.dataUrl}
                            download={`packing-sheet-${sh.pageIndex}.jpg`}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#181715] px-2.5 py-1 font-bold text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                          >
                            <Download className="h-3 w-3" />
                            <span>บันทึกรูป</span>
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Individual Numbered Order Cards with Tracking Inputs */}
              <div className="space-y-2.5">
                {unshippedEntries.map((entry) => {
                  const checked = selectedIds.has(entry.id);
                  const seqNum =
                    numberedSelected.find((x) => x.entry.id === entry.id)?.orderNumber ?? null;
                  const codes = getEffectiveCodes(entry);
                  const isSingleBusy = confirmingSingleId === entry.id;
                  const isEditingCode = editingCodeId === entry.id;

                  return (
                    <div
                      key={entry.id}
                      className={`rounded-2xl border bg-white p-3.5 shadow-2xs transition dark:bg-[#191816] ${
                        checked
                          ? "border-emerald-300 ring-1 ring-emerald-500/15 dark:border-emerald-800/70"
                          : "border-[#E6E0D5] opacity-70 dark:border-[#2C2A26]"
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="flex flex-col items-center gap-1.5 pt-0.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelect(entry.id)}
                            className="h-4 w-4 accent-emerald-600"
                          />
                          {seqNum !== null && (
                            <span className="flex h-6 min-w-6 items-center justify-center rounded-lg bg-[#181715] px-1.5 font-display text-xs font-extrabold text-white dark:bg-[#F3EFE8] dark:text-[#111110]">
                              #{seqNum}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-2">
                          {/* Top Row: Source, Name, Phone, IG, Time */}
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                  entry.source === "web"
                                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                                    : "bg-pink-100 text-pink-800 dark:bg-pink-950/70 dark:text-pink-300"
                                }`}
                              >
                                {entry.source === "web" ? `เว็บ ${entry.orderRef}` : "แชท IG"}
                              </span>
                              <span className="font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                                {entry.customerName}
                              </span>
                              <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                                {entry.phone}
                              </span>
                              {entry.igHandle && (
                                <span className="text-[11px] font-semibold text-pink-700 dark:text-pink-400">
                                  @{entry.igHandle}
                                </span>
                              )}
                            </div>
                            <span className="text-[10.5px] text-stone-400">
                              {formatThaiTime(entry.confirmedAt)}
                            </span>
                          </div>

                          {/* Item Codes + Mini Thumbnails + Inline Code Edit */}
                          <div className="flex flex-wrap items-center gap-2">
                            {codes.length > 0 ? (
                              codes.map((code) => {
                                const imgUrl = entry.itemImages?.[code];
                                return (
                                  <span
                                    key={code}
                                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] py-1 pr-2.5 pl-1 text-xs font-extrabold text-[#233754] dark:border-[#34312D] dark:bg-[#22201D] dark:text-[#D5C5B2]"
                                  >
                                    {imgUrl && (
                                      <img
                                        src={getThumbUrl(imgUrl, 360)}
                                        alt={code}
                                        referrerPolicy="no-referrer"
                                        className="h-7 w-7 rounded-lg object-cover"
                                      />
                                    )}
                                    <span>{code}</span>
                                  </span>
                                );
                              })
                            ) : (
                              <span className="rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-800">
                                ไม่พบรหัสล็อตในแชท — กดแก้รหัสเพื่อใส่เลขล็อตและดึงรูปเสื้อ
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                if (!isEditingCode && codesOverrideMap[entry.id] === undefined) {
                                  setCodesOverrideMap((prev) => ({
                                    ...prev,
                                    [entry.id]: entry.itemCodes.join(", "),
                                  }));
                                }
                                setEditingCodeId(isEditingCode ? null : entry.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-stone-500 hover:bg-stone-100 hover:text-[#181715] dark:text-stone-400 dark:hover:bg-[#262421]"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>{isEditingCode ? "เสร็จสิ้น" : "แก้รหัส"}</span>
                            </button>
                          </div>

                          {isEditingCode && (
                            <input
                              type="text"
                              value={codesOverrideMap[entry.id] ?? entry.itemCodes.join(", ")}
                              onChange={(e) =>
                                setCodesOverrideMap((prev) => ({
                                  ...prev,
                                  [entry.id]: e.target.value,
                                }))
                              }
                              placeholder="พิมพ์รหัสสินค้า เช่น L240.26, L239.18"
                              className="w-full rounded-xl border border-[#233754] bg-[#FAF8F4] px-3 py-1.5 font-mono text-xs font-bold text-[#181715] focus:outline-none dark:border-[#D5C5B2] dark:bg-[#22201D] dark:text-stone-100"
                            />
                          )}

                          {/* Compact Address Line */}
                          <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
                            {entry.address}
                            {entry.postalCode && !entry.address?.includes(entry.postalCode)
                              ? ` ${entry.postalCode}`
                              : ""}
                          </p>

                          {/* Tracking Number + Carrier + 1-Tap Confirm Ship Button */}
                          <div className="flex flex-col gap-2 rounded-xl bg-[#FAF8F4] p-2.5 sm:flex-row sm:items-center dark:bg-[#22201D]">
                            <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center">
                              <input
                                type="text"
                                value={trackingMap[entry.id] || ""}
                                onChange={(e) =>
                                  setTrackingMap((prev) => ({
                                    ...prev,
                                    [entry.id]: e.target.value,
                                  }))
                                }
                                placeholder="เลข Tracking พัสดุ (ไม่บังคับ เช่น TH0123...)"
                                className="min-w-0 flex-1 rounded-xl border border-[#DFD8CC] bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-[#181715] placeholder:font-sans placeholder:font-normal placeholder:text-stone-400 focus:border-emerald-600 focus:outline-none dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
                              />
                              <select
                                aria-label="เลือกขนส่ง"
                                value={carrierMap[entry.id] || ""}
                                onChange={(e) =>
                                  setCarrierMap((prev) => ({
                                    ...prev,
                                    [entry.id]: e.target.value,
                                  }))
                                }
                                className="rounded-xl border border-[#DFD8CC] bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-700 dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-200"
                              >
                                <option value="">ขนส่ง (ไม่ระบุ)</option>
                                {CARRIER_PRESETS.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                              <button
                                type="button"
                                disabled={isSingleBusy || confirmingAll}
                                onClick={() =>
                                  void handleConfirmShipOrders(
                                    [{ entry, orderNumber: seqNum ?? 1 }],
                                    entry.id
                                  )
                                }
                                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white transition hover:bg-emerald-700 disabled:opacity-50 sm:flex-none"
                              >
                                {isSingleBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                )}
                                <span>ยืนยันจัดส่ง + แจ้ง IG</span>
                              </button>

                              <button
                                type="button"
                                title={
                                  entry.igHandle
                                    ? `คัดลอกข้อความแจ้งส่งและเปิดแชท @${entry.igHandle} บน IG`
                                    : "คัดลอกข้อความแจ้งจัดส่ง"
                                }
                                onClick={() =>
                                  void handleCopyAndOpenIgChat(
                                    `card_open_${entry.id}`,
                                    entry.igHandle,
                                    buildLocalShippedMessage({
                                      orderRef: entry.orderRef,
                                      itemCodes: codes,
                                      trackingNumber: trackingMap[entry.id],
                                      carrier: carrierMap[entry.id],
                                      customBody: customDmBody,
                                    })
                                  )
                                }
                                className="inline-flex items-center justify-center gap-1 rounded-xl border border-pink-300 bg-pink-50 px-2.5 py-1.5 text-[11px] font-extrabold text-pink-800 transition hover:bg-pink-600 hover:text-white dark:border-pink-800/70 dark:bg-pink-950/40 dark:text-pink-300 dark:hover:bg-pink-600 dark:hover:text-white"
                              >
                                {copiedKey === `card_open_${entry.id}` ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" />
                                    <span>ก๊อปแล้ว</span>
                                  </>
                                ) : (
                                  <>
                                    <ExternalLink className="h-3.5 w-3.5" />
                                    <span>{entry.igHandle ? "ก๊อป+เปิดแชท" : "ก๊อปข้อความ"}</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB: SHIPPED HISTORY ==================== */}
      {subTab === "shipped" && (
        <div className="space-y-2.5">
          {filteredDispatches.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DFD8CC] bg-white py-12 text-center dark:border-[#34312D] dark:bg-[#191816]">
              <p className="text-sm font-bold text-stone-700 dark:text-stone-200">
                ยังไม่มีประวัติการจัดส่งที่บันทึกไว้
              </p>
              <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                เมื่อกดยืนยันจัดส่งในแท็บ &quot;รอจัดส่ง&quot; รายการและเลข Tracking จะมาเก็บถาวรที่นี่ครับ
              </p>
            </div>
          ) : (
            filteredDispatches.map((d) => {
              const isBusy = confirmingSingleId === d.entryId;
              return (
                <div
                  key={d.entryId}
                  className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs dark:border-[#2C2A26] dark:bg-[#191816]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold text-white">
                          จัดส่งแล้ว
                        </span>
                        <span className="font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                          {d.customerName}
                        </span>
                        <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400">
                          {d.phone}
                        </span>
                        {d.igHandle && (
                          <span className="text-[11px] font-semibold text-pink-700 dark:text-pink-400">
                            @{d.igHandle}
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {d.itemCodes.length > 0 && (
                          <span className="rounded-lg bg-[#FAF8F4] px-2 py-0.5 font-bold text-[#233754] ring-1 ring-[#E2DCD1] dark:bg-[#22201D] dark:text-[#D5C5B2] dark:ring-[#34312D]">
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
                            ? "✅ แจ้งแชท IG แล้ว"
                            : d.igDmStatus === "outside_24h"
                            ? "⚠️ แชท IG เกิน 24 ชม."
                            : "⚠️ ยังไม่ได้ส่งแชท IG"}
                        </span>
                      </div>
                    </div>

                    <span className="shrink-0 text-[10.5px] text-stone-400">
                      {formatThaiTime(d.shippedAt)}
                    </span>
                  </div>

                  {/* Quick Edit Tracking + Resend or Copy Message */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#F1EDE5] pt-2.5 dark:border-[#282623]">
                    <input
                      type="text"
                      value={trackingMap[d.entryId] ?? d.trackingNumber ?? ""}
                      onChange={(e) =>
                        setTrackingMap((prev) => ({ ...prev, [d.entryId]: e.target.value }))
                      }
                      placeholder="เพิ่ม/แก้เลข Tracking..."
                      className="min-w-[160px] flex-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleResendDispatchDm(d)}
                      className="inline-flex items-center gap-1 rounded-xl bg-pink-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-pink-700 disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      <span>{d.igDmSent ? "ส่งแชท IG อีกครั้ง" : "ลองส่งแชท IG"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyAndOpenIgChat(
                          `hist_open_${d.entryId}`,
                          d.igHandle,
                          d.messageText ||
                            buildLocalShippedMessage({
                              orderRef: d.orderRef,
                              itemCodes: d.itemCodes,
                              trackingNumber: trackingMap[d.entryId] ?? d.trackingNumber,
                              carrier: carrierMap[d.entryId] ?? d.carrier,
                              customBody: customDmBody,
                            })
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-2xs"
                    >
                      {copiedKey === `hist_open_${d.entryId}` ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span>ก๊อปแล้ว · เปิดแชท</span>
                        </>
                      ) : (
                        <>
                          <ExternalLink className="h-3 w-3" />
                          <span>{d.igHandle ? "ก๊อป + เปิดแชท IG" : "ก๊อปข้อความ"}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
