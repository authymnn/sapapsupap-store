"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  DownloadCloud,
  ExternalLink,
  Image as ImageIcon,
  Instagram,
  Loader2,
  MessageCircle,
  Pencil,
  Save,
  Search,
  Send,
  Truck,
  X,
  ZoomIn,
} from "lucide-react";
import type { ShippingBatchEntry } from "@/app/api/admin/shipping-batch/route";
import { getThumbUrl } from "@/lib/image-url";
import type { ShippingDispatchRecord } from "@/lib/web-orders";

export const SHOP_LINE_OPENCHAT_URL =
  "https://line.me/ti/g2/S7dUMvJhxJb4REdPgEg5Y2kVS_HOJSZqnhZm_g?utm_source=invitation&utm_medium=link_copy&utm_campaign=default";

export const DEFAULT_SHIPPED_TEMPLATE = `จัดส่งให้แล้วครับ📮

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

export interface DispatchFeedbackRow {
  entryId: string;
  customerName: string;
  igHandle?: string;
  igDisplayName?: string;
  itemCodes?: string[];
  trackingNumber?: string;
  sent: boolean;
  reason: string;
  messageText: string;
  error?: string;
}

function formatIgIdentity(igHandle?: string, igDisplayName?: string, fallbackName?: string): string {
  const h = (igHandle || "").trim().replace(/^@/, "");
  const dn = (igDisplayName || "").trim();
  if (h && dn && dn.toLowerCase() !== h.toLowerCase()) {
    return `@${h} (${dn})`;
  }
  if (h) return `@${h}`;
  return fallbackName || "ลูกค้า";
}

interface PhotoLightboxState {
  title: string;
  subtitle?: string;
  items: Array<{ label: string; imageUrl: string; downloadName?: string }>;
  activeIndex: number;
}

interface PreviewSheet {
  pageIndex: number;
  totalPages: number;
  caption: string;
  matchedCount: number;
  missingCodes: string[];
  dataUrl: string;
}

export interface ShippingQueueSyncSummary {
  readyToShipCount: number;
  igReadyToShipCount: number;
  webReadyToShipCount: number;
  dispatches: ShippingDispatchRecord[];
  lastIgSyncAt: string | null;
}

interface AdminShippingConfirmPanelProps {
  sourceFilter?: "ig_dm" | "web" | "all";
  refreshKey?: number;
  onDataSync?: (summary: ShippingQueueSyncSummary) => void;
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

function formatRelativeSync(iso: string | null): string {
  if (!iso) return "ยังไม่เคยดึงจาก IG";
  const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return "ซิงก์ IG เมื่อสักครู่";
  const min = Math.floor(sec / 60);
  if (min < 60) return `ซิงก์ IG ${min} นาทีที่แล้ว`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `ซิงก์ IG ${hr} ชม. ที่แล้ว`;
  return `ซิงก์ IG ${formatThaiTime(iso)}`;
}

function parseCodesInput(raw: string): string[] {
  return raw
    .split(/[,\s/]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length >= 2 && !s.includes("ดูรหัส"));
}

function rebuildPackingBlockWithCodes(entry: ShippingBatchEntry, codes: string[]): string {
  const codeLine = codes.length > 0 ? codes.join(", ") : "(ดูรหัสในแชท)";
  const lines = entry.packingBlock.split(/\r?\n/);
  const firstTrimmed = (lines[0] || "").trim();
  const hasOrderSeqHeader = /^\d+\.$/.test(firstTrimmed);
  const name = (entry.customerName || "").trim() || "ลูกค้า";
  const rawAddr = (entry.address || "").replace(/\s*\/\s*$/, "").trim();
  const postal = (entry.postalCode || "").trim();
  const addrLine = rawAddr
    ? postal && !rawAddr.includes(postal)
      ? `${rawAddr} ${postal}.`
      : `${rawAddr}.`
    : "(รอแอดมินเพิ่มที่อยู่จากแชท)";
  const phone = (entry.phone || "").trim();
  const contactLine = phone ? `${addrLine}  ${phone}` : addrLine;

  if (hasOrderSeqHeader) {
    return [firstTrimmed, "ที่อยู่จัดส่ง:", name, contactLine, "", codeLine].join("\n");
  }
  return [name, contactLine, "", codeLine].join("\n");
}

export function buildLocalShippedMessage(params: {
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

export function getIgDirectChatUrl(igHandle?: string): string | null {
  const clean = (igHandle || "").trim().replace(/^@/, "");
  if (!clean) return null;
  return `https://ig.me/m/${encodeURIComponent(clean)}`;
}

export async function copyTextReliable(text: string): Promise<boolean> {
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

export function AdminShippingConfirmPanel({
  sourceFilter = "all",
  refreshKey = 0,
  onDataSync,
}: AdminShippingConfirmPanelProps = {}) {
  const [hours, setHours] = useState(48);
  const [loading, setLoading] = useState(true);
  const [pullingIg, setPullingIg] = useState(false);
  const [autoSyncingBg, setAutoSyncingBg] = useState(false);
  const [lastIgSyncAt, setLastIgSyncAt] = useState<string | null>(null);

  const [entries, setEntries] = useState<ShippingBatchEntry[]>([]);
  const [dispatches, setDispatches] = useState<ShippingDispatchRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");

  // Per-entry editable states: tracking number, carrier, custom item codes
  const [trackingMap, setTrackingMap] = useState<Record<string, string>>({});
  const [carrierMap, setCarrierMap] = useState<Record<string, string>>({});
  const [codesOverrideMap, setCodesOverrideMap] = useState<Record<string, string>>({});
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
  const [savingCodeId, setSavingCodeId] = useState<string | null>(null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);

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
  const [dmModalOpen, setDmModalOpen] = useState(false);
  const [showSentInDmModal, setShowSentInDmModal] = useState(false);
  const [manualSentIds, setManualSentIds] = useState<Set<string>>(new Set());
  const [lightbox, setLightbox] = useState<PhotoLightboxState | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const autoSyncTriggeredRef = useRef(false);
  const onDataSyncRef = useRef(onDataSync);
  onDataSyncRef.current = onDataSync;

  const notifyParent = useCallback(
    (list: ShippingBatchEntry[], hist: ShippingDispatchRecord[], syncAt: string | null) => {
      if (!onDataSyncRef.current) return;
      const unshippedAll = list.filter((e) => !e.dispatch);
      onDataSyncRef.current({
        readyToShipCount: unshippedAll.length,
        igReadyToShipCount: unshippedAll.filter((e) => e.source === "ig_dm").length,
        webReadyToShipCount: unshippedAll.filter((e) => e.source === "web").length,
        dispatches: hist,
        lastIgSyncAt: syncAt,
      });
    },
    []
  );

  // Close lightbox / DM modal on Escape key
  useEffect(() => {
    if (!lightbox && !dmModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightbox) setLightbox(null);
        else if (dmModalOpen) setDmModalOpen(false);
      } else if (lightbox && lightbox.items.length > 1) {
        if (e.key === "ArrowRight") {
          setLightbox((prev) =>
            prev ? { ...prev, activeIndex: (prev.activeIndex + 1) % prev.items.length } : null
          );
        } else if (e.key === "ArrowLeft") {
          setLightbox((prev) =>
            prev
              ? {
                  ...prev,
                  activeIndex: (prev.activeIndex - 1 + prev.items.length) % prev.items.length,
                }
              : null
          );
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightbox, dmModalOpen]);

  const fetchQueue = useCallback(
    async (opts: { syncIg: boolean; hoursVal: number; silentBg?: boolean }) => {
      const { syncIg, hoursVal, silentBg } = opts;
      if (syncIg) {
        if (silentBg) setAutoSyncingBg(true);
        else setPullingIg(true);
      } else {
        setLoading(true);
      }
      if (!silentBg) setFeedback(null);

      try {
        const res = await fetch(
          `/api/admin/shipping-batch?hours=${hoursVal}&syncIg=${syncIg ? "1" : "0"}`,
          { cache: "no-store" }
        );
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          if (!silentBg) {
            setFeedback({ type: "err", text: data?.error || "โหลดรายการรอจัดส่งไม่สำเร็จ" });
          }
          return;
        }

        const list: ShippingBatchEntry[] = Array.isArray(data.entries) ? data.entries : [];
        const hist: ShippingDispatchRecord[] = Array.isArray(data.dispatches)
          ? data.dispatches
          : [];
        const syncAt: string | null = data.lastIgSyncAt ?? null;

        setEntries(list);
        setDispatches(hist);
        setLastIgSyncAt(syncAt);

        const unshipped = list.filter((e) => !e.dispatch);
        setSelectedIds((prev) => {
          if (prev.size === 0 || !silentBg) {
            return new Set(unshipped.map((e) => e.id));
          }
          // Preserve manual deselections during background auto-sync while auto-selecting brand new orders
          const next = new Set(prev);
          for (const e of unshipped) {
            next.add(e.id);
          }
          return next;
        });

        notifyParent(list, hist, syncAt);

        if (syncIg && !silentBg) {
          const igReady = unshipped.filter((e) => e.source === "ig_dm").length;
          const webReady = unshipped.filter((e) => e.source === "web").length;
          setFeedback({
            type: "ok",
            text: `ซิงก์ออเดอร์จาก IG ลงฐานข้อมูลแล้ว · รอจัดส่งทั้งหมด ${unshipped.length} รายการ (IG ${igReady} · เว็บ ${webReady})`,
          });
        }

        // 30-minute automatic background sync (matches product catalog sync!)
        if (!syncIg && data.needsAutoSync && !autoSyncTriggeredRef.current) {
          autoSyncTriggeredRef.current = true;
          void fetchQueue({ syncIg: true, hoursVal: 48, silentBg: true });
        }
      } catch {
        if (!silentBg) {
          setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
        }
      } finally {
        setLoading(false);
        setPullingIg(false);
        setAutoSyncingBg(false);
      }
    },
    [notifyParent]
  );

  // Instant fast load from Supabase on mount + whenever parent confirms web order or undoes shipment
  useEffect(() => {
    void fetchQueue({ syncIg: false, hoursVal: hours });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const getEffectiveCodes = useCallback(
    (entry: ShippingBatchEntry): string[] => {
      const ov = codesOverrideMap[entry.id];
      if (ov !== undefined) return parseCodesInput(ov);
      return entry.itemCodes;
    },
    [codesOverrideMap]
  );

  // Chronological oldest -> newest so #1, #2, #3 match printed shipping labels
  const unshippedEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = entries.filter(
      (e) => !e.dispatch && (sourceFilter === "all" || e.source === sourceFilter)
    );
    const ordered = [...list].reverse();
    if (!q) return ordered;
    return ordered.filter((e) => {
      const codes = getEffectiveCodes(e).join(" ");
      const hay = `${e.customerName} ${e.phone} ${e.igHandle || ""} ${e.orderRef} ${codes} ${e.address || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [entries, searchQuery, getEffectiveCodes, sourceFilter]);

  const selectedUnshipped = useMemo(
    () => unshippedEntries.filter((e) => selectedIds.has(e.id)),
    [unshippedEntries, selectedIds]
  );

  const numberedSelected = useMemo(
    () => selectedUnshipped.map((entry, idx) => ({ entry, orderNumber: idx + 1 })),
    [selectedUnshipped]
  );

  const compiledBatchText = useMemo(() => {
    return numberedSelected
      .map(({ entry, orderNumber }) => {
        const codes = getEffectiveCodes(entry);
        const rawBlock =
          codesOverrideMap[entry.id] !== undefined
            ? rebuildPackingBlockWithCodes(entry, codes)
            : entry.packingBlock;
        const cleanBlock = rawBlock
          .replace(/^\d+\.\s*\r?\n?/, "")
          .replace(/^ที่อยู่จัดส่ง\s*[:：]?\s*\r?\n?/, "")
          .trim();
        return `${orderNumber}.\nที่อยู่จัดส่ง:\n${cleanBlock}`;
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

  const persistManualSentInDb = useCallback(
    async (entryId: string, markManualSent: boolean) => {
      try {
        const res = await fetch("/api/admin/shipping-confirm", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entryIds: [entryId], markManualSent }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok && Array.isArray(data.dispatches) && data.dispatches[0]) {
          const saved: ShippingDispatchRecord = data.dispatches[0];
          setDispatches((prev) => {
            const next = prev.map((d) => (d.entryId === saved.entryId ? saved : d));
            notifyParent(entries, next, lastIgSyncAt);
            return next;
          });
        }
      } catch {
        // ignore network hiccup on background manual tick
      }
    },
    [entries, lastIgSyncAt, notifyParent]
  );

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
        text: "คัดลอกข้อความแจ้งจัดส่งแล้ว (เปิดแอป IG กดวางส่งลูกค้าได้เลยครับ)",
      });
    }
  };

  const handleSaveEditedCodes = async (entry: ShippingBatchEntry) => {
    const codes = getEffectiveCodes(entry);
    const updatedBlock = rebuildPackingBlockWithCodes(entry, codes);

    if (entry.source === "ig_dm") {
      setSavingCodeId(entry.id);
      try {
        const res = await fetch("/api/admin/shipping-batch", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: entry.id,
            itemCodes: codes,
            packingBlock: updatedBlock,
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok) {
          setEntries((prev) =>
            prev.map((e) =>
              e.id === entry.id
                ? {
                    ...e,
                    itemCodes: codes,
                    packingBlock: updatedBlock,
                    itemImages: { ...(e.itemImages || {}), ...(data.itemImages || {}) },
                  }
                : e
            )
          );
          setFeedback({ type: "ok", text: `บันทึกรหัสสินค้า (${codes.join(", ") || "ว่าง"}) ลงฐานข้อมูลแล้ว` });
        }
      } catch {
        // fallback local only
      } finally {
        setSavingCodeId(null);
      }
    }
    setEditingCodeId(null);
  };

  const handleDismissIgOrder = async (entry: ShippingBatchEntry) => {
    if (entry.source !== "ig_dm") return;
    setDismissingId(entry.id);
    try {
      const res = await fetch("/api/admin/shipping-batch", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: entry.id, dismissed: true }),
      });
      if (res.ok) {
        const nextEntries = entries.filter((e) => e.id !== entry.id);
        setEntries(nextEntries);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(entry.id);
          return next;
        });
        notifyParent(nextEntries, dispatches, lastIgSyncAt);
        setFeedback({
          type: "ok",
          text: `นำออเดอร์ของ ${entry.customerName} ออกจากคิวรอส่งแล้ว (เช่น ฝากถุงไว้ก่อน)`,
        });
      }
    } finally {
      setDismissingId(null);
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
    igDisplayName: entry.igDisplayName,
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
      const res = await fetch("/api/admin/shipping-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          previewPhotosOnly: true,
          title: `สรุปรอบจัดส่ง (${numberedSelected.length} ออเดอร์)`,
          orders: numberedSelected.map(({ entry, orderNumber }) =>
            buildOrderPayload(entry, orderNumber)
          ),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "สร้างตัวอย่างรูปสินค้าไม่สำเร็จ" });
        return;
      }
      const sheets: PreviewSheet[] = Array.isArray(data.sheets) ? data.sheets : [];
      setPreviewSheets(sheets);
      if (sheets.length === 0) {
        setFeedback({
          type: "err",
          text: "ยังไม่มีรหัสสินค้าในรายการที่เลือก — กด 'แก้รหัส' เพื่อใส่เลขล็อตก่อนนะครับ",
        });
      }
    } catch {
      setFeedback({ type: "err", text: "โหลดตัวอย่างรูปสินค้าไม่สำเร็จ" });
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSendSummaryToTelegram = async () => {
    if (numberedSelected.length === 0) return;
    setSendingTg(true);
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
        const codesById = new Map(
          numberedSelected.map(({ entry }) => [entry.id, getEffectiveCodes(entry)])
        );
        const enriched: DispatchFeedbackRow[] = data.dmResults.map((r: DispatchFeedbackRow) => ({
          ...r,
          itemCodes: r.itemCodes || codesById.get(r.entryId),
        }));
        setLastDmResults(enriched);
        setManualSentIds(new Set());
        if (enriched.some((r) => !r.sent)) {
          setShowSentInDmModal(false);
          setDmModalOpen(true);
        }
        await fetchQueue({ syncIg: false, hoursVal: hours });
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

      const codesById = new Map(targets.map(({ entry }) => [entry.id, getEffectiveCodes(entry)]));
      const rows: DispatchFeedbackRow[] = (Array.isArray(data.results) ? data.results : []).map(
        (r: DispatchFeedbackRow) => ({
          ...r,
          itemCodes: r.itemCodes || codesById.get(r.entryId),
        })
      );
      setLastDmResults(rows);
      setManualSentIds(new Set());
      if (rows.some((r) => !r.sent)) {
        setShowSentInDmModal(false);
        setDmModalOpen(true);
      }

      const dispatchMap = new Map<string, ShippingDispatchRecord>();
      for (const r of data.results || []) {
        if (r.dispatch) dispatchMap.set(r.entryId, r.dispatch);
      }

      const nextEntries = entries.map((e) =>
        dispatchMap.has(e.id) ? { ...e, dispatch: dispatchMap.get(e.id)! } : e
      );
      const nextDispatches = [...dispatches];
      for (const d of dispatchMap.values()) {
        const idx = nextDispatches.findIndex((x) => x.entryId === d.entryId);
        if (idx >= 0) nextDispatches[idx] = d;
        else nextDispatches.unshift(d);
      }

      setEntries(nextEntries);
      setDispatches(nextDispatches);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const t of targets) next.delete(t.entry.id);
        return next;
      });
      notifyParent(nextEntries, nextDispatches, lastIgSyncAt);

      setFeedback({
        type: "ok",
        text: `ยืนยันจัดส่งแล้ว ${data.total} ออเดอร์ (ย้ายไปแท็บ "ประวัติทั้งหมด" แล้ว) · แจ้งแชท IG สำเร็จ ${data.sentCount}/${data.total} ราย`,
      });
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
    } finally {
      setConfirmingSingleId(null);
      setConfirmingAll(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Minimal Unified Queue Control Card */}
      <div className="rounded-2xl border border-[#EAE4D9] bg-white p-3.5 dark:border-[#292723] dark:bg-[#191816]">
        {/* Row 1: Quiet Controls + Search */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {sourceFilter !== "web" && (
              <>
                <button
                  type="button"
                  disabled={pullingIg || autoSyncingBg}
                  onClick={() => void fetchQueue({ syncIg: true, hoursVal: hours })}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-stone-800 disabled:opacity-55 dark:bg-[#F3EFE8] dark:text-[#111110] dark:hover:bg-stone-200"
                >
                  {pullingIg || autoSyncingBg ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <DownloadCloud className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {pullingIg
                      ? "กำลังดึงแชท IG..."
                      : autoSyncingBg
                      ? "กำลังซิงก์..."
                      : "ดึงออเดอร์ IG"}
                  </span>
                </button>

                <select
                  aria-label="ช่วงเวลาย้อนหลังดึงแชท IG"
                  value={hours}
                  onChange={(e) => setHours(Number(e.target.value))}
                  className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-1.5 text-[11px] font-normal text-stone-600 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-300"
                >
                  {HOUR_OPTIONS.map((opt) => (
                    <option key={opt.hours} value={opt.hours}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <span className="text-[11px] font-normal text-stone-400 dark:text-stone-500">
                  {formatRelativeSync(lastIgSyncAt)}
                </span>
              </>
            )}
            {sourceFilter === "web" && (
              <span className="text-xs font-medium text-stone-500 dark:text-stone-400">
                ออเดอร์หน้าเว็บที่ยืนยันยอดแล้ว · รอแพ็คจัดส่ง ({unshippedEntries.length})
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 sm:w-52">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อ, เบอร์, @IG, รหัส..."
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] py-1.5 pr-2.5 pl-8 text-xs font-normal text-[#181715] placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:outline-none dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-100"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowTemplateEditor((v) => !v)}
              title="แก้ไขข้อความแจ้งจัดส่งให้ลูกค้า"
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-[11px] font-medium text-stone-600 hover:border-stone-400 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-300"
            >
              <MessageCircle className="h-3.5 w-3.5 text-stone-500" />
              <span className="hidden sm:inline">ข้อความแจ้ง</span>
              {showTemplateEditor ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          </div>
        </div>

        {/* Collapsible Customer DM Template Editor */}
        {showTemplateEditor && (
          <div className="mt-3 rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] p-3 dark:border-[#2C2A26] dark:bg-[#22201D]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-medium text-stone-700 dark:text-stone-200">
                ข้อความที่จะส่งเข้าแชท IG ลูกค้าเมื่อกดยืนยันจัดส่ง
              </p>
              <button
                type="button"
                onClick={() => setCustomDmBody(DEFAULT_SHIPPED_TEMPLATE)}
                className="text-[11px] font-normal text-stone-500 underline hover:text-[#181715] dark:text-stone-400"
              >
                คืนค่าเดิม
              </button>
            </div>
            <textarea
              rows={6}
              value={customDmBody}
              onChange={(e) => setCustomDmBody(e.target.value)}
              className="mt-2 w-full rounded-xl border border-[#E5DFD3] bg-white p-2.5 font-sans text-xs font-normal leading-relaxed text-[#181715] focus:border-stone-500 focus:outline-none dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
            />
          </div>
        )}

        {/* Row 2: Minimal Select + Bulk Actions (only when queue has orders) */}
        {unshippedEntries.length > 0 && (
          <div className="mt-3 space-y-2.5 border-t border-[#F1ECE3] pt-3 dark:border-[#262420]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const visibleIds = unshippedEntries.map((e) => e.id);
                    const allSelected = visibleIds.every((id) => selectedIds.has(id));
                    setSelectedIds((prev) => {
                      const next = new Set(prev);
                      if (allSelected) {
                        for (const id of visibleIds) next.delete(id);
                      } else {
                        for (const id of visibleIds) next.add(id);
                      }
                      return next;
                    });
                  }}
                  className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:border-stone-400 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                >
                  {unshippedEntries.every((e) => selectedIds.has(e.id))
                    ? "ล้างที่เลือก"
                    : `เลือกทั้งหมด (${unshippedEntries.length})`}
                </button>
                <span className="text-[11.5px] font-normal text-stone-500 dark:text-stone-400">
                  เลือกแล้ว <span className="font-semibold text-[#181715] dark:text-white">{numberedSelected.length}</span> แชท
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={numberedSelected.length === 0}
                  onClick={() => void handleCopy("batch_text", compiledBatchText)}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 disabled:opacity-40 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                >
                  {copiedKey === "batch_text" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span>ก๊อปแล้ว</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-stone-400" />
                      <span>ก๊อปที่อยู่</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={loadingPreview || numberedSelected.length === 0}
                  onClick={() => void handlePreviewPhotos()}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 disabled:opacity-40 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                >
                  {loadingPreview ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5 text-stone-400" />
                  )}
                  <span>รูปเสื้อ</span>
                </button>

                <button
                  type="button"
                  disabled={sendingTg || numberedSelected.length === 0}
                  onClick={() => void handleSendSummaryToTelegram()}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 disabled:opacity-40 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                >
                  {sendingTg ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  )}
                  <span>ส่งสรุป TG ({numberedSelected.length})</span>
                </button>

                <button
                  type="button"
                  disabled={confirmingAll || numberedSelected.length === 0}
                  onClick={() => void handleConfirmShipOrders(numberedSelected)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-700 disabled:opacity-45"
                >
                  {confirmingAll ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Truck className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {confirmingAll
                      ? "กำลังส่งแชทแจ้ง..."
                      : `ยืนยันจัดส่ง + แจ้งแชท IG (${numberedSelected.length})`}
                  </span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[11px] font-normal text-stone-500 dark:text-stone-400">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={includePhotosTg}
                  onChange={(e) => setIncludePhotosTg(e.target.checked)}
                  className="accent-stone-700"
                />
                <span>แนบรูปเสื้อเข้า TG</span>
              </label>

              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={notifyCustomersOnBatch}
                  onChange={(e) => setNotifyCustomersOnBatch(e.target.checked)}
                  className="accent-emerald-600"
                />
                <span>แจ้งแชทลูกค้าพร้อมตอนส่ง TG</span>
              </label>
            </div>
          </div>
        )}

        {feedback && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-normal ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
                : "border-rose-200 bg-rose-50/70 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
            }`}
          >
            {feedback.type === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* Meta-Blocked / Unnotified IG DM Summary Banner (re-opens checklist modal anytime) */}
      {lastDmResults.length > 0 && (() => {
        const failedRows = lastDmResults.filter((r) => !r.sent);
        const sentRows = lastDmResults.filter((r) => r.sent);
        const manualDoneCount = failedRows.filter((r) => manualSentIds.has(r.entryId)).length;
        return (
          <div
            className={`rounded-2xl border p-3.5 shadow-2xs ${
              failedRows.length > 0
                ? "border-amber-300 bg-amber-50/70 dark:border-amber-800/70 dark:bg-amber-950/30"
                : "border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/60 dark:bg-emerald-950/30"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  ผลการแจ้งเตือนแชท IG: อัตโนมัติ {sentRows.length}/{lastDmResults.length} ราย
                  {failedRows.length > 0 && (
                    <span className="ml-1.5 text-amber-800 dark:text-amber-300">
                      · ยังไม่ได้แจ้ง (ติดกฎ Meta) {failedRows.length} ราย
                      {manualDoneCount > 0 ? ` (กดส่งเองแล้ว ${manualDoneCount}/${failedRows.length})` : ""}
                    </span>
                  )}
                </p>
                {failedRows.length > 0 && (
                  <p className="mt-0.5 text-[11px] text-amber-900/90 dark:text-amber-200/80">
                    แชทที่ยังไม่แจ้ง:{" "}
                    {failedRows
                      .map((r) => formatIgIdentity(r.igHandle, r.igDisplayName, r.customerName))
                      .join(", ")}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {failedRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDmModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3 py-1.5 text-[11px] font-semibold text-white shadow-xs"
                  >
                    <Instagram className="h-3.5 w-3.5" />
                    <span>เปิดรายการที่ยังไม่แจ้ง ({failedRows.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLastDmResults([])}
                  className="rounded-lg px-2 py-1 text-[11px] font-medium text-stone-500 hover:bg-black/5 dark:text-stone-400"
                >
                  ซ่อน
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Packing Photo Sheet Preview (click to zoom full-screen) */}
      {previewSheets.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3.5 dark:border-amber-800/60 dark:bg-amber-950/20">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold text-amber-950 dark:text-amber-200">
              👕 แผ่นรูปตัวเสื้อ + เลขลำดับ &amp; เลขล็อต ({previewSheets.length} แผ่น)
            </p>
            <button
              type="button"
              onClick={() => setPreviewSheets([])}
              className="text-[11px] font-medium text-stone-500 hover:text-stone-800"
            >
              ปิดตัวอย่าง
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {previewSheets.map((sh, shIdx) => (
              <div
                key={sh.pageIndex}
                className="overflow-hidden rounded-xl border border-[#E6E0D5] bg-white p-2 dark:border-[#302D29] dark:bg-[#191816]"
              >
                <button
                  type="button"
                  onClick={() =>
                    setLightbox({
                      title: `แผ่นรูปสินค้าสำหรับแพ็ค (${sh.pageIndex}/${sh.totalPages})`,
                      subtitle: `พบรูป ${sh.matchedCount} ตัว`,
                      items: previewSheets.map((s) => ({
                        label: `แผ่น ${s.pageIndex}/${s.totalPages}`,
                        imageUrl: s.dataUrl,
                        downloadName: `packing-sheet-${s.pageIndex}.jpg`,
                      })),
                      activeIndex: shIdx,
                    })
                  }
                  className="group relative block w-full cursor-zoom-in overflow-hidden rounded-lg"
                >
                  <img
                    src={sh.dataUrl}
                    alt={`Packing Sheet ${sh.pageIndex}`}
                    className="w-full rounded-lg object-contain transition group-hover:brightness-95"
                  />
                  <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
                    <ZoomIn className="h-3 w-3" />
                    <span>แตะขยาย</span>
                  </span>
                </button>
                <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-stone-600 dark:text-stone-300">
                    แผ่น {sh.pageIndex}/{sh.totalPages} · พบรูป {sh.matchedCount} ตัว
                  </span>
                  <a
                    href={sh.dataUrl}
                    download={`packing-sheet-${sh.pageIndex}.jpg`}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#181715] px-2.5 py-1 font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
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

      {/* Queue List */}
      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-[#E6E0D5] bg-white py-12 text-xs font-semibold text-stone-500 dark:border-[#2C2A26] dark:bg-[#191816]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          กำลังโหลดคิวรอจัดส่งจากฐานข้อมูล...
        </div>
      ) : unshippedEntries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#DFD8CC] bg-white py-12 text-center dark:border-[#34312D] dark:bg-[#191816]">
          <Truck className="mx-auto h-8 w-8 text-stone-400" />
          <p className="mt-2 text-sm font-medium text-stone-700 dark:text-stone-200">
            {pullingIg || autoSyncingBg
              ? "กำลังดึงออเดอร์ล่าสุดจากแชท IG..."
              : "ไม่มีออเดอร์ค้างรอจัดส่ง 🎉"}
          </p>
          <p className="mt-1 px-4 text-xs text-stone-500 dark:text-stone-400">
            ออเดอร์ที่ยืนยันยอดแล้วจากหน้าเว็บและแชท IG จะถูกรวมเก็บไว้ที่นี่อัตโนมัติ (ซิงก์ IG ทุก 30 นาที หรือกดปุ่มด้านบนเพื่อดึงทันที)
          </p>
        </div>
      ) : (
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
                className={`rounded-2xl border bg-white p-3.5 transition dark:bg-[#191816] ${
                  checked
                    ? "border-stone-300 dark:border-stone-700"
                    : "border-[#ECE7DD] opacity-70 dark:border-[#262420]"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex flex-col items-center gap-1.5 pt-0.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(entry.id)}
                      className="h-4 w-4 cursor-pointer accent-emerald-600"
                    />
                    {seqNum !== null && (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-md bg-stone-100 px-1 font-mono text-[11px] font-medium text-stone-600 dark:bg-[#262420] dark:text-stone-300">
                        {seqNum}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    {/* Top Row: Name, Phone, Time, Dismiss */}
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {entry.source === "web" && (
                          <span className="rounded-md bg-stone-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-stone-600 dark:bg-[#262420] dark:text-stone-300">
                            {entry.orderRef}
                          </span>
                        )}
                        {entry.igHandle ? (
                          <span className="text-[13px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
                            @{entry.igHandle}
                            {entry.igDisplayName &&
                            entry.igDisplayName.toLowerCase() !== entry.igHandle.toLowerCase() ? (
                              <span className="font-normal text-stone-500 dark:text-stone-400">
                                {" "}({entry.igDisplayName})
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span className="text-[13px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
                            {entry.customerName}
                          </span>
                        )}
                        <span className="font-mono text-[11px] font-normal text-stone-500 dark:text-stone-400">
                          {entry.phone}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-normal text-stone-400">
                          {formatThaiTime(entry.confirmedAt)}
                        </span>
                        {entry.source === "ig_dm" && (
                          <button
                            type="button"
                            disabled={dismissingId === entry.id}
                            onClick={() => void handleDismissIgOrder(entry)}
                            title="นำออกจากคิวรอส่ง (เช่น ลูกค้าฝากถุงไว้ก่อน)"
                            className="inline-flex items-center gap-0.5 rounded-lg px-1.5 py-0.5 text-[11px] font-normal text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-[#262421] dark:hover:text-stone-200"
                          >
                            <Archive className="h-3 w-3" />
                            <span>ฝากถุง</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Item Codes + Clickable Zoomable Thumbnails + Persistent Code Edit */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {codes.length > 0 ? (
                        codes.map((code) => {
                          const imgUrl = entry.itemImages?.[code];
                          const galleryItems = codes
                            .filter((c) => Boolean(entry.itemImages?.[c]))
                            .map((c) => ({
                              label: c,
                              imageUrl: entry.itemImages![c],
                            }));
                          const galleryIdx = galleryItems.findIndex((g) => g.label === code);

                          if (imgUrl) {
                            return (
                              <button
                                key={code}
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    title: `${seqNum ? `#${seqNum} · ` : ""}${entry.customerName}`,
                                    subtitle: entry.igHandle ? `@${entry.igHandle}` : entry.phone,
                                    items:
                                      galleryItems.length > 0
                                        ? galleryItems
                                        : [{ label: code, imageUrl: imgUrl }],
                                    activeIndex: Math.max(0, galleryIdx),
                                  })
                                }
                                title="แตะเพื่อขยายดูรูปสินค้าใหญ่"
                                className="group inline-flex cursor-zoom-in items-center gap-1.5 rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] py-0.5 pr-2.5 pl-0.5 text-xs font-medium text-[#181715] transition hover:border-stone-400 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                              >
                                <span className="relative h-7 w-7 overflow-hidden rounded-lg">
                                  <img
                                    src={getThumbUrl(imgUrl, 360)}
                                    alt={code}
                                    referrerPolicy="no-referrer"
                                    className="h-full w-full object-cover transition group-hover:scale-105"
                                  />
                                </span>
                                <span className="font-mono text-[11.5px]">{code}</span>
                              </button>
                            );
                          }

                          return (
                            <span
                              key={code}
                              className="inline-flex items-center rounded-lg border border-[#EAE4D9] bg-[#FAF8F4] px-2 py-1 font-mono text-[11.5px] font-medium text-[#181715] dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                            >
                              {code}
                            </span>
                          );
                        })
                      ) : (
                        <span className="rounded-lg bg-amber-50/70 px-2 py-0.5 text-[11px] font-normal text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                          ไม่พบรหัสล็อต — กดแก้รหัสเพื่อเพิ่ม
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
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-normal text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-[#262421] dark:hover:text-stone-200"
                      >
                        <Pencil className="h-3 w-3" />
                        <span>{isEditingCode ? "ปิด" : "แก้รหัส"}</span>
                      </button>
                    </div>

                    {isEditingCode && (
                      <div className="flex items-center gap-1.5">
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
                          className="min-w-0 flex-1 rounded-xl border border-stone-400 bg-[#FAF8F4] px-3 py-1.5 font-mono text-xs font-normal text-[#181715] focus:outline-none dark:border-stone-500 dark:bg-[#22201D] dark:text-stone-100"
                        />
                        <button
                          type="button"
                          disabled={savingCodeId === entry.id}
                          onClick={() => void handleSaveEditedCodes(entry)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#181715] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110]"
                        >
                          {savingCodeId === entry.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Save className="h-3.5 w-3.5" />
                          )}
                          <span>บันทึก</span>
                        </button>
                      </div>
                    )}

                    {/* Calm Address Line (with recipient shipping name!) */}
                    <p className="text-xs font-normal leading-relaxed text-stone-500 dark:text-stone-400">
                      {entry.igHandle && entry.customerName ? (
                        <span className="font-medium text-stone-700 dark:text-stone-300">
                          {entry.customerName} ·{" "}
                        </span>
                      ) : null}
                      {entry.address}
                      {entry.postalCode && !entry.address?.includes(entry.postalCode)
                        ? ` ${entry.postalCode}`
                        : ""}
                    </p>

                    {/* Clean Minimal Footer: Tracking + Confirm Ship + Copy & Open IG */}
                    <div className="flex flex-col gap-1.5 pt-1 sm:flex-row sm:items-center">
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
                          placeholder="เลข Tracking (ไม่บังคับ)"
                          className="min-w-0 flex-1 rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] px-2.5 py-1.5 font-mono text-xs font-normal text-[#181715] placeholder:font-sans placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:outline-none dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-100"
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
                          className="rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] px-2 py-1.5 text-[11px] font-normal text-stone-600 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-300"
                        >
                          <option value="">ขนส่ง</option>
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
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50 sm:flex-none"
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
                            handleCopyAndOpenIgChat(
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
                          className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 transition hover:border-stone-400 dark:border-[#302D29] dark:bg-[#22201D] dark:text-stone-200"
                        >
                          {copiedKey === `card_open_${entry.id}` ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              <span>ก๊อปแล้ว</span>
                            </>
                          ) : (
                            <>
                              <ExternalLink className="h-3.5 w-3.5 text-stone-400" />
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
      )}

      {/* ==================== LIGHTBOX POP-UP: ZOOM GARMENT / PACKING SHEET PHOTO ==================== */}
      {lightbox && lightbox.items[lightbox.activeIndex] && (() => {
        const current = lightbox.items[lightbox.activeIndex];
        const imgSrc = current.imageUrl.startsWith("data:")
          ? current.imageUrl
          : getThumbUrl(current.imageUrl, 540);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-xs sm:p-5"
            onClick={() => setLightbox(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-[#181715] text-white shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-emerald-600 px-2 py-0.5 font-mono text-xs font-semibold text-white">
                      {current.label}
                    </span>
                    <span className="truncate text-xs font-medium text-white/95">
                      {lightbox.title}
                    </span>
                  </div>
                  {lightbox.subtitle && (
                    <p className="mt-0.5 truncate text-[11px] text-white/60">
                      {lightbox.subtitle}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {current.downloadName && (
                    <a
                      href={current.imageUrl}
                      download={current.downloadName}
                      className="inline-flex items-center gap-1 rounded-xl bg-white/15 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/25"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>บันทึก</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setLightbox(null)}
                    aria-label="ปิดรูปขยาย"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black/50 p-2">
                <img
                  src={imgSrc}
                  alt={current.label}
                  referrerPolicy="no-referrer"
                  className="max-h-[68vh] w-full rounded-xl object-contain"
                />

                {lightbox.items.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label="รูปก่อนหน้า"
                      onClick={() =>
                        setLightbox((prev) =>
                          prev
                            ? {
                                ...prev,
                                activeIndex:
                                  (prev.activeIndex - 1 + prev.items.length) % prev.items.length,
                              }
                            : null
                        )
                      }
                      className="absolute top-1/2 left-3 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white shadow-lg hover:bg-black/85"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      aria-label="รูปถัดไป"
                      onClick={() =>
                        setLightbox((prev) =>
                          prev
                            ? { ...prev, activeIndex: (prev.activeIndex + 1) % prev.items.length }
                            : null
                        )
                      }
                      className="absolute top-1/2 right-3 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white shadow-lg hover:bg-black/85"
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  </>
                )}
              </div>

              {lightbox.items.length > 1 && (
                <div className="flex flex-wrap items-center justify-center gap-1.5 border-t border-white/10 px-3 py-2.5">
                  {lightbox.items.map((it, idx) => (
                    <button
                      key={`${it.label}_${idx}`}
                      type="button"
                      onClick={() =>
                        setLightbox((prev) => (prev ? { ...prev, activeIndex: idx } : null))
                      }
                      className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                        idx === lightbox.activeIndex
                          ? "bg-emerald-500 text-white"
                          : "bg-white/10 text-white/75 hover:bg-white/20"
                      }`}
                    >
                      {it.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ==================== MODAL: META-BLOCKED / UNNOTIFIED IG DM CHECKLIST ==================== */}
      {dmModalOpen && lastDmResults.length > 0 && (() => {
        const failedRows = lastDmResults.filter((r) => !r.sent);
        const sentRows = lastDmResults.filter((r) => r.sent);
        const manualDoneCount = failedRows.filter((r) => manualSentIds.has(r.entryId)).length;

        return (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-xs sm:items-center sm:p-4"
            onClick={() => setDmModalOpen(false)}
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
                    <h3 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                      แชทที่ยังไม่ได้แจ้งลูกค้า ({failedRows.length} ราย)
                    </h3>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400">
                      ติดระบบจำกัด 24 ชม. ของ Meta — กดปุ่มด้านล่างเพื่อก๊อปข้อความแล้วพาเข้าแชทลูกค้ารายนั้นได้เลย
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDmModalOpen(false)}
                  aria-label="ปิดหน้าต่าง"
                  className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-200/70 hover:text-stone-700 dark:hover:bg-[#262421]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1EDE5] px-4 py-2.5 text-xs dark:border-[#282623]">
                <div className="flex flex-wrap items-center gap-1.5 font-medium">
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    ✅ แจ้งอัตโนมัติแล้ว {sentRows.length} ราย
                  </span>
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                    ⚠️ ต้องกดส่งเอง {failedRows.length} ราย
                  </span>
                </div>
                {failedRows.length > 0 && (
                  <span className="text-[11px] font-semibold text-pink-700 dark:text-pink-400">
                    ส่งเองแล้ว {manualDoneCount}/{failedRows.length} ราย
                  </span>
                )}
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
                {failedRows.map((r, idx) => {
                  const isDone = manualSentIds.has(r.entryId);
                  return (
                    <div
                      key={r.entryId}
                      className={`rounded-2xl border p-3 transition ${
                        isDone
                          ? "border-emerald-300 bg-emerald-50/50 dark:border-emerald-800/60 dark:bg-emerald-950/25"
                          : "border-amber-200 bg-amber-50/40 dark:border-amber-800/60 dark:bg-amber-950/20"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="flex h-5 min-w-5 items-center justify-center rounded-md bg-[#181715] px-1 text-[10px] font-semibold text-white dark:bg-[#F3EFE8] dark:text-[#111110]">
                              {idx + 1}
                            </span>
                            <span className="font-semibold text-[#181715] dark:text-white">
                              {formatIgIdentity(r.igHandle, r.igDisplayName, r.customerName)}
                            </span>
                            {r.itemCodes && r.itemCodes.length > 0 && (
                              <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#233754] ring-1 ring-[#E2DCD1] dark:bg-[#191816] dark:text-[#D5C5B2] dark:ring-[#34312D]">
                                {r.itemCodes.join(", ")}
                              </span>
                            )}
                            {r.trackingNumber && (
                              <span className="rounded bg-sky-50 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-sky-900 dark:bg-sky-950/50 dark:text-sky-300">
                                📦 {r.trackingNumber}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] font-semibold text-amber-900 dark:text-amber-300">
                            {r.reason === "outside_24h"
                              ? "สาเหตุ: ลูกค้าทักเกิน 24 ชม. (Meta บล็อกการส่งอัตโนมัติ)"
                              : "สาเหตุ: ยังไม่พบห้องแชท IG ในระบบ"}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            const nextDone = !isDone;
                            setManualSentIds((prev) => {
                              const next = new Set(prev);
                              if (nextDone) next.add(r.entryId);
                              else next.delete(r.entryId);
                              return next;
                            });
                            void persistManualSentInDb(r.entryId, nextDone);
                          }}
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition ${
                            isDone
                              ? "bg-emerald-600 text-white"
                              : "bg-white text-stone-500 ring-1 ring-stone-300 dark:bg-[#22201D] dark:text-stone-300 dark:ring-[#34312D]"
                          }`}
                        >
                          {isDone ? "✓ แจ้งแล้ว" : "ยังไม่ส่ง"}
                        </button>
                      </div>

                      <pre className="mt-2 max-h-24 overflow-y-auto rounded-xl border border-[#E6E0D5] bg-white p-2 font-sans text-[11px] leading-snug whitespace-pre-wrap text-stone-700 dark:border-[#302D29] dark:bg-[#191816] dark:text-stone-300">
                        {r.messageText}
                      </pre>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setManualSentIds((prev) => new Set(prev).add(r.entryId));
                            void persistManualSentInDb(r.entryId, true);
                            handleCopyAndOpenIgChat(
                              `modal_open_${r.entryId}`,
                              r.igHandle,
                              r.messageText
                            );
                          }}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3 py-2 text-xs font-semibold text-white shadow-xs transition hover:brightness-105"
                        >
                          {copiedKey === `modal_open_${r.entryId}` ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              <span>ก๊อปแล้ว · กำลังเปิดแชท IG</span>
                            </>
                          ) : (
                            <>
                              <Instagram className="h-3.5 w-3.5" />
                              <span>
                                {r.igHandle
                                  ? `ก๊อปข้อความ + ไปแชท @${r.igHandle}`
                                  : "ก๊อปข้อความ (ไปวางในแชท IG)"}
                              </span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleCopy(`modal_copy_${r.entryId}`, r.messageText)}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-white px-2.5 py-2 text-[11px] font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                        >
                          {copiedKey === `modal_copy_${r.entryId}` ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              <span>ก๊อปแล้ว</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>ก๊อปอย่างเดียว</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}

                {sentRows.length > 0 && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-2.5 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                    <button
                      type="button"
                      onClick={() => setShowSentInDmModal((v) => !v)}
                      className="flex w-full items-center justify-between text-xs font-medium text-emerald-900 dark:text-emerald-300"
                    >
                      <span>✅ แชทที่ส่งแจ้งลูกค้าอัตโนมัติเรียบร้อยแล้ว ({sentRows.length} ราย)</span>
                      {showSentInDmModal ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>
                    {showSentInDmModal && (
                      <div className="mt-2 space-y-1 text-[11px] text-emerald-800 dark:text-emerald-200">
                        {sentRows.map((s) => (
                          <div key={s.entryId} className="flex items-center justify-between gap-2">
                            <span>
                              • <strong>{s.customerName}</strong>{" "}
                              {s.igHandle ? `(@${s.igHandle})` : ""}
                            </span>
                            {s.itemCodes && s.itemCodes.length > 0 && (
                              <span className="font-mono text-[10px] opacity-80">
                                {s.itemCodes.join(", ")}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#ECE6DC] bg-[#FAF8F4] px-4 py-3 dark:border-[#282623] dark:bg-[#161513]">
                <button
                  type="button"
                  onClick={() => setDmModalOpen(false)}
                  className="rounded-xl bg-[#181715] px-4 py-2 text-xs font-semibold text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
