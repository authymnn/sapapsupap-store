"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Instagram,
  MapPin,
  MessageCircle,
  RotateCcw,
  Search,
  Shirt,
  ShoppingBag,
  SlidersHorizontal,
  Truck,
  X,
} from "lucide-react";
import {
  BAG_CATEGORIES,
  BAG_SIZE_FILTER_OPTIONS,
  CHEST_FILTER_OPTIONS,
  COLOR_PALETTE,
  LENGTH_FILTER_OPTIONS,
  PANTS_CATEGORIES,
  SHIRT_CATEGORIES,
  STATUS_LABELS,
  WAIST_FILTER_OPTIONS,
} from "@/lib/constants";
import type { ProductGroup, ProductRecord, StockStatus, StoreConfig } from "@/lib/types";
import { Navbar } from "./Navbar";
import { ProductModal } from "./ProductModal";

interface StorefrontClientProps {
  initialProducts: ProductRecord[];
  initialConfig: StoreConfig;
}

export function StorefrontClient({
  initialProducts,
  initialConfig,
}: StorefrontClientProps) {
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts);
  const [config, setConfig] = useState<StoreConfig>(initialConfig);
  const [toast, setToast] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<ProductRecord | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Filter states
  const [groupFilter, setGroupFilter] = useState<"all" | ProductGroup>("all");
  const [lotFilter, setLotFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [colorFilter, setColorFilter] = useState<string>("all");
  const [waistFilter, setWaistFilter] = useState<string>("all");
  const [chestFilter, setChestFilter] = useState<string>("all");
  const [lengthFilter, setLengthFilter] = useState<string>("all");
  const [bagSizeFilter, setBagSizeFilter] = useState<string>("all");
  const [styleFilter, setStyleFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | StockStatus>(
    initialConfig.hideSoldByDefault ? "available" : "all"
  );
  const [sortBy, setSortBy] = useState<"newest" | "price_asc" | "price_desc">("newest");
  const [searchQuery, setSearchQuery] = useState("");

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3200);
  }, []);

  const refreshStore = useCallback(async () => {
    const res = await fetch("/api/store", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    setProducts(data.products);
    setConfig(data.config);
  }, []);

  useEffect(() => {
    const onFocus = () => {
      void refreshStore();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshStore]);

  const visibleCatalog = useMemo(
    () => products.filter((p) => p.isProduct && !p.hiddenByAdmin),
    [products]
  );

  const availableLots = useMemo(() => {
    const lots = Array.from(
      new Set(
        visibleCatalog
          .map((p) => p.lotCode || p.code.match(/^(L\d+)/i)?.[1]?.toUpperCase())
          .filter((x): x is string => Boolean(x))
      )
    );
    return lots.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [visibleCatalog]);

  const availableCategories = useMemo(() => {
    if (groupFilter === "shirt") return [...SHIRT_CATEGORIES];
    if (groupFilter === "pants") return [...PANTS_CATEGORIES];
    if (groupFilter === "bag") return [...BAG_CATEGORIES];
    const fromData = Array.from(new Set(visibleCatalog.map((p) => p.category)));
    return fromData.length > 0
      ? fromData
      : [...SHIRT_CATEGORIES, ...PANTS_CATEGORIES, ...BAG_CATEGORIES];
  }, [groupFilter, visibleCatalog]);

  const availableColors = useMemo(() => {
    const presentColors = new Set(visibleCatalog.map((p) => p.color));
    return COLOR_PALETTE.filter(
      (c) => presentColors.has(c.name) || c.name === colorFilter
    );
  }, [visibleCatalog, colorFilter]);

  const availableStyles = useMemo(() => {
    const styleSet = new Set<string>();
    visibleCatalog.forEach((p) => p.styles.forEach((s) => styleSet.add(s)));
    return Array.from(styleSet);
  }, [visibleCatalog]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const waistOpt = WAIST_FILTER_OPTIONS.find((w) => w.id === waistFilter);
    const chestOpt = CHEST_FILTER_OPTIONS.find((c) => c.id === chestFilter);
    const lengthOpt = LENGTH_FILTER_OPTIONS.find((l) => l.id === lengthFilter);
    const bagOpt = BAG_SIZE_FILTER_OPTIONS.find((b) => b.id === bagSizeFilter);

    return visibleCatalog
      .filter((p) => {
        if (groupFilter !== "all" && p.group !== groupFilter) return false;
        if (lotFilter !== "all") {
          const itemLot = p.lotCode || p.code.match(/^(L\d+)/i)?.[1]?.toUpperCase();
          if (itemLot !== lotFilter) return false;
        }
        if (categoryFilter !== "all" && p.category !== categoryFilter) return false;
        if (colorFilter !== "all" && p.color !== colorFilter) return false;
        if (styleFilter !== "all" && !p.styles.includes(styleFilter)) return false;
        if (statusFilter !== "all" && p.status !== statusFilter) return false;

        // Smart Waist Range Overlap Matching (e.g. เอว 28-48 matches customer looking for เอว 31-32!)
        if (waistOpt) {
          if (p.group !== "pants" || p.waistMin === undefined || p.waistMax === undefined) {
            return false;
          }
          const overlaps = p.waistMin <= waistOpt.max && p.waistMax >= waistOpt.min;
          if (!overlaps) return false;
        }

        // Smart Chest Filter (for Shirts)
        if (chestOpt) {
          if (p.group !== "shirt" || p.chest === undefined) return false;
          if (p.chest < chestOpt.min || p.chest > chestOpt.max) return false;
        }

        // Garment Length Filter (for Pants & Shirts)
        if (lengthOpt) {
          if (p.garmentLength === undefined) return false;
          if (p.garmentLength < lengthOpt.min || p.garmentLength > lengthOpt.max) {
            return false;
          }
        }

        // Bag Dimension Filter
        if (bagOpt) {
          if (p.group !== "bag") return false;
          const maxDim = Math.max(p.bagWidth ?? 0, p.bagHeight ?? 0);
          if (maxDim === 0) return false;
          if (maxDim < bagOpt.min || maxDim > bagOpt.max) return false;
        }

        if (q) {
          const hay = `${p.code} ${p.lotCode || ""} ${p.title} ${p.category} ${p.color} ${p.size} ${p.measurements} ${p.styles.join(" ")} ${p.rawCaption}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "price_asc") return (a.price ?? 999999) - (b.price ?? 999999);
        if (sortBy === "price_desc") return (b.price ?? 0) - (a.price ?? 0);
        return new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime();
      });
  }, [
    visibleCatalog,
    groupFilter,
    lotFilter,
    categoryFilter,
    colorFilter,
    waistFilter,
    chestFilter,
    lengthFilter,
    bagSizeFilter,
    styleFilter,
    statusFilter,
    searchQuery,
    sortBy,
  ]);

  const stats = useMemo(() => {
    const shirts = visibleCatalog.filter((p) => p.group === "shirt").length;
    const pants = visibleCatalog.filter((p) => p.group === "pants").length;
    const bags = visibleCatalog.filter((p) => p.group === "bag").length;
    const available = visibleCatalog.filter((p) => p.status === "available").length;
    return { total: visibleCatalog.length, shirts, pants, bags, available };
  }, [visibleCatalog]);

  const activeAdvancedFilterCount = [
    lotFilter !== "all",
    categoryFilter !== "all",
    lengthFilter !== "all",
    styleFilter !== "all",
    searchQuery.trim() !== "",
    sortBy !== "newest",
  ].filter(Boolean).length;

  const hasActiveFilters =
    groupFilter !== "all" ||
    lotFilter !== "all" ||
    categoryFilter !== "all" ||
    colorFilter !== "all" ||
    waistFilter !== "all" ||
    chestFilter !== "all" ||
    lengthFilter !== "all" ||
    bagSizeFilter !== "all" ||
    styleFilter !== "all" ||
    statusFilter !== "all" ||
    searchQuery.trim() !== "";

  const resetFilters = () => {
    setGroupFilter("all");
    setLotFilter("all");
    setCategoryFilter("all");
    setColorFilter("all");
    setWaistFilter("all");
    setChestFilter("all");
    setLengthFilter("all");
    setBagSizeFilter("all");
    setStyleFilter("all");
    setStatusFilter("all");
    setSortBy("newest");
    setSearchQuery("");
  };

  const handleGroupChange = (next: "all" | ProductGroup) => {
    setGroupFilter(next);
    setCategoryFilter("all");
    setWaistFilter("all");
    setChestFilter("all");
    setLengthFilter("all");
    setBagSizeFilter("all");
  };

  const handleDirectIgOrder = async (e: React.MouseEvent, product: ProductRecord) => {
    e.stopPropagation();
    const msg = `สวัสดีครับ สนใจ [${product.code}] ${product.title} (${product.size}${
      product.price ? ` · ฿${product.price.toLocaleString()}` : ""
    }) ยังว่างอยู่ไหมครับ? ${product.igPermalink}`;
    try {
      await navigator.clipboard.writeText(msg);
      showToast(`คัดลอกรหัส [${product.code}] แล้ว! กดวางในแชท @${product.igUsername} ได้เลย`);
    } catch {
      showToast(`กำลังเปิดแชท @${product.igUsername}...`);
    }
    window.open(`https://ig.me/m/${product.igUsername}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4]">
      <Navbar igUsername={config.igUsername} lastSyncAt={config.lastSyncAt} />

      {toast && (
        <div className="fixed right-3 bottom-5 left-3 z-50 mx-auto flex max-w-md items-center gap-2.5 rounded-2xl bg-[#181715] px-4 py-3 text-xs font-medium text-white shadow-xl sm:right-5 sm:left-auto sm:text-sm">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* ==================== COMPACT IG-STYLE PROFILE HEADER ==================== */}
      <section className="border-b border-[#EAE4D9] bg-white">
        <div className="mx-auto max-w-7xl px-3 py-3 sm:px-6 sm:py-5 lg:px-8">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3 sm:gap-4">
              <img
                src="/logo.jpg"
                alt="สภาพสุภาพ สโตร์"
                className="h-14 w-14 shrink-0 rounded-full border-2 border-[#D8C7B8] object-cover shadow-xs sm:h-16 sm:w-16"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h1 className="truncate text-base font-extrabold text-[#181715] sm:text-xl">
                    สภาพสุภาพ.สโตร์
                  </h1>
                  {availableLots.length > 0 && (
                    <span className="rounded-full bg-[#EFE7DC] px-2 py-0.5 font-display text-[10px] font-bold text-[#233754]">
                      {availableLots.length === 1
                        ? availableLots[0]
                        : `${availableLots.length} LOTS`}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-stone-600 sm:text-xs">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3 text-[#233754]" />
                    {config.storeLocation || "PRARAM9 Soi43 BKK"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Truck className="h-3 w-3 text-[#233754]" />
                    ส่ง +40฿ (ไม่จำกัดชิ้น)
                  </span>
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-3 text-center sm:gap-5">
              <div>
                <p className="font-display text-sm font-extrabold text-[#181715] sm:text-lg">
                  {stats.total}
                </p>
                <p className="text-[10px] text-stone-500 sm:text-xs">รายการ</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setStatusFilter(statusFilter === "available" ? "all" : "available")
                }
                className={`rounded-xl px-2.5 py-1 transition sm:px-3.5 sm:py-1.5 ${
                  statusFilter === "available"
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"
                }`}
              >
                <p className="font-display text-sm font-extrabold sm:text-lg">{stats.available}</p>
                <p className="text-[10px] font-semibold">
                  {statusFilter === "available" ? "ตัวว่าง ✓" : "ตัวว่าง"}
                </p>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== MOBILE / TABLET STICKY TOP FILTER DOCK ==================== */}
      <div className="sticky top-[54px] z-30 border-b border-[#E6E0D5] bg-[#FAF8F4]/96 shadow-2xs backdrop-blur-md sm:top-16 lg:hidden">
        {/* Sticky Row 1: Filter Drawer + Available + Group Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto px-3 py-2 no-scrollbar">
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-bold transition ${
              mobileFiltersOpen || activeAdvancedFilterCount > 0
                ? "border-[#181715] bg-[#181715] text-white"
                : "border-[#D8D0C3] bg-white text-[#181715]"
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>กรอง</span>
            {activeAdvancedFilterCount > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-extrabold text-[#181715]">
                {activeAdvancedFilterCount}
              </span>
            )}
            <ChevronDown
              className={`h-3 w-3 transition-transform ${mobileFiltersOpen ? "rotate-180" : ""}`}
            />
          </button>

          <button
            type="button"
            onClick={() =>
              setStatusFilter(statusFilter === "available" ? "all" : "available")
            }
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-bold transition ${
              statusFilter === "available"
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "border-emerald-200 bg-emerald-50 text-emerald-900"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                statusFilter === "available" ? "bg-white" : "bg-emerald-500"
              }`}
            />
            <span>ตัวว่าง</span>
          </button>

          <button
            type="button"
            onClick={() => handleGroupChange("all")}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
              groupFilter === "all"
                ? "bg-[#181715] text-white"
                : "bg-white text-stone-700 ring-1 ring-[#E2DCD1]"
            }`}
          >
            ทั้งหมด
          </button>

          <button
            type="button"
            onClick={() => handleGroupChange("shirt")}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
              groupFilter === "shirt"
                ? "bg-[#181715] text-white"
                : "bg-white text-stone-700 ring-1 ring-[#E2DCD1]"
            }`}
          >
            เสื้อ ({stats.shirts})
          </button>

          <button
            type="button"
            onClick={() => handleGroupChange("pants")}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
              groupFilter === "pants"
                ? "bg-[#181715] text-white"
                : "bg-white text-stone-700 ring-1 ring-[#E2DCD1]"
            }`}
          >
            กางเกง ({stats.pants})
          </button>

          <button
            type="button"
            onClick={() => handleGroupChange("bag")}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
              groupFilter === "bag"
                ? "bg-[#181715] text-white"
                : "bg-white text-stone-700 ring-1 ring-[#E2DCD1]"
            }`}
          >
            กระเป๋า ({stats.bags})
          </button>
        </div>

        {/* Sticky Row 2: Real Measurement Dropdown (เอว / อก / ขนาดกระเป๋า) + Quick Color Swatches */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#EFECE5] px-3 py-1.5 no-scrollbar">
          {/* Adaptive Real Measurement Selector */}
          {groupFilter === "shirt" ? (
            <select
              aria-label="เลือกรอบอก"
              value={chestFilter}
              onChange={(e) => setChestFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold focus:outline-none ${
                chestFilter !== "all"
                  ? "border-[#181715] bg-[#181715] text-white"
                  : "border-[#DCD5C9] bg-white text-stone-700"
              }`}
            >
              <option value="all" className="bg-white text-[#181715]">
                รอบอก: ทั้งหมด
              </option>
              {CHEST_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id} className="bg-white text-[#181715]">
                  {opt.label}
                </option>
              ))}
            </select>
          ) : groupFilter === "bag" ? (
            <select
              aria-label="เลือกขนาดกระเป๋า"
              value={bagSizeFilter}
              onChange={(e) => setBagSizeFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold focus:outline-none ${
                bagSizeFilter !== "all"
                  ? "border-[#181715] bg-[#181715] text-white"
                  : "border-[#DCD5C9] bg-white text-stone-700"
              }`}
            >
              <option value="all" className="bg-white text-[#181715]">
                ขนาดกระเป๋า: ทั้งหมด
              </option>
              {BAG_SIZE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id} className="bg-white text-[#181715]">
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              aria-label="เลือกรอบเอว"
              value={waistFilter}
              onChange={(e) => setWaistFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold focus:outline-none ${
                waistFilter !== "all"
                  ? "border-[#181715] bg-[#181715] text-white"
                  : "border-[#DCD5C9] bg-white text-stone-700"
              }`}
            >
              <option value="all" className="bg-white text-[#181715]">
                รอบเอว: ทั้งหมด
              </option>
              {WAIST_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id} className="bg-white text-[#181715]">
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {/* LOT Quick Selector (when multiple LOTs exist) */}
          {availableLots.length > 1 && (
            <select
              aria-label="เลือก LOT"
              value={lotFilter}
              onChange={(e) => setLotFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold focus:outline-none ${
                lotFilter !== "all"
                  ? "border-[#233754] bg-[#233754] text-white"
                  : "border-[#DCD5C9] bg-white text-stone-700"
              }`}
            >
              <option value="all" className="bg-white text-[#181715]">
                ทุก LOT
              </option>
              {availableLots.map((lot) => (
                <option key={lot} value={lot} className="bg-white text-[#181715]">
                  {lot}
                </option>
              ))}
            </select>
          )}

          <span className="h-4 w-px shrink-0 bg-[#DFD8CC]" />

          <button
            type="button"
            onClick={() => setColorFilter("all")}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
              colorFilter === "all"
                ? "border-[#181715] bg-[#181715] text-white"
                : "border-[#E2DCD1] bg-white text-stone-600"
            }`}
          >
            ทุกสี
          </button>

          {availableColors.map((c) => {
            const active = colorFilter === c.name;
            return (
              <button
                key={c.name}
                type="button"
                onClick={() => setColorFilter(active ? "all" : c.name)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  active
                    ? "border-[#181715] bg-[#181715] text-white"
                    : "border-[#E2DCD1] bg-white text-stone-700"
                }`}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full border border-black/15"
                  style={{ backgroundColor: c.hex }}
                />
                <span>{c.name}</span>
              </button>
            );
          })}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200"
            >
              <X className="h-3 w-3" />
              ล้าง
            </button>
          )}
        </div>

        {/* Collapsible Mobile Advanced Filter Drawer */}
        {mobileFiltersOpen && (
          <div className="border-t border-[#E6E0D5] bg-white px-3 py-3 shadow-lg">
            <div className="grid grid-cols-2 gap-2">
              <div className="relative col-span-2">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหารหัส L238, เอว 30, ขาบาน, ย่าม..."
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] py-2 pr-3 pl-8 text-xs text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500">
                  LOT สินค้า
                </label>
                <select
                  value={lotFilter}
                  onChange={(e) => setLotFilter(e.target.value)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715]"
                >
                  <option value="all">ทุก LOT</option>
                  {availableLots.map((lot) => (
                    <option key={lot} value={lot}>
                      {lot}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500">
                  ความยาว (นิ้ว)
                </label>
                <select
                  value={lengthFilter}
                  onChange={(e) => setLengthFilter(e.target.value)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715]"
                >
                  <option value="all">ทุกความยาว</option>
                  {LENGTH_FILTER_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500">
                  ประเภทสินค้า
                </label>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715]"
                >
                  <option value="all">ทุกประเภท</option>
                  {availableCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500">
                  สไตล์
                </label>
                <select
                  value={styleFilter}
                  onChange={(e) => setStyleFilter(e.target.value)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715]"
                >
                  <option value="all">ทุกสไตล์</option>
                  {availableStyles.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500">
                  สถานะสินค้า
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | StockStatus)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715]"
                >
                  <option value="all">ทั้งหมด</option>
                  <option value="available">ตัวว่างเท่านั้น</option>
                  <option value="reserved">ติดจอง</option>
                  <option value="sold">ขายแล้ว (SOLD)</option>
                </select>
              </div>

              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500">
                  เรียงลำดับ
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715]"
                >
                  <option value="newest">ล่าสุดจาก IG</option>
                  <option value="price_asc">ราคา: น้อย → มาก</option>
                  <option value="price_desc">ราคา: มาก → น้อย</option>
                </select>
              </div>
            </div>

            <div className="mt-2.5 flex items-center justify-between pt-1">
              <span className="text-[11px] font-semibold text-stone-500">
                พบ {filteredProducts.length} จาก {visibleCatalog.length} รายการ
              </span>
              <div className="flex items-center gap-2">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="rounded-full bg-stone-100 px-3 py-1 text-[11px] font-bold text-stone-700"
                  >
                    ล้างทั้งหมด
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(false)}
                  className="rounded-full bg-[#181715] px-4 py-1 text-[11px] font-bold text-white"
                >
                  ดูผลลัพธ์
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ==================== MAIN LAYOUT: STICKY SIDEBAR (Desktop) + IG GRID ==================== */}
      <main className="mx-auto max-w-7xl px-1 pt-2 pb-16 sm:px-6 sm:pt-5 lg:px-8">
        <div className="lg:flex lg:items-start lg:gap-6">
          {/* Desktop Sticky Left Sidebar Filters */}
          <aside className="hidden lg:sticky lg:top-[84px] lg:block lg:w-64 lg:shrink-0">
            <div className="max-h-[calc(100vh-100px)] overflow-y-auto rounded-3xl border border-[#E6E0D5] bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between border-b border-[#EFECE5] pb-3">
                <div className="flex items-center gap-1.5 text-sm font-extrabold text-[#181715]">
                  <SlidersHorizontal className="h-4 w-4" />
                  <span>ตัวกรองสินค้า</span>
                </div>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" />
                    ล้างค่า
                  </button>
                )}
              </div>

              {/* Search */}
              <div className="relative mt-3">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหารหัส L238, เอว 30..."
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] py-2 pr-3 pl-8 text-xs text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
                />
              </div>

              {/* Quick Available Toggle */}
              <button
                type="button"
                onClick={() =>
                  setStatusFilter(statusFilter === "available" ? "all" : "available")
                }
                className={`mt-3 flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  statusFilter === "available"
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100"
                }`}
              >
                <span>แสดงเฉพาะตัวว่าง</span>
                <span>{stats.available} ชิ้น</span>
              </button>

              {/* Group Pills */}
              <div className="mt-4">
                <p className="mb-1.5 text-[11px] font-bold text-stone-500">หมวดสินค้า</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: "all", label: `ทั้งหมด (${stats.total})` },
                      { id: "shirt", label: `เสื้อ (${stats.shirts})` },
                      { id: "pants", label: `กางเกง (${stats.pants})` },
                      { id: "bag", label: `กระเป๋า (${stats.bags})` },
                    ] as const
                  ).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleGroupChange(g.id)}
                      className={`rounded-xl px-2.5 py-1.5 text-left text-xs font-bold transition ${
                        groupFilter === g.id
                          ? "bg-[#181715] text-white"
                          : "bg-[#FAF8F4] text-stone-700 hover:bg-[#EFEBE2]"
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Color Swatches */}
              <div className="mt-4">
                <p className="mb-1.5 text-[11px] font-bold text-stone-500">โทนสี</p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setColorFilter("all")}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      colorFilter === "all"
                        ? "border-[#181715] bg-[#181715] text-white"
                        : "border-[#E2DCD1] bg-[#FAF8F4] text-stone-600"
                    }`}
                  >
                    ทุกสี
                  </button>
                  {availableColors.map((c) => {
                    const active = colorFilter === c.name;
                    return (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => setColorFilter(active ? "all" : c.name)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                          active
                            ? "border-[#181715] bg-[#181715] text-white"
                            : "border-[#E2DCD1] bg-[#FAF8F4] text-stone-700 hover:border-stone-400"
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full border border-black/15"
                          style={{ backgroundColor: c.hex }}
                        />
                        <span>{c.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Real Measurement Filters */}
              <div className="mt-4 space-y-2.5">
                {availableLots.length > 0 && (
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-stone-500">
                      LOT สินค้า
                    </label>
                    <select
                      value={lotFilter}
                      onChange={(e) => setLotFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium text-[#181715]"
                    >
                      <option value="all">ทุก LOT</option>
                      {availableLots.map((lot) => (
                        <option key={lot} value={lot}>
                          {lot}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {(groupFilter === "all" || groupFilter === "pants") && (
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-stone-500">
                      รอบเอวกางเกง (เช็กช่วงเอวยืดให้อัตโนมัติ)
                    </label>
                    <select
                      value={waistFilter}
                      onChange={(e) => setWaistFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium text-[#181715]"
                    >
                      <option value="all">ทุกรอบเอว</option>
                      {WAIST_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {(groupFilter === "all" || groupFilter === "shirt") && stats.shirts > 0 && (
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-stone-500">
                      รอบอกเสื้อ (นิ้ว)
                    </label>
                    <select
                      value={chestFilter}
                      onChange={(e) => setChestFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium text-[#181715]"
                    >
                      <option value="all">ทุกรอบอก</option>
                      {CHEST_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {groupFilter !== "bag" && (
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-stone-500">
                      ความยาว (นิ้ว)
                    </label>
                    <select
                      value={lengthFilter}
                      onChange={(e) => setLengthFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium text-[#181715]"
                    >
                      <option value="all">ทุกความยาว</option>
                      {LENGTH_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {(groupFilter === "all" || groupFilter === "bag") && (
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-stone-500">
                      ขนาดกระเป๋า (นิ้ว)
                    </label>
                    <select
                      value={bagSizeFilter}
                      onChange={(e) => setBagSizeFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium text-[#181715]"
                    >
                      <option value="all">ทุกขนาดกระเป๋า</option>
                      {BAG_SIZE_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-stone-500">
                    ประเภท & สไตล์
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      className="rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2 py-2 text-[11px] font-medium text-[#181715]"
                    >
                      <option value="all">ทุกประเภท</option>
                      {availableCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <select
                      value={styleFilter}
                      onChange={(e) => setStyleFilter(e.target.value)}
                      className="rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2 py-2 text-[11px] font-medium text-[#181715]"
                    >
                      <option value="all">ทุกสไตล์</option>
                      {availableStyles.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-stone-500">
                    สถานะ & เรียงลำดับ
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as "all" | StockStatus)}
                      className="rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2 py-2 text-[11px] font-medium text-[#181715]"
                    >
                      <option value="all">ทุกสถานะ</option>
                      <option value="available">ตัวว่าง</option>
                      <option value="reserved">ติดจอง</option>
                      <option value="sold">SOLD</option>
                    </select>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                      className="rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2 py-2 text-[11px] font-medium text-[#181715]"
                    >
                      <option value="newest">ล่าสุด</option>
                      <option value="price_asc">ถูก → แพง</option>
                      <option value="price_desc">แพง → ถูก</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          </aside>

          {/* Right: Instagram-Style Product Grid */}
          <div className="min-w-0 flex-1">
            <div className="mb-3 hidden items-center justify-between sm:flex">
              <p className="text-xs font-semibold text-stone-600">
                แสดง <span className="font-bold text-[#181715]">{filteredProducts.length}</span> จาก{" "}
                {visibleCatalog.length} รายการ (แตะที่รูปเพื่อดูขนาดละเอียด / เปิดดูรูปเพิ่มบน IG)
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-semibold text-stone-700 ring-1 ring-[#E2DCD1] hover:bg-[#181715] hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  ล้างตัวกรอง
                </button>
              )}
            </div>

            {filteredProducts.length === 0 ? (
              <div className="mx-2 mt-4 rounded-3xl border border-dashed border-[#D6CEC0] bg-white px-6 py-16 text-center sm:mx-0">
                <p className="text-base font-bold text-[#181715] sm:text-lg">
                  ไม่พบสินค้าที่ตรงกับตัวกรอง
                </p>
                <p className="mt-1 text-xs text-stone-500 sm:text-sm">
                  ลองเปลี่ยนรอบเอว/รอบอก โทนสี หรือกดล้างตัวกรองเพื่อดูรายการทั้งหมด
                </p>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#181715] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-stone-800 sm:text-sm"
                >
                  <X className="h-4 w-4" />
                  แสดงสินค้าทั้งหมด
                </button>
              </div>
            ) : (
              <section className="grid grid-cols-3 gap-1 sm:grid-cols-3 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4">
                {filteredProducts.map((product) => {
                  const statusMeta = STATUS_LABELS[product.status];
                  const isSold = product.status === "sold";
                  const photoCount = product.images?.length ?? 1;
                  const compactSize = product.shortSize || product.size;

                  return (
                    <article
                      key={product.id}
                      onClick={() => setSelectedProduct(product)}
                      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-md bg-white transition-all sm:rounded-2xl sm:border sm:border-[#E6E0D5] sm:shadow-2xs sm:hover:-translate-y-0.5 sm:hover:shadow-md"
                    >
                      {/* 3:4 Portrait Photo */}
                      <div className="relative aspect-[3/4] overflow-hidden bg-[#D9D9D9]">
                        <img
                          src={product.imageUrl}
                          alt={product.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className={`h-full w-full object-cover transition-transform duration-300 group-hover:scale-105 ${
                            isSold ? "opacity-70 grayscale-[35%]" : ""
                          }`}
                        />

                        <div className="absolute top-1.5 right-1.5 left-1.5 flex items-center justify-between gap-1 sm:top-2.5 sm:right-2.5 sm:left-2.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-bold shadow-xs sm:px-2.5 sm:py-1 sm:text-[11px] ${statusMeta.badgeClass}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`}
                            />
                            <span className="sm:hidden">{statusMeta.shortLabel}</span>
                            <span className="hidden sm:inline">{statusMeta.label}</span>
                          </span>

                          <div className="flex items-center gap-1">
                            {photoCount > 1 && (
                              <span
                                title={`${photoCount} รูป`}
                                className="flex h-4 w-4 items-center justify-center rounded-full bg-black/55 text-white sm:h-5 sm:w-5"
                              >
                                <Copy className="h-2.5 w-2.5" />
                              </span>
                            )}
                            <span className="rounded-full bg-white/92 px-1.5 py-0.5 font-display text-[9px] font-extrabold text-[#233754] shadow-xs sm:px-2 sm:text-[10px]">
                              {product.code}
                            </span>
                          </div>
                        </div>

                        {isSold && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/22">
                            <span className="rounded-lg bg-[#181715]/88 px-2 py-1 font-display text-[10px] font-extrabold tracking-wider text-white sm:rounded-xl sm:px-3.5 sm:py-1.5 sm:text-xs">
                              SOLD OUT
                            </span>
                          </div>
                        )}

                        {/* Mobile-Only IG-Style Bottom Price & Real Measurement Overlay */}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-1.5 pt-5 pb-1.5 text-white sm:hidden">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-display text-[11px] font-extrabold leading-none">
                              {isSold
                                ? "SOLD"
                                : product.price
                                ? `฿${product.price.toLocaleString()}`
                                : "DM"}
                            </span>
                            <span className="inline-flex max-w-[70px] items-center gap-1 rounded-full bg-black/50 px-1.5 py-0.5 text-[8.5px] font-semibold">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full border border-white/50"
                                style={{ backgroundColor: product.colorHex }}
                              />
                              <span className="truncate">{compactSize}</span>
                            </span>
                          </div>
                        </div>

                        {/* Desktop Category Chip */}
                        <div className="absolute bottom-2.5 left-2.5 hidden sm:block">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#181715]/78 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-xs">
                            {product.group === "bag" ? (
                              <ShoppingBag className="h-3 w-3" />
                            ) : (
                              <Shirt className="h-3 w-3" />
                            )}
                            {product.category}
                          </span>
                        </div>
                      </div>

                      {/* Desktop / Tablet Card Details Footer */}
                      <div className="hidden flex-1 flex-col justify-between p-3 sm:flex">
                        <div>
                          <div className="flex items-center justify-between gap-1.5 text-[11px] text-stone-500">
                            <span className="inline-flex items-center gap-1 font-medium text-stone-700">
                              <span
                                className="h-2.5 w-2.5 rounded-full border border-stone-300"
                                style={{ backgroundColor: product.colorHex }}
                              />
                              สี{product.color}
                            </span>
                            <span className="max-w-[118px] truncate rounded-md bg-[#F4F1EB] px-1.5 py-0.5 text-[10px] font-bold text-stone-700">
                              {compactSize}
                            </span>
                          </div>

                          <h3 className="mt-1.5 line-clamp-2 text-xs font-bold leading-snug text-[#181715] group-hover:underline sm:text-sm">
                            {product.title}
                          </h3>

                          <p className="mt-1 text-[11px] font-medium text-stone-600">
                            {product.size}
                          </p>

                          {product.defectNote && (
                            <p className="mt-1 text-[10px] font-medium text-amber-700">
                              • ตำหนิ: {product.defectNote}
                            </p>
                          )}
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#F1EDE5] pt-2.5">
                          <span className="font-display text-base font-extrabold text-[#181715]">
                            {isSold
                              ? "SOLD"
                              : product.price
                              ? `฿${product.price.toLocaleString()}`
                              : "DM"}
                          </span>

                          {isSold ? (
                            <a
                              href={product.igPermalink}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 rounded-xl bg-stone-100 px-2.5 py-1.5 text-[11px] font-semibold text-stone-600 hover:bg-stone-200"
                            >
                              <Instagram className="h-3 w-3" />
                              <span>ดูโพสต์</span>
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => handleDirectIgOrder(e, product)}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#181715] px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-gradient-to-r hover:from-[#833AB4] hover:via-[#E1306C] hover:to-[#F77737]"
                            >
                              <MessageCircle className="h-3 w-3" />
                              <span>สั่ง IG</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}

            {/* Clean Customer Footer */}
            <footer className="mx-2 mt-8 rounded-3xl border border-[#E6E0D5] bg-white p-5 text-center sm:mx-0 sm:mt-12 sm:text-left">
              <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
                <div className="flex items-center gap-3">
                  <img
                    src="/logo.jpg"
                    alt="สภาพสุภาพ สโตร์"
                    className="h-10 w-10 rounded-xl border border-[#D8C7B8] object-cover"
                  />
                  <div className="text-left">
                    <p className="font-display text-xs font-extrabold text-[#181715] sm:text-sm">
                      สภาพสุภาพ สโตร์ · SAPAPSUPAP.STORE
                    </p>
                    <p className="mt-0.5 text-[11px] text-stone-500">
                      📍 {config.storeLocation || "PRARAM9 Soi43 BKK TH"} · ส่งเอกชน +40฿ (ฝากถุงได้)
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={`https://www.instagram.com/${config.igUsername}/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-full border border-[#D8D0C3] px-3.5 py-2 text-xs font-semibold text-[#181715] transition hover:border-[#181715]"
                  >
                    ดูฟีด IG
                  </a>
                  <a
                    href={`https://ig.me/m/${config.igUsername}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#181715] px-4 py-2 text-xs font-semibold text-white transition hover:bg-stone-800"
                  >
                    <Instagram className="h-3.5 w-3.5" />
                    <span>ทักแชท @{config.igUsername}</span>
                  </a>
                </div>
              </div>
            </footer>
          </div>
        </div>
      </main>

      <ProductModal product={selectedProduct} onClose={() => setSelectedProduct(null)} />
    </div>
  );
}
