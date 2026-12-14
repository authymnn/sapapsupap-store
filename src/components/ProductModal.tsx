"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Images,
  Instagram,
  Lock,
  MessageCircle,
  Plus,
  Ruler,
  Shirt,
  ShoppingBag,
  Tag,
  X,
} from "lucide-react";
import { GROUP_LABELS, STATUS_LABELS, STATUS_SOURCE_LABELS } from "@/lib/constants";
import { getThumbUrl } from "@/lib/image-url";
import type { ProductRecord } from "@/lib/types";

interface ProductModalProps {
  product: ProductRecord | null;
  onClose: () => void;
  onLiveStatusDetected?: (productId: string, status: ProductRecord["status"]) => void;
  inCart?: boolean;
  onToggleCart?: (product: ProductRecord) => void;
}

export function ProductModal({
  product,
  onClose,
  onLiveStatusDetected,
  inCart = false,
  onToggleCart,
}: ProductModalProps) {
  const [copied, setCopied] = useState(false);
  const [showRawCaption, setShowRawCaption] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [fetchedGallery, setFetchedGallery] = useState<string[] | null>(null);
  const [fetchedCaption, setFetchedCaption] = useState<string | null>(null);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [liveStatusOverride, setLiveStatusOverride] = useState<
    ProductRecord["status"] | null
  >(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const onLiveStatusRef = useRef(onLiveStatusDetected);
  onLiveStatusRef.current = onLiveStatusDetected;

  useEffect(() => {
    setActiveImageIdx(0);
    setShowRawCaption(false);
    setCopied(false);
    setFetchedGallery(null);
    setFetchedCaption(null);
    setLiveStatusOverride(null);
    if (carouselRef.current) {
      carouselRef.current.scrollLeft = 0;
    }

    if (!product?.igPostId || !/^\d+$/.test(product.igPostId)) return;
    const currentProductId = product.id;
    const initialStatus = product.status;
    let cancelled = false;
    setLoadingGallery(true);

    fetch(`/api/ig-media/${encodeURIComponent(product.igPostId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.images) && data.images.length > 0) {
          setFetchedGallery(data.images);
        }
        if (typeof data.caption === "string" && data.caption.trim()) {
          setFetchedCaption(data.caption);
        }
        if (
          data.liveStatus === "available" ||
          data.liveStatus === "reserved" ||
          data.liveStatus === "sold"
        ) {
          setLiveStatusOverride(data.liveStatus);
          if (data.liveStatus !== initialStatus && onLiveStatusRef.current) {
            onLiveStatusRef.current(currentProductId, data.liveStatus);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingGallery(false);
      });

    return () => {
      cancelled = true;
    };
  }, [product?.id, product?.igPostId, product?.status]);

  if (!product) return null;

  const gallery =
    fetchedGallery && fetchedGallery.length > 0
      ? fetchedGallery
      : product.images && product.images.length > 0
      ? product.images
      : [product.imageUrl];
  const hasMultiImages = gallery.length > 1;
  const effectiveStatus = liveStatusOverride ?? product.status;

  const statusMeta = STATUS_LABELS[effectiveStatus];
  const dmUrl = `https://ig.me/m/${product.igUsername}`;
  const orderMessage = `สวัสดีครับ สนใจ [${product.code}] ${product.title} (${product.size}${
    product.price ? ` · ฿${product.price.toLocaleString()}` : ""
  }) ยังว่างอยู่ไหมครับ? ${product.igPermalink}`;

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(orderMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2600);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 2600);
    }
  };

  const handleOrderViaIg = async () => {
    await handleCopyMessage();
    window.open(dmUrl, "_blank", "noopener,noreferrer");
  };

  const scrollToSlide = (idx: number) => {
    const clamped = Math.max(0, Math.min(gallery.length - 1, idx));
    setActiveImageIdx(clamped);
    const el = carouselRef.current;
    if (el && el.clientWidth > 0) {
      el.scrollTo({ left: clamped * el.clientWidth, behavior: "smooth" });
    }
  };

  const handleCarouselScroll = () => {
    const el = carouselRef.current;
    if (!el || el.clientWidth <= 0) return;
    const nextIdx = Math.round(el.scrollLeft / el.clientWidth);
    const clamped = Math.max(0, Math.min(gallery.length - 1, nextIdx));
    if (clamped !== activeImageIdx) {
      setActiveImageIdx(clamped);
    }
  };

  const goPrev = () =>
    scrollToSlide(activeImageIdx === 0 ? gallery.length - 1 : activeImageIdx - 1);
  const goNext = () =>
    scrollToSlide(activeImageIdx === gallery.length - 1 ? 0 : activeImageIdx + 1);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-5"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-[#FAF8F4] shadow-2xl sm:rounded-3xl md:grid md:grid-cols-12 dark:border dark:border-[#2E2C28] dark:bg-[#171614]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-stone-300 dark:bg-stone-700" />
        </div>

        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="ปิดหน้าต่าง"
          className="absolute top-3 right-3 z-30 flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-stone-800 shadow-md backdrop-blur-xs transition hover:bg-[#181715] hover:text-white dark:bg-[#242220]/95 dark:text-stone-100 dark:hover:bg-white dark:hover:text-[#111110]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex-1 overflow-y-auto md:contents">
          {/* Left: Native Swipeable Photo Gallery (IG / Mobile Gallery style!) */}
          <div className="relative flex flex-col bg-[#E5E3DE] md:col-span-6 md:justify-between dark:bg-[#22201D]">
            <div className="relative mx-auto w-full max-w-[440px] md:max-w-none md:flex-1">
              <div
                ref={carouselRef}
                onScroll={handleCarouselScroll}
                className="flex w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain no-scrollbar md:h-full"
                style={{ WebkitOverflowScrolling: "touch" }}
              >
                {gallery.map((imgUrl, idx) => (
                  <div
                    key={`${imgUrl}-${idx}`}
                    className="w-full shrink-0 snap-center snap-always"
                  >
                    <img
                      src={getThumbUrl(imgUrl, 720)}
                      alt={`${product.title} รูปที่ ${idx + 1}`}
                      loading={idx <= activeImageIdx + 1 ? "eager" : "lazy"}
                      decoding="async"
                      draggable={false}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (img.dataset.fallbackDone) return;
                        img.dataset.fallbackDone = "1";
                        img.src = imgUrl;
                      }}
                      className={`aspect-[3/4] max-h-[52vh] w-full select-none object-cover md:h-full md:max-h-none ${
                        effectiveStatus === "sold" ? "opacity-75 grayscale-[25%]" : ""
                      }`}
                    />
                  </div>
                ))}
              </div>

              <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold shadow-xs ${statusMeta.badgeClass}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                  {statusMeta.label}
                </span>
                <span className="rounded-full bg-white/95 px-2.5 py-1 font-display text-[11px] font-extrabold text-[#233754] shadow-xs">
                  {product.code}
                </span>
                {hasMultiImages ? (
                  <span className="rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-bold text-white">
                    {activeImageIdx + 1}/{gallery.length}
                  </span>
                ) : loadingGallery ? (
                  <span className="rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white">
                    โหลดรูปเพิ่ม...
                  </span>
                ) : null}
              </div>

              {hasMultiImages && (
                <>
                  <button
                    type="button"
                    onClick={goPrev}
                    aria-label="รูปก่อนหน้า"
                    className="absolute top-1/2 left-2.5 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full bg-white/85 text-[#181715] shadow-md transition hover:bg-white sm:h-8 sm:w-8 sm:bg-white/90"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={goNext}
                    aria-label="รูปถัดไป"
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full bg-white/85 text-[#181715] shadow-md transition hover:bg-white sm:h-8 sm:w-8 sm:bg-white/90"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>

                  {/* IG-style Swipe Dot Indicators */}
                  <div className="pointer-events-none absolute right-0 bottom-14 left-0 flex items-center justify-center gap-1.5">
                    {gallery.map((_, idx) => (
                      <span
                        key={idx}
                        className={`h-1.5 rounded-full shadow-xs transition-all ${
                          idx === activeImageIdx
                            ? "w-4 bg-white"
                            : "w-1.5 bg-white/55"
                        }`}
                      />
                    ))}
                  </div>
                </>
              )}

              {effectiveStatus === "sold" && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                  <div className="rounded-2xl bg-[#181715]/90 px-5 py-2.5 text-center text-white shadow-xl">
                    <p className="font-display text-base font-extrabold tracking-widest">
                      SOLD OUT
                    </p>
                    <p className="mt-0.5 text-[11px] text-stone-300">
                      {STATUS_SOURCE_LABELS[product.statusSource]}
                    </p>
                  </div>
                </div>
              )}

              <a
                href={product.igPermalink}
                target="_blank"
                rel="noopener noreferrer"
                className="absolute right-3 bottom-3 left-3 flex items-center justify-center gap-1.5 rounded-full bg-[#181715]/84 px-3.5 py-2 text-xs font-semibold text-white shadow-md backdrop-blur-xs transition hover:bg-[#181715]"
              >
                <Images className="h-3.5 w-3.5 text-amber-300" />
                <span>
                  {product.group === "hat"
                    ? "ดูโพสต์หมวกต้นฉบับบน IG (เช็กเลข / เอฟใต้โพสต์)"
                    : "ดูรูปเพิ่มหลายมุม / วีดีโอนายแบบใส่บนโพสต์ IG"}
                </span>
                <ExternalLink className="h-3.5 w-3.5 opacity-80" />
              </a>
            </div>

            {hasMultiImages && (
              <div className="flex items-center gap-2 overflow-x-auto bg-[#F0ECE4] px-3 py-2 no-scrollbar dark:bg-[#1D1B18]">
                {gallery.map((imgUrl, idx) => (
                  <button
                    key={`${imgUrl}-${idx}`}
                    type="button"
                    onClick={() => scrollToSlide(idx)}
                    className={`h-12 w-10 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                      idx === activeImageIdx
                        ? "border-[#181715] opacity-100 dark:border-white"
                        : "border-transparent opacity-60 hover:opacity-100"
                    }`}
                  >
                    <img
                      src={getThumbUrl(imgUrl, 360)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (img.dataset.fallbackDone) return;
                        img.dataset.fallbackDone = "1";
                        img.src = imgUrl;
                      }}
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: Structured Details */}
          <div className="flex flex-col justify-between p-4 sm:p-6 md:col-span-6 md:max-h-[92vh] md:overflow-y-auto">
            <div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-200/80 px-2.5 py-0.5 font-semibold text-stone-700 dark:bg-[#272522] dark:text-stone-200">
                  {product.group === "bag" ? (
                    <ShoppingBag className="h-3 w-3" />
                  ) : product.group === "hat" ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3"><path d="M4 15c0-4.5 3.6-8 8-8s8 3.5 8 8" /><path d="M2 15c3 1.8 17 1.8 20 0" /></svg>
                  ) : (
                    <Shirt className="h-3 w-3" />
                  )}
                  {GROUP_LABELS[product.group]} · {product.category}
                </span>
              </div>

              <h2 className="mt-2.5 text-lg font-bold leading-snug text-[#181715] sm:text-2xl dark:text-[#F5F2EB]">
                {product.title}
              </h2>

              <div className="mt-1.5 flex items-baseline gap-2.5">
                <span className="font-display text-2xl font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                  {effectiveStatus === "sold"
                    ? "SOLD OUT"
                    : product.price
                    ? `฿${product.price.toLocaleString()}`
                    : "สอบถามราคาทาง DM"}
                </span>
                <span className="text-xs text-stone-500 dark:text-stone-400">
                  ค่าส่งเหมา 40฿ (ฝากถุงได้)
                </span>
              </div>

              {/* Defect Note — explicitly shows "ไม่มี" when clean, or amber alert when defect exists */}
              {product.defectNote ? (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <span className="font-bold">ตำหนิ:</span> {product.defectNote}
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    <strong className="font-semibold">ตำหนิ:</strong> ไม่มี
                  </span>
                </div>
              )}

              {/* Status Evidence */}
              {product.statusEvidence && (
                <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-700 dark:border-[#2E2C28] dark:bg-[#1F1E1B] dark:text-stone-300">
                  {product.lockStatusFromIgSync ? (
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  ) : (
                    <Instagram className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pink-500" />
                  )}
                  <div>
                    <span className="font-semibold">
                      {STATUS_SOURCE_LABELS[product.statusSource]}:
                    </span>{" "}
                    <span>{product.statusEvidence}</span>
                  </div>
                </div>
              )}

              {/* Attributes Grid */}
              <div className="mt-3.5 grid grid-cols-2 gap-2">
                <div className="rounded-2xl border border-[#E6E0D5] bg-white p-2.5 sm:p-3 dark:border-[#2E2C28] dark:bg-[#1F1E1B]">
                  <p className="text-[10px] font-medium text-stone-500 dark:text-stone-400">โทนสี</p>
                  <div className="mt-1 flex items-center gap-1.5">
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-stone-300 dark:border-stone-600"
                      style={{ backgroundColor: product.colorHex }}
                    />
                    <span className="text-xs font-bold text-[#181715] sm:text-sm dark:text-stone-100">
                      สี{product.color}
                    </span>
                  </div>
                </div>

                <div className="rounded-2xl border border-[#E6E0D5] bg-white p-2.5 sm:p-3 dark:border-[#2E2C28] dark:bg-[#1F1E1B]">
                  <p className="text-[10px] font-medium text-stone-500 dark:text-stone-400">
                    {product.group === "hat"
                      ? "ขนาดรอบหัว"
                      : product.group === "bag"
                      ? "ขนาดกระเป๋า"
                      : product.group === "pants"
                      ? "ขนาดเอว / ยาว"
                      : "ขนาดอก / ยาว"}
                  </p>
                  <p className="mt-1 text-xs font-bold text-[#181715] sm:text-sm dark:text-stone-100">
                    {product.size}
                  </p>
                </div>

                <div className="col-span-2 rounded-2xl border border-[#E6E0D5] bg-white p-2.5 sm:p-3 dark:border-[#2E2C28] dark:bg-[#1F1E1B]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 text-[10px] font-medium text-stone-500 dark:text-stone-400">
                      <Ruler className="h-3 w-3" />
                      <span>
                        {product.group === "hat"
                          ? "รอบหัว / รายละเอียดหมวก"
                          : product.group === "bag"
                          ? "ขนาดกระเป๋า / ความยาวสาย"
                          : product.group === "pants"
                          ? "รอบเอว / ความยาว"
                          : "สัดส่วนและทรงเสื้อ"}
                      </span>
                    </div>
                    {product.standardSizes && product.standardSizes.length > 0 && (
                      <span className="rounded-full bg-[#F4F1EB] px-2 py-0.5 text-[10px] font-semibold text-stone-600 dark:bg-[#2A2824] dark:text-stone-300">
                        ใส่ได้ไซส์: {product.standardSizes.join(", ")}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs font-bold text-[#181715] sm:text-sm dark:text-stone-100">
                    {product.measurements}
                  </p>
                  <p className="mt-0.5 text-[11px] text-stone-600 dark:text-stone-400">
                    {product.fitOrCapacity}
                  </p>
                </div>
              </div>

              {product.styles.length > 0 && (
                <div className="mt-3">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    <Tag className="h-3 w-3" />
                    <span>สไตล์</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {product.styles.map((style) => (
                      <span
                        key={style}
                        className="rounded-full border border-[#E2DCD1] bg-white px-2.5 py-0.5 text-[11px] font-medium text-stone-700 dark:border-[#302D29] dark:bg-[#1F1E1B] dark:text-stone-300"
                      >
                        #{style}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-3.5">
                <button
                  type="button"
                  onClick={() => setShowRawCaption((v) => !v)}
                  className="text-xs font-semibold text-stone-600 underline decoration-stone-300 underline-offset-4 hover:text-[#181715] dark:text-stone-400 dark:decoration-stone-600 dark:hover:text-white"
                >
                  {showRawCaption ? "ซ่อนแคปชันต้นฉบับจาก IG" : "อ่านแคปชันเต็มจาก IG"}
                </button>
                {showRawCaption && (
                  <div className="mt-2 rounded-2xl border border-[#E6E0D5] bg-white p-3 text-xs leading-relaxed text-stone-700 dark:border-[#2E2C28] dark:bg-[#1F1E1B] dark:text-stone-300">
                    <p className="whitespace-pre-line">
                      {fetchedCaption ||
                        product.rawCaption ||
                        (loadingGallery
                          ? "กำลังดึงแคปชันเต็มจาก IG..."
                          : `${product.code} ${product.title}\nขนาด: ${product.size}${
                              product.price ? `\nราคา: ฿${product.price.toLocaleString()}` : ""
                            }`)}
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 rounded-2xl border border-stone-200/80 bg-white p-3 dark:border-[#2E2C28] dark:bg-[#1F1E1B]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-stone-500 dark:text-stone-400">
                    ข้อความสั่งซื้อ (คัดลอกอัตโนมัติเมื่อกดทัก IG)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyMessage}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-700 hover:text-[#181715] dark:text-stone-300 dark:hover:text-white"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                        <span className="text-emerald-600 dark:text-emerald-400">คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>คัดลอก</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="mt-1 break-all text-[11px] leading-relaxed text-stone-700 dark:text-stone-300">
                  {orderMessage}
                </p>
              </div>
            </div>

            {/* Desktop Action Buttons */}
            <div className="mt-4 hidden gap-2 border-t border-[#E6E0D5] pt-4 md:flex dark:border-[#2E2C28]">
              {onToggleCart && effectiveStatus !== "sold" && (
                <button
                  type="button"
                  onClick={() => onToggleCart(product)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-2xl border px-4 py-3 text-sm font-bold transition ${
                    inCart
                      ? "border-emerald-600 bg-emerald-600 text-white shadow-xs hover:bg-emerald-700"
                      : "border-[#181715] bg-white text-[#181715] hover:bg-[#181715] hover:text-white dark:border-[#F3EFE8] dark:bg-[#1F1E1B] dark:text-[#F3EFE8] dark:hover:bg-[#F3EFE8] dark:hover:text-[#111110]"
                  }`}
                >
                  {inCart ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  <span>{inCart ? "อยู่ในตะกร้า" : "ใส่ตะกร้า"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleOrderViaIg}
                disabled={effectiveStatus === "sold"}
                className={`flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold text-white shadow-sm transition ${
                  effectiveStatus === "sold"
                    ? "cursor-not-allowed bg-stone-500"
                    : "bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] hover:brightness-105"
                }`}
              >
                <MessageCircle className="h-4 w-4" />
                <span>
                  {effectiveStatus === "sold"
                    ? "สินค้านี้ขายแล้ว"
                    : copied
                    ? "คัดลอกแล้ว · เปิดแชท IG..."
                    : "สั่งซื้อทาง IG"}
                </span>
              </button>

              <a
                href={product.igPermalink}
                target="_blank"
                rel="noopener noreferrer"
                title="ดูโพสต์ IG"
                className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-[#D8D0C3] bg-white px-3.5 py-3 text-sm font-semibold text-[#181715] transition hover:border-[#181715] dark:border-[#34312D] dark:bg-[#1F1E1B] dark:text-stone-100 dark:hover:border-stone-500"
              >
                <Instagram className="h-4 w-4" />
                <span>IG</span>
              </a>
            </div>
          </div>
        </div>

        {/* Sticky Mobile Bottom CTA Bar */}
        <div className="flex shrink-0 items-center gap-1.5 border-t border-[#E6E0D5] bg-white px-3 py-3 md:hidden dark:border-[#2E2C28] dark:bg-[#171614]">
          <a
            href={product.igPermalink}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="ดูโพสต์ IG"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#D8D0C3] bg-[#FAF8F4] text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
          >
            <Instagram className="h-4 w-4 text-pink-500" />
          </a>

          {onToggleCart && effectiveStatus !== "sold" && (
            <button
              type="button"
              onClick={() => onToggleCart(product)}
              className={`inline-flex h-11 shrink-0 items-center justify-center gap-1 rounded-2xl border px-3.5 text-xs font-bold transition ${
                inCart
                  ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                  : "border-[#181715] bg-white text-[#181715] dark:border-[#F3EFE8] dark:bg-[#22201D] dark:text-[#F3EFE8]"
              }`}
            >
              {inCart ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              <span>{inCart ? "ในตะกร้า" : "ใส่ตะกร้า"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleOrderViaIg}
            disabled={effectiveStatus === "sold"}
            className={`flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl px-3.5 text-xs font-bold text-white shadow-sm ${
              effectiveStatus === "sold"
                ? "cursor-not-allowed bg-stone-500"
                : "bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737]"
            }`}
          >
            <MessageCircle className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {effectiveStatus === "sold"
                ? "ขายแล้ว (SOLD)"
                : copied
                ? "เปิดแชท IG..."
                : "ทักแชทสั่งเลย"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
