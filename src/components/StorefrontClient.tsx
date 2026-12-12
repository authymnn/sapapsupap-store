"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Instagram,
  MapPin,
  MessageCircle,
  RotateCcw,
  Search,
  Shirt,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Truck,
  X,
} from "lucide-react";
import {
  BAG_CATEGORIES,
  BAG_SIZES,
  CLOTHING_SIZES,
  COLOR_PALETTE,
  PANTS_CATEGORIES,
  SHIRT_CATEGORIES,
  STATUS_LABELS,
  STATUS_SOURCE_LABELS,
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

  // Filter states
  const [groupFilter, setGroupFilter] = useState<"all" | ProductGroup>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [colorFilter, setColorFilter] = useState<string>("all");
  const [sizeFilter, setSizeFilter] = useState<string>("all");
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

  const availableCategories = useMemo(() => {
    if (groupFilter === "shirt") return [...SHIRT_CATEGORIES];
    if (groupFilter === "pants") return [...PANTS_CATEGORIES];
    if (groupFilter === "bag") return [...BAG_CATEGORIES];
    const fromData = Array.from(new Set(visibleCatalog.map((p) => p.category)));
    return fromData.length > 0
      ? fromData
      : [...SHIRT_CATEGORIES, ...PANTS_CATEGORIES, ...BAG_CATEGORIES];
  }, [groupFilter, visibleCatalog]);

  const availableSizes = useMemo(() => {
    if (groupFilter === "bag") return [...BAG_SIZES];
    if (groupFilter === "shirt" || groupFilter === "pants") return [...CLOTHING_SIZES];
    return [...CLOTHING_SIZES, ...BAG_SIZES];
  }, [groupFilter]);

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
    return visibleCatalog
      .filter((p) => {
        if (groupFilter !== "all" && p.group !== groupFilter) return false;
        if (categoryFilter !== "all" && p.category !== categoryFilter) return false;
        if (colorFilter !== "all" && p.color !== colorFilter) return false;
        if (sizeFilter !== "all" && p.size !== sizeFilter) return false;
        if (styleFilter !== "all" && !p.styles.includes(styleFilter)) return false;
        if (statusFilter !== "all" && p.status !== statusFilter) return false;
        if (q) {
          const hay = `${p.code} ${p.title} ${p.category} ${p.color} ${p.size} ${p.measurements} ${p.styles.join(" ")} ${p.rawCaption}`.toLowerCase();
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
    categoryFilter,
    colorFilter,
    sizeFilter,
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

  const hasActiveFilters =
    groupFilter !== "all" ||
    categoryFilter !== "all" ||
    colorFilter !== "all" ||
    sizeFilter !== "all" ||
    styleFilter !== "all" ||
    statusFilter !== "all" ||
    searchQuery.trim() !== "";

  const resetFilters = () => {
    setGroupFilter("all");
    setCategoryFilter("all");
    setColorFilter("all");
    setSizeFilter("all");
    setStyleFilter("all");
    setStatusFilter("all");
    setSearchQuery("");
  };

  const handleGroupChange = (next: "all" | ProductGroup) => {
    setGroupFilter(next);
    setCategoryFilter("all");
    setSizeFilter("all");
  };

  const handleDirectIgOrder = async (e: React.MouseEvent, product: ProductRecord) => {
    e.stopPropagation();
    const msg = `สวัสดีครับ สนใจ [${product.code}] ${product.title} (${product.measurements}${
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
        <div className="fixed right-4 bottom-5 z-50 flex max-w-md items-center gap-2.5 rounded-2xl bg-[#181715] px-4 py-3 text-xs font-medium text-white shadow-xl sm:text-sm">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 pt-6 pb-20 sm:px-6 lg:px-8">
        {/* Editorial Hero with Real Store Logo & Info */}
        <section className="rounded-3xl border border-[#E6E0D5] bg-gradient-to-br from-white via-[#FCFBF8] to-[#F3EFE6] p-5 shadow-2xs sm:p-8">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="flex max-w-2xl items-start gap-4 sm:gap-5">
              <img
                src="/logo.jpg"
                alt="สภาพสุภาพ สโตร์"
                className="hidden h-20 w-20 shrink-0 rounded-2xl border border-[#D8C7B8] object-cover shadow-sm sm:block sm:h-24 sm:w-24"
              />
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full border border-[#E2DCD1] bg-white px-3 py-1 text-xs font-semibold text-stone-700">
                  <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                  <span>LOT 238 ล่าสุดจาก @{config.igUsername} · กรองสี ไซส์ และตัวว่างได้เลย</span>
                </div>
                <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-[#181715] sm:text-4xl">
                  เลือกดูสินค้าที่ชอบ แล้วกดสั่งผ่าน{" "}
                  <span className="bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] bg-clip-text text-transparent">
                    Instagram
                  </span>{" "}
                  ได้ทันที
                </h1>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-stone-600 sm:text-sm">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-[#233754]" />
                    {config.storeLocation || "PRARAM9 Soi43 BKK TH"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Truck className="h-3.5 w-3.5 text-[#233754]" />
                    {config.shippingNote || "ส่งเอกชน +40฿ (ไม่จำกัดชิ้น · ฝากถุงได้)"}
                  </span>
                </div>
              </div>
            </div>

            {/* Live Catalog Summary Pills */}
            <div className="flex flex-wrap items-center gap-2.5">
              {stats.shirts > 0 && (
                <div className="rounded-2xl border border-[#E6E0D5] bg-white px-4 py-2.5 text-center">
                  <p className="font-display text-lg font-extrabold text-[#181715]">
                    {stats.shirts}
                  </p>
                  <p className="text-[11px] font-medium text-stone-500">เสื้อ</p>
                </div>
              )}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white px-4 py-2.5 text-center">
                <p className="font-display text-lg font-extrabold text-[#181715]">{stats.pants}</p>
                <p className="text-[11px] font-medium text-stone-500">กางเกง</p>
              </div>
              <div className="rounded-2xl border border-[#E6E0D5] bg-white px-4 py-2.5 text-center">
                <p className="font-display text-lg font-extrabold text-[#181715]">{stats.bags}</p>
                <p className="text-[11px] font-medium text-stone-500">กระเป๋า</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setStatusFilter(statusFilter === "available" ? "all" : "available")
                }
                className={`rounded-2xl border px-4 py-2.5 text-center transition ${
                  statusFilter === "available"
                    ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                    : "border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:border-emerald-400"
                }`}
              >
                <p className="font-display text-lg font-extrabold">{stats.available}</p>
                <p className="text-[11px] font-medium">
                  {statusFilter === "available" ? "กำลังดูตัวว่าง ✓" : "ดูเฉพาะตัวว่าง"}
                </p>
              </button>
            </div>
          </div>
        </section>

        {/* Smart Filter Bar */}
        <section className="mt-6 rounded-3xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleGroupChange("all")}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition sm:text-sm ${
                  groupFilter === "all"
                    ? "bg-[#181715] text-white shadow-xs"
                    : "bg-[#F4F1EB] text-stone-700 hover:bg-[#EAE4D9]"
                }`}
              >
                <span>ทั้งหมด ({stats.total})</span>
              </button>
              <button
                type="button"
                onClick={() => handleGroupChange("shirt")}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition sm:text-sm ${
                  groupFilter === "shirt"
                    ? "bg-[#181715] text-white shadow-xs"
                    : "bg-[#F4F1EB] text-stone-700 hover:bg-[#EAE4D9]"
                }`}
              >
                <Shirt className="h-3.5 w-3.5" />
                <span>เสื้อ ({stats.shirts})</span>
              </button>
              <button
                type="button"
                onClick={() => handleGroupChange("pants")}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition sm:text-sm ${
                  groupFilter === "pants"
                    ? "bg-[#181715] text-white shadow-xs"
                    : "bg-[#F4F1EB] text-stone-700 hover:bg-[#EAE4D9]"
                }`}
              >
                <span>กางเกง ({stats.pants})</span>
              </button>
              <button
                type="button"
                onClick={() => handleGroupChange("bag")}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition sm:text-sm ${
                  groupFilter === "bag"
                    ? "bg-[#181715] text-white shadow-xs"
                    : "bg-[#F4F1EB] text-stone-700 hover:bg-[#EAE4D9]"
                }`}
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                <span>กระเป๋า ({stats.bags})</span>
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-2 sm:flex-row md:max-w-md">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหารหัส L238, ขาบาน, ย่าม, โท้ท..."
                  className="w-full rounded-2xl border border-[#E2DCD1] bg-[#FAF8F4] py-2 pr-3 pl-9 text-sm text-[#181715] placeholder:text-stone-400 focus:border-[#181715] focus:bg-white focus:outline-none"
                />
              </div>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                aria-label="เรียงลำดับสินค้า"
                className="rounded-2xl border border-[#E2DCD1] bg-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-stone-700 focus:border-[#181715] focus:bg-white focus:outline-none"
              >
                <option value="newest">ล่าสุดจาก IG</option>
                <option value="price_asc">ราคา: น้อย → มาก</option>
                <option value="price_desc">ราคา: มาก → น้อย</option>
              </select>
            </div>
          </div>

          {/* Dropdown Filters Row */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-[#EFECE5] pt-4 sm:grid-cols-3 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-stone-500">
                ประเภทสินค้า
              </label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-sm font-medium text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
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
              <label className="mb-1 block text-[11px] font-semibold text-stone-500">
                โทนสี (Color)
              </label>
              <select
                value={colorFilter}
                onChange={(e) => setColorFilter(e.target.value)}
                className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-sm font-medium text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
              >
                <option value="all">ทุกสี</option>
                {availableColors.map((c) => (
                  <option key={c.name} value={c.name}>
                    สี{c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-stone-500">
                {groupFilter === "bag" ? "ขนาดกระเป๋า" : "ไซส์ / ขนาด"}
              </label>
              <select
                value={sizeFilter}
                onChange={(e) => setSizeFilter(e.target.value)}
                className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-sm font-medium text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
              >
                <option value="all">ทุกไซส์</option>
                {availableSizes.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-stone-500">
                สไตล์ / ใส่แบบไหน
              </label>
              <select
                value={styleFilter}
                onChange={(e) => setStyleFilter(e.target.value)}
                className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-sm font-medium text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
              >
                <option value="all">ทุกสไตล์</option>
                {availableStyles.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-span-2 sm:col-span-1">
              <label className="mb-1 block text-[11px] font-semibold text-stone-500">
                สถานะ (ว่าง / ขายแล้ว)
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as "all" | StockStatus)}
                className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-sm font-medium text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
              >
                <option value="all">ทั้งหมด (รวมขายแล้ว)</option>
                <option value="available">ตัวว่างพร้อมส่งเท่านั้น</option>
                <option value="reserved">ติดจอง</option>
                <option value="sold">ขายแล้ว (SOLD)</option>
              </select>
            </div>
          </div>

          {/* Quick Color Swatch Strip */}
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-stone-500">
                <SlidersHorizontal className="h-3 w-3" />
                เลือกสีด่วน:
              </span>
              {availableColors.map((c) => {
                const active = colorFilter === c.name;
                return (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => setColorFilter(active ? "all" : c.name)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? "border-[#181715] bg-[#181715] text-white"
                        : "border-[#E6E0D5] bg-[#FAF8F4] text-stone-700 hover:border-stone-400"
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

            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-stone-600">
                แสดง {filteredProducts.length} จาก {visibleCatalog.length} รายการ
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-stone-700 transition hover:bg-[#181715] hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  ล้างตัวกรอง
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Product Grid */}
        {filteredProducts.length === 0 ? (
          <div className="mt-8 rounded-3xl border border-dashed border-[#D6CEC0] bg-white px-6 py-16 text-center">
            <p className="text-lg font-bold text-[#181715]">
              ไม่พบสินค้าที่ตรงกับตัวกรองที่เลือก
            </p>
            <p className="mt-1 text-sm text-stone-500">
              ลองเปลี่ยนหมวด สี ไซส์ หรือกดล้างตัวกรองเพื่อดูสินค้าทั้งหมดใน LOT ล่าสุด
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#181715] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-stone-800"
            >
              <X className="h-4 w-4" />
              แสดงสินค้าทั้งหมด
            </button>
          </div>
        ) : (
          <section className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {filteredProducts.map((product) => {
              const statusMeta = STATUS_LABELS[product.status];
              const isSold = product.status === "sold";
              return (
                <article
                  key={product.id}
                  onClick={() => setSelectedProduct(product)}
                  className="group flex cursor-pointer flex-col overflow-hidden rounded-3xl border border-[#E6E0D5] bg-white shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-[#C9BFAF] hover:shadow-md"
                >
                  {/* 3:4 Portrait Image matching real @sapapsupap.store photography */}
                  <div className="relative aspect-[3/4] overflow-hidden bg-[#D9D9D9]">
                    <img
                      src={product.imageUrl}
                      alt={product.title}
                      className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 ${
                        isSold ? "opacity-75 grayscale-[30%]" : ""
                      }`}
                    />

                    <div className="absolute top-3 right-3 left-3 flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold shadow-xs ${statusMeta.badgeClass}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                        {statusMeta.label}
                      </span>
                      <span className="rounded-full bg-white/95 px-2.5 py-1 font-display text-[11px] font-extrabold text-[#233754] shadow-xs backdrop-blur-xs">
                        {product.code}
                      </span>
                    </div>

                    {isSold && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/20">
                        <div className="rounded-2xl bg-[#181715]/88 px-4 py-2 text-center text-white backdrop-blur-xs">
                          <p className="font-display text-sm font-extrabold tracking-widest">
                            SOLD OUT
                          </p>
                          <p className="text-[10px] text-stone-300">
                            {STATUS_SOURCE_LABELS[product.statusSource]}
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="absolute bottom-3 left-3">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#181715]/78 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-xs">
                        {product.group === "bag" ? (
                          <ShoppingBag className="h-3 w-3" />
                        ) : (
                          <Shirt className="h-3 w-3" />
                        )}
                        {product.category}
                      </span>
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs text-stone-500">
                        <span className="inline-flex items-center gap-1.5 font-medium text-stone-700">
                          <span
                            className="h-3 w-3 rounded-full border border-stone-300"
                            style={{ backgroundColor: product.colorHex }}
                          />
                          สี{product.color}
                        </span>
                        <span className="rounded-md bg-[#F4F1EB] px-2 py-0.5 text-[11px] font-bold text-stone-700">
                          {product.size}
                        </span>
                      </div>

                      <h3 className="mt-2 line-clamp-2 text-sm font-bold leading-snug text-[#181715] group-hover:underline">
                        {product.title}
                      </h3>

                      <p className="mt-1 text-xs text-stone-500">{product.measurements}</p>

                      {product.defectNote && (
                        <p className="mt-1 text-[11px] font-medium text-amber-700">
                          • ตำหนิ: {product.defectNote}
                        </p>
                      )}

                      <div className="mt-2.5 flex flex-wrap gap-1">
                        {product.styles.slice(0, 3).map((st) => (
                          <span
                            key={st}
                            className="rounded-full bg-[#FAF8F4] px-2 py-0.5 text-[10px] font-medium text-stone-600 ring-1 ring-[#EAE4D9]"
                          >
                            {st}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#F1EDE5] pt-3">
                      <div>
                        <p className="font-display text-lg font-extrabold text-[#181715]">
                          {isSold
                            ? "SOLD"
                            : product.price
                            ? `฿${product.price.toLocaleString()}`
                            : "DM ถามราคา"}
                        </p>
                      </div>

                      {isSold ? (
                        <a
                          href={product.igPermalink}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 rounded-xl bg-stone-100 px-3 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-200"
                        >
                          <Instagram className="h-3.5 w-3.5" />
                          <span>ดูโพสต์ IG</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => handleDirectIgOrder(e, product)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-3 py-2 text-xs font-bold text-white transition hover:bg-gradient-to-r hover:from-[#833AB4] hover:via-[#E1306C] hover:to-[#F77737]"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>สั่งทาง IG</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {/* Clean Customer-Only Footer */}
        <footer className="mt-14 rounded-3xl border border-[#E6E0D5] bg-white p-6 text-center sm:text-left">
          <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
            <div className="flex items-center gap-3">
              <img
                src="/logo.jpg"
                alt="สภาพสุภาพ สโตร์"
                className="h-11 w-11 rounded-xl border border-[#D8C7B8] object-cover"
              />
              <div>
                <p className="font-display text-sm font-extrabold text-[#181715]">
                  สภาพสุภาพ สโตร์ · SAPAPSUPAP.STORE
                </p>
                <p className="mt-0.5 text-xs text-stone-500">
                  📍 {config.storeLocation || "PRARAM9 Soi43 BKK TH"} ·{" "}
                  {config.shippingNote || "ส่งเอกชน +40฿ (ไม่จำกัดชิ้น · ฝากถุงได้)"}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <a
                href={`https://www.instagram.com/${config.igUsername}/`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-full border border-[#D8D0C3] px-4 py-2 text-xs font-semibold text-[#181715] transition hover:border-[#181715]"
              >
                ดูฟีด Instagram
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
      </main>

      <ProductModal product={selectedProduct} onClose={() => setSelectedProduct(null)} />
    </div>
  );
}
