"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  Instagram,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Store,
  X,
} from "lucide-react";
import { MAIN_COLOR_FILTER_OPTIONS, STATUS_LABELS } from "@/lib/constants";
import { getThumbUrl } from "@/lib/image-url";
import type { ProductRecord } from "@/lib/types";

interface VisualAnalysis {
  group: string;
  subCategory: string;
  primaryColor: string;
  secondaryColors: string[];
  sleeveLength: string | null;
  pantsLength: string | null;
  bagCarryType: string | null;
  pattern: string;
  brandOrText: string | null;
  keywords: string[];
  summaryTh: string;
}

interface VisualMatch {
  product: ProductRecord;
  confidence: number;
  reasonTh: string;
  stage: "vision_reranked" | "attribute_scored";
}

interface AdminVisualSearchPanelProps {
  onProductSoldInStore?: (product: ProductRecord) => void;
}

export function AdminVisualSearchPanel({
  onProductSoldInStore,
}: AdminVisualSearchPanelProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);

  const [hintGroup, setHintGroup] = useState<string>("all");
  const [hintColor, setHintColor] = useState<string>("all");
  const [hintQuery, setHintQuery] = useState<string>("");

  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<VisualAnalysis | null>(null);
  const [matches, setMatches] = useState<VisualMatch[]>([]);
  const [scanMeta, setScanMeta] = useState<{
    totalUnsoldScanned: number;
    elapsedMs: number;
    engine: string;
  } | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<VisualMatch | null>(null);
  const [sellNote, setSellNote] = useState("");
  const [sellingId, setSellingId] = useState<string | null>(null);
  const [soldSuccessMap, setSoldSuccessMap] = useState<
    Record<string, { igPosted: boolean; tgSent: boolean }>
  >({});

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const runSearch = async (
    fileToSearch: File,
    overrides?: { group?: string; color?: string; query?: string }
  ) => {
    setSearching(true);
    setError(null);
    setAnalysis(null);
    setMatches([]);
    setScanMeta(null);

    try {
      const fd = new FormData();
      fd.append("photo", fileToSearch);
      const g = overrides?.group ?? hintGroup;
      const c = overrides?.color ?? hintColor;
      const q = overrides?.query ?? hintQuery;
      if (g && g !== "all") fd.append("group", g);
      if (c && c !== "all") fd.append("color", c);
      if (q.trim()) fd.append("query", q.trim());

      const res = await fetch("/api/admin/visual-search", {
        method: "POST",
        body: fd,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || "ค้นหาสินค้าไม่สำเร็จ กรุณาลองถ่ายรูปใหม่ครับ");
        return;
      }

      setAnalysis(data.analysis || null);
      setMatches(Array.isArray(data.matches) ? data.matches : []);
      setScanMeta({
        totalUnsoldScanned: Number(data.totalUnsoldScanned) || 0,
        elapsedMs: Number(data.elapsedMs) || 0,
        engine: String(data.engine || ""),
      });
    } catch {
      setError("เชื่อมต่อระบบค้นหาไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSearching(false);
    }
  };

  const handleFilePicked = (file: File | null) => {
    if (!file) return;
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    const url = URL.createObjectURL(file);
    setPhotoFile(file);
    setPhotoPreviewUrl(url);
    void runSearch(file);
  };

  const handleReset = () => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setAnalysis(null);
    setMatches([]);
    setScanMeta(null);
    setError(null);
    setHintGroup("all");
    setHintColor("all");
    setHintQuery("");
    if (cameraInputRef.current) cameraInputRef.current.value = "";
    if (galleryInputRef.current) galleryInputRef.current.value = "";
  };

  const handleConfirmInStoreSell = async () => {
    if (!confirmTarget) return;
    const product = confirmTarget.product;
    setSellingId(product.id);
    setError(null);

    try {
      const res = await fetch("/api/admin/in-store-sell", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: product.id,
          note: sellNote.trim() || undefined,
          syncIgComment: true,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || "ไม่สามารถปิดการขายได้ กรุณาลองใหม่");
        return;
      }

      const igPosted = Boolean(
        data.igCommentResult?.ok && data.igCommentResult?.action === "posted_sold"
      );
      setSoldSuccessMap((prev) => ({
        ...prev,
        [product.id]: { igPosted, tgSent: Boolean(data.telegramSent) },
      }));

      setMatches((prev) =>
        prev.map((m) =>
          m.product.id === product.id && data.product
            ? { ...m, product: data.product }
            : m
        )
      );

      if (data.product && onProductSoldInStore) {
        onProductSoldInStore(data.product as ProductRecord);
      }

      setConfirmTarget(null);
      setSellNote("");
    } catch {
      setError("เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSellingId(null);
    }
  };

  return (
    <section className="space-y-4">
      {/* Hero Upload Card */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#181715] to-[#233754] text-white shadow-xs">
              <Store className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                สแกนรูปสินค้าขายหน้าร้าน (ตัดสต็อกเว็บ + IG อัตโนมัติ)
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                ถ่ายรูปสินค้าที่ลูกค้าหยิบหน้าร้าน → AI เทียบรูปกับสต็อกตัวว่างทั้งหมด → กดยืนยันเพื่อปิดขายบนเว็บและเม้นต์ 🤖 ❌SOLD❌ บน IG ทันที
              </p>
            </div>
          </div>

          {photoFile && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-1.5 text-xs font-bold text-stone-700 hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>ถ่ายตัวใหม่</span>
            </button>
          )}
        </div>

        {/* Hidden Native Camera + Gallery File Inputs */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null)}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null)}
        />

        {/* Primary Capture Buttons */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={searching}
            onClick={() => cameraInputRef.current?.click()}
            className="flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-[#181715] px-4 py-4 text-white shadow-sm transition hover:bg-stone-800 active:scale-[0.98] disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110]"
          >
            <Camera className="h-6 w-6" />
            <span className="text-xs font-extrabold sm:text-sm">ถ่ายรูปสินค้า</span>
            <span className="text-[10px] opacity-75">เปิดกล้องมือถือทันที</span>
          </button>

          <button
            type="button"
            disabled={searching}
            onClick={() => galleryInputRef.current?.click()}
            className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-[#D8D0C3] bg-[#FAF8F4] px-4 py-4 text-[#181715] transition hover:border-[#181715] active:scale-[0.98] disabled:opacity-50 dark:border-[#3A3733] dark:bg-[#22201D] dark:text-stone-100"
          >
            <ImagePlus className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            <span className="text-xs font-extrabold sm:text-sm">เลือกรูปจากคลัง</span>
            <span className="text-[10px] text-stone-500 dark:text-stone-400">รองรับ JPG / PNG / HEIC</span>
          </button>
        </div>

        {/* Optional Quick Hints to narrow search further if needed */}
        <div className="mt-3.5 rounded-xl border border-[#ECE6DC] bg-[#FAF8F4] p-3 dark:border-[#2E2B27] dark:bg-[#22201D]">
          <p className="mb-2 text-[11px] font-bold text-stone-500 dark:text-stone-400">
            ตัวช่วยกรองเพิ่มเติม (ไม่บังคับ — ปล่อยว่างไว้ AI จะเดาจากรูปเอง)
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <select
              aria-label="ช่วยระบุหมวด"
              value={hintGroup}
              onChange={(e) => setHintGroup(e.target.value)}
              className="rounded-xl border border-[#DFD8CC] bg-white px-2.5 py-2 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
            >
              <option value="all">หมวด: ให้ AI ดูเอง</option>
              <option value="shirt">เสื้อ</option>
              <option value="pants">กางเกง</option>
              <option value="bag">กระเป๋า</option>
              <option value="hat">หมวก</option>
            </select>

            <select
              aria-label="ช่วยระบุสี"
              value={hintColor}
              onChange={(e) => setHintColor(e.target.value)}
              className="rounded-xl border border-[#DFD8CC] bg-white px-2.5 py-2 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
            >
              <option value="all">สี: ให้ AI ดูเอง</option>
              {MAIN_COLOR_FILTER_OPTIONS.filter((c) => c.id !== "อื่นๆ").map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={hintQuery}
              onChange={(e) => setHintQuery(e.target.value)}
              placeholder="คำใบ้ เช่น แบรนด์, ลายสก๊อต, L239..."
              className="col-span-2 rounded-xl border border-[#DFD8CC] bg-white px-3 py-2 text-xs text-[#181715] placeholder:text-stone-400 focus:border-[#181715] focus:outline-none sm:col-span-1 dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
            />

            <button
              type="button"
              disabled={!photoFile || searching}
              onClick={() => photoFile && void runSearch(photoFile)}
              className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-45 sm:col-span-1"
            >
              <Search className="h-3.5 w-3.5" />
              <span>ค้นหาใหม่ด้วยตัวช่วย</span>
            </button>
          </div>
        </div>
      </div>

      {/* Error Alert */}
      {error && (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Uploaded Photo + AI Analysis Summary */}
      {photoPreviewUrl && (
        <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs sm:p-4 dark:border-[#2C2A26] dark:bg-[#191816]">
          <div className="flex items-start gap-3.5">
            <img
              src={photoPreviewUrl}
              alt="รูปสินค้าหน้าร้าน"
              className="h-24 w-20 shrink-0 rounded-xl border border-[#E2DCD1] object-cover sm:h-28 sm:w-24 dark:border-[#34312D]"
            />
            <div className="min-w-0 flex-1">
              {searching ? (
                <div className="space-y-2 py-2">
                  <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>AI กำลังวิเคราะห์รูปและเทียบกับสต็อกทั้งหมด...</span>
                  </div>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    ขั้นที่ 1 อ่านประเภท สี ลวดลาย ป้ายแบรนด์ → ขั้นที่ 2 เทียบรูปจริงกับสินค้าที่ยังว่างในร้าน (ประมาณ 4–7 วินาที)
                  </p>
                </div>
              ) : analysis ? (
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-extrabold text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-800/60">
                      <Sparkles className="h-3 w-3" />
                      AI อ่านภาพได้
                    </span>
                    {scanMeta && (
                      <span className="text-[10.5px] text-stone-400 dark:text-stone-500">
                        สแกนสต็อกตัวว่าง {scanMeta.totalUnsoldScanned.toLocaleString()} ชิ้น · {(scanMeta.elapsedMs / 1000).toFixed(1)} วิ
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs font-bold text-[#181715] sm:text-sm dark:text-[#F5F2EB]">
                    {analysis.summaryTh}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1 text-[10.5px] font-semibold">
                    <span className="rounded-lg bg-[#FAF8F4] px-2 py-0.5 text-stone-700 ring-1 ring-[#E6E0D5] dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#322F2B]">
                      {analysis.subCategory}
                    </span>
                    <span className="rounded-lg bg-[#FAF8F4] px-2 py-0.5 text-stone-700 ring-1 ring-[#E6E0D5] dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#322F2B]">
                      สี{analysis.primaryColor}
                    </span>
                    {analysis.sleeveLength && (
                      <span className="rounded-lg bg-[#FAF8F4] px-2 py-0.5 text-stone-700 ring-1 ring-[#E6E0D5] dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#322F2B]">
                        {analysis.sleeveLength}
                      </span>
                    )}
                    {analysis.pantsLength && (
                      <span className="rounded-lg bg-[#FAF8F4] px-2 py-0.5 text-stone-700 ring-1 ring-[#E6E0D5] dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#322F2B]">
                        {analysis.pantsLength}
                      </span>
                    )}
                    {analysis.bagCarryType && (
                      <span className="rounded-lg bg-[#FAF8F4] px-2 py-0.5 text-stone-700 ring-1 ring-[#E6E0D5] dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#322F2B]">
                        {analysis.bagCarryType}
                      </span>
                    )}
                    {analysis.pattern && (
                      <span className="rounded-lg bg-[#FAF8F4] px-2 py-0.5 text-stone-700 ring-1 ring-[#E6E0D5] dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#322F2B]">
                        {analysis.pattern}
                      </span>
                    )}
                    {analysis.brandOrText && (
                      <span className="rounded-lg bg-sky-50 px-2 py-0.5 font-bold text-sky-800 ring-1 ring-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:ring-sky-800/60">
                        ป้าย/แบรนด์: {analysis.brandOrText}
                      </span>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Ranked Visual Matches */}
      {!searching && matches.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-extrabold text-[#181715] sm:text-sm dark:text-[#F5F2EB]">
              สินค้าที่ใกล้เคียงที่สุด ({matches.length} อันดับ) — แตะเลือกตัวที่ตรงเพื่อปิดการขาย
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {matches.map((match, idx) => {
              const p = match.product;
              const isSold = p.status === "sold" || Boolean(soldSuccessMap[p.id]);
              const soldInfo = soldSuccessMap[p.id];
              const st = STATUS_LABELS[p.status];

              return (
                <div
                  key={p.id}
                  className={`rounded-2xl border bg-white p-3.5 shadow-2xs transition dark:bg-[#191816] ${
                    idx === 0 && !isSold
                      ? "border-emerald-400 ring-2 ring-emerald-500/20 dark:border-emerald-600"
                      : isSold
                      ? "border-emerald-300 bg-emerald-50/40 dark:border-emerald-800/70 dark:bg-emerald-950/20"
                      : "border-[#E6E0D5] dark:border-[#2C2A26]"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="relative shrink-0">
                      <img
                        src={getThumbUrl(p.imageUrl, 360, p.igPostId)}
                        alt={p.code}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (img.dataset.fb) return;
                          img.dataset.fb = "1";
                          img.src = p.imageUrl;
                        }}
                        className="h-28 w-22 rounded-xl border border-[#E6E0D5] bg-[#F4F1EB] object-cover dark:border-[#302D29] dark:bg-[#24221F]"
                      />
                      <span
                        className={`absolute -top-2 -left-2 flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 font-display text-[11px] font-extrabold text-white shadow-xs ${
                          idx === 0 ? "bg-emerald-600" : "bg-[#181715]"
                        }`}
                      >
                        #{idx + 1}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-lg bg-[#233754] px-2 py-0.5 font-display text-xs font-extrabold text-white">
                          {p.code}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 font-display text-[10.5px] font-extrabold ${
                            match.confidence >= 85
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : match.confidence >= 65
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                              : "bg-stone-100 text-stone-700 dark:bg-[#262421] dark:text-stone-300"
                          }`}
                        >
                          เหมือน {match.confidence}%
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${st.badgeClass}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`} />
                          {st.label}
                        </span>
                      </div>

                      <h4 className="mt-1 line-clamp-2 text-xs font-bold text-[#181715] sm:text-sm dark:text-[#F5F2EB]">
                        {p.title}
                      </h4>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-stone-600 dark:text-stone-400">
                        <span>{p.size}</span>
                        <span>สี{p.color}</span>
                        <span className="font-display font-extrabold text-[#181715] dark:text-white">
                          {p.price ? `฿${p.price.toLocaleString()}` : "-"}
                        </span>
                      </div>

                      <p className="mt-1.5 rounded-lg bg-[#FAF8F4] px-2 py-1 text-[11px] leading-snug text-stone-600 dark:bg-[#22201D] dark:text-stone-300">
                        💡 {match.reasonTh}
                      </p>
                    </div>
                  </div>

                  {/* Card Footer Action Row */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1EDE5] pt-2.5 dark:border-[#282623]">
                    <a
                      href={p.igPermalink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-[11px] font-bold text-stone-700 hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-200"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>ดูโพสต์ IG</span>
                    </a>

                    {isSold ? (
                      <div className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white">
                        <CheckCircle2 className="h-4 w-4" />
                        <span>
                          {soldInfo
                            ? soldInfo.igPosted
                              ? "ปิดขายแล้ว (เว็บ + 🤖 IG + TG)"
                              : "ปิดขายบนเว็บแล้ว"
                            : "ขายแล้ว (SOLD)"}
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmTarget(match);
                          setSellNote("");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3.5 py-2 text-xs font-extrabold text-white shadow-xs transition hover:brightness-105 active:scale-95"
                      >
                        <Instagram className="h-3.5 w-3.5" />
                        <span>ยืนยันขายหน้าร้าน (ปิดเว็บ + IG)</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Confirmation Pop-up Modal before closing sale on Web + IG */}
      {confirmTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => !sellingId && setConfirmTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl dark:bg-[#191816]"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                  ยืนยันปิดการขายหน้าร้าน
                </h3>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                  ตรวจสอบรูปเทียบกันอีกครั้งก่อนกดปิดการขายนะครับ
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(sellingId)}
                onClick={() => setConfirmTarget(null)}
                className="rounded-lg p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Side-by-side visual double-check */}
            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              {photoPreviewUrl && (
                <div className="rounded-xl border border-[#E6E0D5] bg-[#FAF8F4] p-2 text-center dark:border-[#2E2B27] dark:bg-[#22201D]">
                  <img
                    src={photoPreviewUrl}
                    alt="รูปหน้าร้าน"
                    className="mx-auto h-32 w-full rounded-lg object-cover"
                  />
                  <p className="mt-1 text-[10.5px] font-bold text-stone-500 dark:text-stone-400">
                    รูปถ่ายหน้าร้าน
                  </p>
                </div>
              )}
              <div className="rounded-xl border border-emerald-300 bg-emerald-50/40 p-2 text-center dark:border-emerald-800/60 dark:bg-emerald-950/20">
                <img
                  src={getThumbUrl(
                    confirmTarget.product.imageUrl,
                    360,
                    confirmTarget.product.igPostId
                  )}
                  alt={confirmTarget.product.code}
                  referrerPolicy="no-referrer"
                  className="mx-auto h-32 w-full rounded-lg object-cover"
                />
                <p className="mt-1 font-display text-[11px] font-extrabold text-[#233754] dark:text-emerald-300">
                  [{confirmTarget.product.code}]{" "}
                  {confirmTarget.product.price
                    ? `฿${confirmTarget.product.price.toLocaleString()}`
                    : ""}
                </p>
              </div>
            </div>

            <div className="mt-3 rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] p-3 text-xs dark:border-[#2E2B27] dark:bg-[#22201D]">
              <p className="font-bold text-[#181715] dark:text-white">
                [{confirmTarget.product.code}] {confirmTarget.product.title}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-300">
                เมื่อกดยืนยัน ระบบจะทำ 3 อย่างให้อัตโนมัติทันที:
                <br />• ตัดสต็อกเป็น <strong>SOLD</strong> บนหน้าเว็บถาวร
                <br />• บอทไปเม้นต์ <strong>🤖 ❌SOLD❌</strong> ใต้โพสต์ IG
                <br />• ส่งแจ้งเตือนเข้ากลุ่ม Telegram ทีมแอดมิน
              </p>
            </div>

            <div className="mt-3">
              <label className="mb-1 block text-[11px] font-bold text-stone-600 dark:text-stone-400">
                หมายเหตุเพิ่มเติม (ไม่บังคับ เช่น เงินสด / โอนหน้าร้าน)
              </label>
              <input
                type="text"
                value={sellNote}
                onChange={(e) => setSellNote(e.target.value)}
                placeholder="เช่น ลูกค้าซื้อหน้าร้าน ชำระเงินสด..."
                className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
              />
            </div>

            <div className="mt-4 space-y-2">
              <button
                type="button"
                disabled={sellingId === confirmTarget.product.id}
                onClick={() => void handleConfirmInStoreSell()}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
              >
                {sellingId === confirmTarget.product.id ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>กำลังปิดการขายบนเว็บ + เม้นต์ IG...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>ยืนยันขายแล้ว [{confirmTarget.product.code}] (เว็บ + IG)</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={Boolean(sellingId)}
                onClick={() => setConfirmTarget(null)}
                className="w-full rounded-xl py-2 text-xs font-semibold text-stone-500 hover:text-stone-700 dark:text-stone-400"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
