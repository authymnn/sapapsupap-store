"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Instagram,
  MapPin,
  MessageCircle,
  Plus,
  RotateCcw,
  Search,
  Shirt,
  ShoppingBag,
  SlidersHorizontal,
  Truck,
  X,
} from "lucide-react";
import {
  ALL_SIZE_FILTER_OPTIONS,
  BAG_CARRY_OPTIONS,
  BAG_CATEGORIES,
  BAG_SIZE_OPTIONS,
  CLOTHING_SIZE_OPTIONS,
  HAT_CATEGORIES,
  HAT_HEAD_SIZE_OPTIONS,
  HAT_SIZE_OPTIONS,
  HAT_TYPE_OPTIONS,
  MAIN_COLOR_FILTER_OPTIONS,
  MAIN_COLOR_NAMES,
  PANTS_CATEGORIES,
  PANTS_LENGTH_OPTIONS,
  SHIRT_CATEGORIES,
  SHIRT_SLEEVE_OPTIONS,
  STATUS_LABELS,
  WAIST_FILTER_OPTIONS,
} from "@/lib/constants";
import {
  computeStorefrontCounts,
  type StorefrontBootstrapStats,
} from "@/lib/catalog-projection";
import { sendAnalyticsHeartbeat, trackAnalyticsEvent } from "@/lib/analytics-client";
import { getThumbUrl } from "@/lib/image-url";
import { prefetchIgMedia } from "@/lib/media-cache";
import type { ProductGroup, ProductRecord, StockStatus, StoreConfig } from "@/lib/types";
import { CartDrawer } from "./CartDrawer";
import { Navbar } from "./Navbar";
import { ProductModal } from "./ProductModal";

const PAGE_STEP = 21; // 7 complete 3-col rows on mobile (~20 posts per load!)
const CART_STORAGE_KEY = "sapap_cart_v1";

interface StorefrontClientProps {
  initialProducts: ProductRecord[];
  initialConfig: StoreConfig;
  initialStats?: StorefrontBootstrapStats;
  previewMode?: boolean;
}

export function StorefrontClient({
  initialProducts,
  initialConfig,
  initialStats,
  previewMode = false,
}: StorefrontClientProps) {
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts);
  const [config, setConfig] = useState<StoreConfig>(initialConfig);
  const [toast, setToast] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<ProductRecord | null>(null);
  const [cartItems, setCartItems] = useState<ProductRecord[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartLaunchMode, setCartLaunchMode] = useState<"ig" | "web">("web");
  const [cartLaunchStep, setCartLaunchStep] = useState<"cart" | "customer">("cart");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
  const [fullCatalogLoaded, setFullCatalogLoaded] = useState(
    previewMode || !initialStats || initialStats.total <= initialProducts.length
  );
  const [loadingFullCatalog, setLoadingFullCatalog] = useState(false);
  const catalogFetchStartedRef = useRef(false);
  const activePendingIdsRef = useRef<Set<string>>(new Set());
  const pageViewTrackedRef = useRef(false);

  // Track real customer storefront visits + 60s online heartbeat (skipped in admin preview)
  useEffect(() => {
    if (previewMode) return;
    if (!pageViewTrackedRef.current) {
      pageViewTrackedRef.current = true;
      trackAnalyticsEvent("page_view", { path: "/" });
    }
    const timer = window.setInterval(() => {
      sendAnalyticsHeartbeat("/");
    }, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        sendAnalyticsHeartbeat("/");
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [previewMode]);

  // When embedded in Admin Preview Mode, stay live-synced with admin state edits
  useEffect(() => {
    if (previewMode) {
      setProducts(initialProducts);
      setConfig(initialConfig);
    }
  }, [previewMode, initialProducts, initialConfig]);

  // Filter states (Context-aware per product group: เสื้อ / กางเกง / กระเป๋า / หมวก!)
  const [groupFilter, setGroupFilter] = useState<"all" | ProductGroup>("all");
  const [lotFilter, setLotFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [colorFilter, setColorFilter] = useState<string>("all");
  const [sizeFilter, setSizeFilter] = useState<string>("all");
  const [sleeveFilter, setSleeveFilter] = useState<string>("all");
  const [pantsLengthFilter, setPantsLengthFilter] = useState<string>("all");
  const [waistFilter, setWaistFilter] = useState<string>("all");
  const [bagCarryFilter, setBagCarryFilter] = useState<string>("all");
  const [headSizeFilter, setHeadSizeFilter] = useState<string>("all");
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

  // Restore saved cart from localStorage on client mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (item): item is ProductRecord =>
            Boolean(item && typeof item.id === "string" && typeof item.igPermalink === "string")
        );
        if (valid.length > 0) setCartItems(valid);
      }
    } catch {
      // ignore corrupted storage
    }
  }, []);

  // Persist cart changes to localStorage
  useEffect(() => {
    try {
      if (cartItems.length === 0) {
        localStorage.removeItem(CART_STORAGE_KEY);
      } else {
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartItems));
      }
    } catch {
      // ignore storage quota errors
    }
  }, [cartItems]);

  // Keep cart items synced with live catalog (refresh image URLs and drop newly-SOLD items)
  useEffect(() => {
    if (products.length === 0) return;
    setCartItems((prev) => {
      if (prev.length === 0) return prev;
      const byId = new Map(products.map((p) => [p.id, p]));
      let changed = false;
      const next: ProductRecord[] = [];
      for (const item of prev) {
        const fresh = byId.get(item.id);
        if (fresh) {
          if (
            fresh.status === "sold" ||
            (fresh.status === "reserved" && !activePendingIdsRef.current.has(item.id))
          ) {
            changed = true;
            continue;
          }
          if (fresh.imageUrl !== item.imageUrl || fresh.price !== item.price) {
            changed = true;
            next.push(fresh);
            continue;
          }
        }
        next.push(item);
      }
      return changed ? next : prev;
    });
  }, [products]);

  const cartIdSet = useMemo(() => new Set(cartItems.map((i) => i.id)), [cartItems]);

  const cartSubtotal = useMemo(
    () => cartItems.reduce((sum, item) => sum + (item.price ?? 0), 0),
    [cartItems]
  );

  const openProductModal = useCallback(
    (product: ProductRecord) => {
      setSelectedProduct(product);
      if (!previewMode) {
        trackAnalyticsEvent("product_view", {
          productId: product.id,
          productCode: product.code,
        });
      }
    },
    [previewMode]
  );

  const toggleCartItem = useCallback(
    (product: ProductRecord) => {
      if (product.status === "sold") {
        showToast(`[${product.code}] ขายแล้ว ไม่สามารถเพิ่มลงตะกร้าได้`);
        return;
      }
      if (product.status === "reserved" && !activePendingIdsRef.current.has(product.id)) {
        showToast(`[${product.code}] ติดจองอยู่ กรุณาทักแอดมินเพื่อสอบถาม/ต่อคิวครับ`);
        return;
      }
      const alreadyInCart = cartIdSet.has(product.id);
      if (alreadyInCart) {
        showToast(`นำ [${product.code}] ออกจากตะกร้าแล้ว`);
        setCartItems((prev) => prev.filter((i) => i.id !== product.id));
      } else {
        if (!previewMode) {
          trackAnalyticsEvent("add_to_cart", {
            productId: product.id,
            productCode: product.code,
          });
        }
        setCartItems((prev) => {
          if (prev.some((i) => i.id === product.id)) return prev;
          const next = [...prev, product];
          showToast(`เพิ่ม [${product.code}] ลงตะกร้าแล้ว (รวม ${next.length} ชิ้น)`);
          return next;
        });
      }
    },
    [cartIdSet, previewMode, showToast]
  );

  const removeCartItem = useCallback((productId: string) => {
    setCartItems((prev) => {
      const next = prev.filter((i) => i.id !== productId);
      if (next.length === 0) setCartOpen(false);
      return next;
    });
  }, []);

  const clearCart = useCallback(() => {
    setCartItems([]);
    setCartOpen(false);
    showToast("ล้างตะกร้าเรียบร้อยแล้ว");
  }, [showToast]);

  const ensureFullCatalogLoaded = useCallback(async () => {
    if (fullCatalogLoaded || catalogFetchStartedRef.current) return;
    catalogFetchStartedRef.current = true;
    setLoadingFullCatalog(true);
    try {
      const v = initialStats?.locksVersion
        ? `?v=${encodeURIComponent(initialStats.locksVersion)}`
        : "";
      const res = await fetch(`/api/catalog${v}`, { cache: "no-store" });
      if (!res.ok) {
        catalogFetchStartedRef.current = false;
        return;
      }
      const data = await res.json();
      if (Array.isArray(data.products) && data.products.length > 0) {
        setProducts(data.products);
        if (data.config) setConfig(data.config);
        setFullCatalogLoaded(true);
      }
    } catch {
      catalogFetchStartedRef.current = false;
    } finally {
      setLoadingFullCatalog(false);
    }
  }, [fullCatalogLoaded]);

  // Quietly hydrate full compact catalog (~55KB gzipped from Edge CDN) after first paint!
  useEffect(() => {
    if (fullCatalogLoaded) return;
    const timer = window.setTimeout(() => {
      void ensureFullCatalogLoaded();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [fullCatalogLoaded, ensureFullCatalogLoaded]);

  const visibleCatalog = useMemo(
    () => products.filter((p) => p.isProduct && !p.hiddenByAdmin),
    [products]
  );

  // Show ONLY LOTs that still have at least 1 available item (hide 100%-sold-out LOTs!)
  const availableLots = useMemo(() => {
    if (!fullCatalogLoaded && initialStats) return initialStats.availableLots;
    const lots = Array.from(
      new Set(
        visibleCatalog
          .filter((p) => p.status === "available" || p.status === "reserved")
          .map((p) => p.lotCode || p.code.match(/^(L\d+)/i)?.[1]?.toUpperCase())
          .filter((x): x is string => Boolean(x))
      )
    );
    return lots.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [visibleCatalog, fullCatalogLoaded, initialStats]);

  const availableCategories = useMemo(() => {
    if (groupFilter === "shirt") return [...SHIRT_CATEGORIES];
    if (groupFilter === "pants") return [...PANTS_CATEGORIES];
    if (groupFilter === "bag") return [...BAG_CATEGORIES];
    if (groupFilter === "hat") return [...HAT_CATEGORIES];
    if (!fullCatalogLoaded && initialStats) return initialStats.availableCategories;
    const fromData = Array.from(new Set(visibleCatalog.map((p) => p.category)));
    return fromData.length > 0
      ? fromData
      : [...SHIRT_CATEGORIES, ...PANTS_CATEGORIES, ...BAG_CATEGORIES, ...HAT_CATEGORIES];
  }, [groupFilter, visibleCatalog, fullCatalogLoaded, initialStats]);

  const availableSizeOptions = useMemo(() => {
    if (groupFilter === "bag") return [...BAG_SIZE_OPTIONS];
    if (groupFilter === "hat") return [...HAT_SIZE_OPTIONS];
    if (groupFilter === "shirt" || groupFilter === "pants") return [...CLOTHING_SIZE_OPTIONS];
    return [...ALL_SIZE_FILTER_OPTIONS];
  }, [groupFilter]);

  const availableStyles = useMemo(() => {
    if (!fullCatalogLoaded && initialStats) return initialStats.availableStyles;
    const styleSet = new Set<string>();
    visibleCatalog.forEach((p) => p.styles.forEach((s) => styleSet.add(s)));
    return Array.from(styleSet);
  }, [visibleCatalog, fullCatalogLoaded, initialStats]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleCatalog
      .filter((p) => {
        if (groupFilter !== "all" && p.group !== groupFilter) return false;
        if (lotFilter !== "all") {
          const itemLot = p.lotCode || p.code.match(/^(L\d+)/i)?.[1]?.toUpperCase();
          if (itemLot !== lotFilter) return false;
        }
        if (categoryFilter !== "all" && p.category !== categoryFilter) return false;
        if (colorFilter !== "all") {
          if (colorFilter === "อื่นๆ") {
            if (MAIN_COLOR_NAMES.has(p.color)) return false;
          } else if (p.color !== colorFilter) {
            return false;
          }
        }
        if (sizeFilter !== "all") {
          const buckets = p.standardSizes ?? [];
          if (!buckets.includes(sizeFilter) && p.size !== sizeFilter) return false;
        }
        if (groupFilter === "shirt" && sleeveFilter !== "all") {
          if (p.sleeveLength !== sleeveFilter) return false;
        }
        if (groupFilter === "pants" && pantsLengthFilter !== "all") {
          if (p.pantsLength !== pantsLengthFilter) return false;
        }
        if (groupFilter === "pants" && waistFilter !== "all") {
          const wOpt = WAIST_FILTER_OPTIONS.find((w) => w.id === waistFilter);
          if (wOpt) {
            if (p.waistMin === undefined && p.waistMax === undefined) return false;
            const pMin = p.waistMin ?? p.waistMax ?? 0;
            const pMax = p.waistMax ?? p.waistMin ?? 0;
            if (pMin > wOpt.max || pMax < wOpt.min) return false;
          }
        }
        if (groupFilter === "bag" && bagCarryFilter !== "all") {
          if (p.bagCarryType !== bagCarryFilter) return false;
        }
        if (groupFilter === "hat" && headSizeFilter !== "all") {
          const hOpt = HAT_HEAD_SIZE_OPTIONS.find((h) => h.id === headSizeFilter);
          if (hOpt) {
            let hMin = p.headMinCm;
            let hMax = p.headMaxCm;
            if (hMin === undefined && hMax === undefined) {
              const cmMatch = `${p.size} ${p.measurements}`.match(/(\d{2})(?:\s*[-–~]\s*(\d{2}))?\s*cm/i);
              if (cmMatch) {
                hMin = Number(cmMatch[1]);
                hMax = cmMatch[2] ? Number(cmMatch[2]) : hMin;
              }
            }
            if (hMin === undefined && hMax === undefined) return false;
            const lo = hMin ?? hMax ?? 0;
            const hi = hMax ?? hMin ?? 0;
            if (lo > hOpt.max || hi < hOpt.min) return false;
          }
        }
        if (styleFilter !== "all" && !p.styles.includes(styleFilter)) return false;
        if (statusFilter !== "all" && p.status !== statusFilter) return false;
        if (q) {
          const hay = `${p.code} ${p.lotCode || ""} ${p.title} ${p.category} ${p.color} ${p.size} ${p.measurements} ${p.sleeveLength || ""} ${p.pantsLength || ""} ${p.bagCarryType || ""} ${(p.standardSizes ?? []).join(" ")} ${p.styles.join(" ")} ${p.rawCaption}`.toLowerCase();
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
    sizeFilter,
    sleeveFilter,
    pantsLengthFilter,
    waistFilter,
    bagCarryFilter,
    headSizeFilter,
    styleFilter,
    statusFilter,
    searchQuery,
    sortBy,
  ]);

  useEffect(() => {
    setVisibleCount(PAGE_STEP);
    if (
      !fullCatalogLoaded &&
      (groupFilter !== "all" ||
        lotFilter !== "all" ||
        categoryFilter !== "all" ||
        colorFilter !== "all" ||
        sizeFilter !== "all" ||
        sleeveFilter !== "all" ||
        pantsLengthFilter !== "all" ||
        waistFilter !== "all" ||
        bagCarryFilter !== "all" ||
        headSizeFilter !== "all" ||
        styleFilter !== "all" ||
        statusFilter !== (initialConfig.hideSoldByDefault ? "available" : "all") ||
        searchQuery.trim() !== "" ||
        sortBy !== "newest")
    ) {
      void ensureFullCatalogLoaded();
    }
  }, [
    groupFilter,
    lotFilter,
    categoryFilter,
    colorFilter,
    sizeFilter,
    sleeveFilter,
    pantsLengthFilter,
    waistFilter,
    bagCarryFilter,
    headSizeFilter,
    styleFilter,
    statusFilter,
    searchQuery,
    sortBy,
    fullCatalogLoaded,
    ensureFullCatalogLoaded,
    initialConfig.hideSoldByDefault,
  ]);

  const displayedProducts = useMemo(
    () => filteredProducts.slice(0, visibleCount),
    [filteredProducts, visibleCount]
  );

  const stats = useMemo(() => {
    if (!fullCatalogLoaded && initialStats) {
      return initialStats;
    }
    const counts = computeStorefrontCounts(products, config);
    return {
      total: counts.loadedTotal,
      displayTotal: counts.displayTotal,
      displaySold: counts.displaySold,
      shirts: counts.shirts,
      pants: counts.pants,
      bags: counts.bags,
      hats: counts.hats,
      available: counts.available,
      reserved: counts.reserved,
      sold: counts.loadedSold,
    };
  }, [products, config, fullCatalogLoaded, initialStats]);

  const activeAdvancedFilterCount = [
    lotFilter !== "all",
    categoryFilter !== "all",
    styleFilter !== "all",
    sleeveFilter !== "all",
    pantsLengthFilter !== "all",
    waistFilter !== "all",
    bagCarryFilter !== "all",
    headSizeFilter !== "all",
    searchQuery.trim() !== "",
    sortBy !== "newest",
  ].filter(Boolean).length;

  const hasActiveFilters =
    groupFilter !== "all" ||
    lotFilter !== "all" ||
    categoryFilter !== "all" ||
    colorFilter !== "all" ||
    sizeFilter !== "all" ||
    sleeveFilter !== "all" ||
    pantsLengthFilter !== "all" ||
    waistFilter !== "all" ||
    bagCarryFilter !== "all" ||
    headSizeFilter !== "all" ||
    styleFilter !== "all" ||
    statusFilter !== "all" ||
    searchQuery.trim() !== "";

  const resetFilters = () => {
    setGroupFilter("all");
    setLotFilter("all");
    setCategoryFilter("all");
    setColorFilter("all");
    setSizeFilter("all");
    setSleeveFilter("all");
    setPantsLengthFilter("all");
    setWaistFilter("all");
    setBagCarryFilter("all");
    setHeadSizeFilter("all");
    setStyleFilter("all");
    setStatusFilter("all");
    setSortBy("newest");
    setSearchQuery("");
  };

  const handleGroupChange = (next: "all" | ProductGroup) => {
    setGroupFilter(next);
    setCategoryFilter("all");
    setSizeFilter("all");
    setSleeveFilter("all");
    setPantsLengthFilter("all");
    setWaistFilter("all");
    setBagCarryFilter("all");
    setHeadSizeFilter("all");
  };

  const handleDirectIgOrder = async (e: React.MouseEvent, product: ProductRecord) => {
    e.stopPropagation();
    const isReserved = product.status === "reserved";
    const msg = isReserved
      ? `สวัสดีครับ สอบถาม [${product.code}] ${product.title} (${product.size}) เห็นขึ้นติดจองอยู่ ยังต่อคิว/หลุดจองไหมครับ? ${product.igPermalink}`
      : `สวัสดีครับ สนใจ [${product.code}] ${product.title} (${product.size}${
          product.price ? ` · ฿${product.price.toLocaleString()}` : ""
        }) ยังว่างอยู่ไหมครับ? ${product.igPermalink}`;
    try {
      await navigator.clipboard.writeText(msg);
      showToast(
        isReserved
          ? `คัดลอกข้อความสอบถามคิว [${product.code}] แล้ว! กดวางในแชท @${product.igUsername} ได้เลย`
          : `คัดลอกรหัส [${product.code}] แล้ว! กดวางในแชท @${product.igUsername} ได้เลย`
      );
    } catch {
      showToast(`กำลังเปิดแชท @${product.igUsername}...`);
    }
    window.open(`https://ig.me/m/${product.igUsername}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#181715] dark:bg-[#111110] dark:text-[#F3EFE8]">
      <Navbar
        igUsername={config.igUsername}
        lastSyncAt={config.lastSyncAt}
        previewMode={previewMode}
        onLogoClick={resetFilters}
      />

      {toast && (
        <div
          className={`fixed right-3 left-3 z-50 mx-auto flex max-w-md items-center gap-2.5 rounded-2xl bg-[#181715] px-4 py-3 text-xs font-medium text-white shadow-xl sm:right-5 sm:left-auto sm:text-sm dark:bg-[#F3EFE8] dark:text-[#111110] ${
            cartItems.length > 0 ? "bottom-20" : "bottom-5"
          }`}
        >
          <Check className="h-4 w-4 shrink-0 text-emerald-400 dark:text-emerald-600" />
          <span>{toast}</span>
        </div>
      )}

      {/* ==================== COMPACT IG-STYLE PROFILE HEADER (No L238 badge) ==================== */}
      <section className="border-b border-[#EAE4D9] bg-white dark:border-[#272522] dark:bg-[#171614]">
        <div className="mx-auto max-w-7xl px-3 py-3 sm:px-6 sm:py-5 lg:px-8">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            <div className="flex min-w-0 items-center gap-3 sm:gap-4">
              <img
                src="/logo.jpg"
                alt="สภาพสุภาพ สโตร์"
                className="h-12 w-12 shrink-0 rounded-full border-2 border-[#D8C7B8] object-cover shadow-xs sm:h-16 sm:w-16 dark:border-[#4A433B]"
              />
              <div className="min-w-0">
                <h1 className="truncate text-base font-bold text-[#181715] sm:text-xl dark:text-[#F5F2EB]">
                  สภาพสุภาพ.สโตร์
                </h1>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-stone-600 sm:text-xs dark:text-stone-400">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3 text-[#233754] dark:text-[#C9B7A2]" />
                    {config.storeLocation || "PRARAM9 Soi43 BKK TH"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Truck className="h-3 w-3 text-[#233754] dark:text-[#C9B7A2]" />
                    ส่ง +40฿ (ไม่จำกัดชิ้น)
                  </span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center sm:flex sm:shrink-0 sm:items-center sm:gap-2.5">
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className={`rounded-xl px-2 py-1 transition sm:px-3 sm:py-1.5 ${
                  statusFilter === "all"
                    ? "bg-[#181715] text-white shadow-xs dark:bg-[#F3EFE8] dark:text-[#111110]"
                    : "bg-[#FAF8F4] text-[#181715] ring-1 ring-[#E6E0D5] hover:bg-[#EFEBE2] dark:bg-[#22201D] dark:text-[#F5F2EB] dark:ring-[#322F2B]"
                }`}
              >
                <p className="font-display text-sm font-semibold sm:text-lg">
                  {stats.displayTotal.toLocaleString()}
                </p>
                <p className="text-[9.5px] font-semibold sm:text-[10px]">รายการทั้งหมด</p>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === "sold" ? "all" : "sold")}
                className={`rounded-xl px-2 py-1 transition sm:px-3 sm:py-1.5 ${
                  statusFilter === "sold"
                    ? "bg-stone-800 text-white shadow-xs dark:bg-stone-200 dark:text-[#111110]"
                    : "bg-stone-100 text-stone-700 ring-1 ring-stone-200 hover:bg-stone-200 dark:bg-[#262421] dark:text-stone-300 dark:ring-[#38342F]"
                }`}
              >
                <p className="font-display text-sm font-semibold sm:text-lg">
                  {stats.displaySold.toLocaleString()}
                </p>
                <p className="text-[9.5px] font-semibold sm:text-[10px]">ขายแล้ว</p>
              </button>

              <button
                type="button"
                onClick={() =>
                  setStatusFilter(statusFilter === "available" ? "all" : "available")
                }
                className={`rounded-xl px-2 py-1 transition sm:px-3 sm:py-1.5 ${
                  statusFilter === "available"
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800"
                }`}
              >
                <p className="font-display text-sm font-semibold sm:text-lg">
                  {stats.available.toLocaleString()}
                </p>
                <p className="text-[9.5px] font-semibold sm:text-[10px]">
                  {statusFilter === "available" ? "ตัวว่าง ✓" : "ตัวว่าง"}
                </p>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== MOBILE / TABLET STICKY TOP FILTER DOCK ==================== */}
      <div
        className={`sticky ${
          previewMode ? "top-12" : "top-[54px] sm:top-16"
        } z-30 border-b border-[#E6E0D5] bg-[#FAF8F4]/96 shadow-2xs backdrop-blur-md lg:hidden dark:border-[#2B2926] dark:bg-[#111110]/96`}
      >
        {/* Sticky Row 1: Filter Drawer + Available + Group Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto px-3 py-2 no-scrollbar">
          <button
            type="button"
            onClick={() => {
              setMobileFiltersOpen((v) => !v);
              void ensureFullCatalogLoaded();
            }}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition ${
              mobileFiltersOpen || activeAdvancedFilterCount > 0
                ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "border-[#D8D0C3] bg-white text-[#181715] dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>กรอง</span>
            {activeAdvancedFilterCount > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-semibold text-[#181715]">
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
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition ${
              statusFilter === "available"
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                statusFilter === "available" ? "bg-white" : "bg-emerald-500"
              }`}
            />
            <span>ตัวว่าง</span>
          </button>

          {(
            [
              { id: "all", label: "ทั้งหมด" },
              { id: "shirt", label: `เสื้อ (${stats.shirts})` },
              { id: "pants", label: `กางเกง (${stats.pants})` },
              { id: "bag", label: `กระเป๋า (${stats.bags})` },
              { id: "hat", label: `หมวก (${stats.hats})` },
            ] as const
          ).map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => handleGroupChange(g.id)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-medium transition ${
                groupFilter === g.id
                  ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                  : "bg-white text-stone-700 ring-1 ring-[#E2DCD1] dark:bg-[#1C1B19] dark:text-stone-300 dark:ring-[#322F2B]"
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>

        {/* Sticky Row 2: Context-Aware Quick Dropdowns tailored to each product group! */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#EFECE5] px-3 py-1.5 no-scrollbar dark:border-[#24221F]">
          {/* Shirt-specific: ความยาวแขน + ประเภทเสื้อ */}
          {groupFilter === "shirt" && (
            <select
              aria-label="เลือกความยาวแขน"
              value={sleeveFilter}
              onChange={(e) => setSleeveFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                sleeveFilter !== "all"
                  ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                  : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
              }`}
            >
              <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                แขน: ทุกแบบ
              </option>
              {SHIRT_SLEEVE_OPTIONS.map((opt) => (
                <option
                  key={opt.id}
                  value={opt.id}
                  className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                >
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {/* Pants-specific: ขายาว/ขาสั้น + รอบเอว (นิ้ว) */}
          {groupFilter === "pants" && (
            <>
              <select
                aria-label="เลือกความยาวขากางเกง"
                value={pantsLengthFilter}
                onChange={(e) => setPantsLengthFilter(e.target.value)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                  pantsLengthFilter !== "all"
                    ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                    : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
                }`}
              >
                <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                  ขา: ขายาว/ขาสั้น
                </option>
                {PANTS_LENGTH_OPTIONS.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                  >
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="เลือกขนาดรอบเอว"
                value={waistFilter}
                onChange={(e) => setWaistFilter(e.target.value)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                  waistFilter !== "all"
                    ? "border-[#233754] bg-[#233754] text-white"
                    : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
                }`}
              >
                <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                  รอบเอว: ทุกเอว
                </option>
                {WAIST_FILTER_OPTIONS.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                  >
                    {opt.label}
                  </option>
                ))}
              </select>
            </>
          )}

          {/* Bag-specific: แบบสะพาย (สะพายข้าง / สะพายหลัง / ถือ / คาดอก) */}
          {groupFilter === "bag" && (
            <select
              aria-label="เลือกรูปแบบกระเป๋า"
              value={bagCarryFilter}
              onChange={(e) => setBagCarryFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                bagCarryFilter !== "all"
                  ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                  : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
              }`}
            >
              <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                แบบสะพาย: ทุกแบบ
              </option>
              {BAG_CARRY_OPTIONS.map((opt) => (
                <option
                  key={opt.id}
                  value={opt.id}
                  className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                >
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {/* Hat-specific: ทรงหมวก + รอบหัว (cm) */}
          {groupFilter === "hat" && (
            <>
              <select
                aria-label="เลือกทรงหมวก"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                  categoryFilter !== "all"
                    ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                    : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
                }`}
              >
                <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                  ทรงหมวก: ทุกทรง
                </option>
                {HAT_TYPE_OPTIONS.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                  >
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="เลือกขนาดรอบหัว"
                value={headSizeFilter}
                onChange={(e) => setHeadSizeFilter(e.target.value)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                  headSizeFilter !== "all"
                    ? "border-[#233754] bg-[#233754] text-white"
                    : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
                }`}
              >
                <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                  รอบหัว: ทุกขนาด
                </option>
                {HAT_HEAD_SIZE_OPTIONS.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                  >
                    {opt.label}
                  </option>
                ))}
              </select>
            </>
          )}

          {/* Category quick picker when a specific group (other than hat) is chosen */}
          {groupFilter !== "all" && groupFilter !== "hat" && (
            <select
              aria-label="เลือกประเภทย่อย"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                categoryFilter !== "all"
                  ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                  : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
              }`}
            >
              <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                ประเภท: ทั้งหมด
              </option>
              {availableCategories.map((cat) => (
                <option
                  key={cat}
                  value={cat}
                  className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                >
                  {cat}
                </option>
              ))}
            </select>
          )}

          {/* Size dropdown (for all/shirt/bag — pants already has explicit waist dropdown above!) */}
          {groupFilter !== "pants" && groupFilter !== "hat" && (
            <select
              aria-label="เลือกไซส์ด่วน"
              value={sizeFilter}
              onChange={(e) => setSizeFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                sizeFilter !== "all"
                  ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                  : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
              }`}
            >
              <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                {groupFilter === "bag" ? "ขนาด: ทุกขนาด" : "ไซส์: ทุกไซส์"}
              </option>
              {availableSizeOptions.map((opt) => (
                <option
                  key={opt.id}
                  value={opt.id}
                  className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                >
                  {groupFilter === "bag" ? opt.label : `ไซส์: ${opt.label}`}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="เลือกสีด่วน"
            value={colorFilter}
            onChange={(e) => setColorFilter(e.target.value)}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
              colorFilter !== "all"
                ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
            }`}
          >
            <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
              สี: ทุกสี
            </option>
            {MAIN_COLOR_FILTER_OPTIONS.map((c) => (
              <option
                key={c.id}
                value={c.id}
                className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
              >
                {c.label}
              </option>
            ))}
          </select>

          {availableLots.length > 0 && (
            <select
              aria-label="เลือก LOT"
              value={lotFilter}
              onChange={(e) => setLotFilter(e.target.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium focus:outline-none ${
                lotFilter !== "all"
                  ? "border-[#233754] bg-[#233754] text-white"
                  : "border-[#DCD5C9] bg-white text-stone-700 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
              }`}
            >
              <option value="all" className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white">
                ทุก LOT
              </option>
              {availableLots.map((lot) => (
                <option
                  key={lot}
                  value={lot}
                  className="bg-white text-[#181715] dark:bg-[#1C1B19] dark:text-white"
                >
                  {lot}
                </option>
              ))}
            </select>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800"
            >
              <X className="h-3 w-3" />
              ล้าง
            </button>
          )}
        </div>

        {/* Collapsible Mobile Advanced Filter Drawer */}
        {mobileFiltersOpen && (
          <div className="border-t border-[#E6E0D5] bg-white px-3 py-3 shadow-lg dark:border-[#2B2926] dark:bg-[#171614]">
            <div className="grid grid-cols-2 gap-2">
              <div className="relative col-span-2">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหารหัส L238, เอว 30, ขาบาน, ย่าม..."
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] py-2 pr-3 pl-8 text-xs text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                />
              </div>

              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500 dark:text-stone-400">
                  ประเภทสินค้า
                </label>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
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
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500 dark:text-stone-400">
                  สไตล์
                </label>
                <select
                  value={styleFilter}
                  onChange={(e) => setStyleFilter(e.target.value)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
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
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500 dark:text-stone-400">
                  สถานะสินค้า
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | StockStatus)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                >
                  <option value="all">ทั้งหมด</option>
                  <option value="available">ตัวว่างเท่านั้น</option>
                  <option value="reserved">ติดจอง</option>
                  <option value="sold">ขายแล้ว (SOLD)</option>
                </select>
              </div>

              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-stone-500 dark:text-stone-400">
                  เรียงลำดับ
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                >
                  <option value="newest">ล่าสุดจาก IG</option>
                  <option value="price_asc">ราคา: น้อย → มาก</option>
                  <option value="price_desc">ราคา: มาก → น้อย</option>
                </select>
              </div>
            </div>

            <div className="mt-2.5 flex items-center justify-between pt-1">
              <span className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                พบ {fullCatalogLoaded ? filteredProducts.length : hasActiveFilters ? filteredProducts.length : stats.total} จาก {stats.total} รายการ
              </span>
              <div className="flex items-center gap-2">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="rounded-full bg-stone-100 px-3 py-1 text-[11px] font-medium text-stone-700 dark:bg-[#292724] dark:text-stone-200"
                  >
                    ล้างทั้งหมด
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(false)}
                  className="rounded-full bg-[#181715] px-4 py-1 text-[11px] font-medium text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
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
            <div className="max-h-[calc(100vh-100px)] overflow-y-auto rounded-3xl border border-[#E6E0D5] bg-white p-4 shadow-2xs dark:border-[#2B2926] dark:bg-[#171614]">
              <div className="flex items-center justify-between border-b border-[#EFECE5] pb-3 dark:border-[#2A2824]">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  <SlidersHorizontal className="h-4 w-4" />
                  <span>ตัวกรองสินค้า</span>
                </div>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 hover:underline dark:text-rose-400"
                  >
                    <RotateCcw className="h-3 w-3" />
                    ล้างค่า
                  </button>
                )}
              </div>

              <div className="relative mt-3">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหารหัส L238, เอว 30..."
                  className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] py-2 pr-3 pl-8 text-xs text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  setStatusFilter(statusFilter === "available" ? "all" : "available")
                }
                className={`mt-3 flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  statusFilter === "available"
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                }`}
              >
                <span>แสดงเฉพาะตัวว่าง</span>
                <span>{stats.available} ชิ้น</span>
              </button>

              {/* Group Pills */}
              <div className="mt-4">
                <p className="mb-1.5 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                  หมวดสินค้า
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: "all", label: `ทั้งหมด (${stats.total})` },
                      { id: "shirt", label: `เสื้อ (${stats.shirts})` },
                      { id: "pants", label: `กางเกง (${stats.pants})` },
                      { id: "bag", label: `กระเป๋า (${stats.bags})` },
                      { id: "hat", label: `หมวก (${stats.hats})` },
                    ] as const
                  ).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleGroupChange(g.id)}
                      className={`rounded-xl px-2.5 py-1.5 text-left text-xs font-medium transition ${
                        groupFilter === g.id
                          ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                          : "bg-[#FAF8F4] text-stone-700 hover:bg-[#EFEBE2] dark:bg-[#22201D] dark:text-stone-300 dark:hover:bg-[#2C2A26]"
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Context-Aware Sub-Filters tailored to the selected group */}
              {groupFilter === "shirt" && (
                <div className="mt-3.5 rounded-2xl border border-[#EAE4D9] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
                  <p className="mb-1.5 text-[11px] font-semibold text-[#233754] dark:text-[#D5C5B2]">
                    ตัวกรองเฉพาะเสื้อ
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {[{ id: "all", label: "ทุกแขน" }, ...SHIRT_SLEEVE_OPTIONS].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSleeveFilter(opt.id)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                          sleeveFilter === opt.id
                            ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                            : "bg-white text-stone-700 ring-1 ring-[#E2DCD1] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#322F2B]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {groupFilter === "pants" && (
                <div className="mt-3.5 space-y-2.5 rounded-2xl border border-[#EAE4D9] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
                  <p className="text-[11px] font-semibold text-[#233754] dark:text-[#D5C5B2]">
                    ตัวกรองเฉพาะกางเกง
                  </p>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-medium text-stone-500 dark:text-stone-400">
                      ความยาวขา
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {[{ id: "all", label: "ทั้งหมด" }, ...PANTS_LENGTH_OPTIONS].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPantsLengthFilter(opt.id)}
                          className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                            pantsLengthFilter === opt.id
                              ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                              : "bg-white text-stone-700 ring-1 ring-[#E2DCD1] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#322F2B]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-medium text-stone-500 dark:text-stone-400">
                      ขนาดรอบเอว (นิ้ว)
                    </label>
                    <select
                      value={waistFilter}
                      onChange={(e) => setWaistFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
                    >
                      <option value="all">ทุกรอบเอว</option>
                      {WAIST_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {groupFilter === "bag" && (
                <div className="mt-3.5 rounded-2xl border border-[#EAE4D9] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
                  <p className="mb-1.5 text-[11px] font-semibold text-[#233754] dark:text-[#D5C5B2]">
                    รูปแบบการสะพายกระเป๋า
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {[{ id: "all", label: "ทุกแบบ" }, ...BAG_CARRY_OPTIONS].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBagCarryFilter(opt.id)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                          bagCarryFilter === opt.id
                            ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                            : "bg-white text-stone-700 ring-1 ring-[#E2DCD1] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#322F2B]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {groupFilter === "hat" && (
                <div className="mt-3.5 space-y-2.5 rounded-2xl border border-[#EAE4D9] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
                  <p className="text-[11px] font-semibold text-[#233754] dark:text-[#D5C5B2]">
                    ตัวกรองเฉพาะหมวก
                  </p>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-medium text-stone-500 dark:text-stone-400">
                      ทรงหมวก
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {[
                        { id: "all", short: "ทุกทรง" },
                        ...HAT_TYPE_OPTIONS.map((h) => ({ id: h.id, short: h.short })),
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCategoryFilter(opt.id)}
                          className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                            categoryFilter === opt.id
                              ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                              : "bg-white text-stone-700 ring-1 ring-[#E2DCD1] dark:bg-[#191816] dark:text-stone-300 dark:ring-[#322F2B]"
                          }`}
                        >
                          {opt.short}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-medium text-stone-500 dark:text-stone-400">
                      ขนาดรอบหัว (cm)
                    </label>
                    <select
                      value={headSizeFilter}
                      onChange={(e) => setHeadSizeFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-100"
                    >
                      <option value="all">ทุกรอบหัว</option>
                      {HAT_HEAD_SIZE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Clean Main Dropdowns: สี · ไซส์ · LOT */}
              <div className="mt-4 space-y-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    สี (Color)
                  </label>
                  <select
                    value={colorFilter}
                    onChange={(e) => setColorFilter(e.target.value)}
                    className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                  >
                    <option value="all">ทุกสี</option>
                    {MAIN_COLOR_FILTER_OPTIONS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                {groupFilter !== "hat" && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                      {groupFilter === "bag"
                        ? "ขนาดกระเป๋า"
                        : groupFilter === "pants"
                        ? "ไซส์มาตรฐาน (S–XXL)"
                        : "ไซส์ (เทียบจากอก/เอวจริง)"}
                    </label>
                    <select
                      value={sizeFilter}
                      onChange={(e) => setSizeFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    >
                      <option value="all">
                        {groupFilter === "bag" ? "ทุกขนาด" : "ทุกไซส์"}
                      </option>
                      {availableSizeOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {availableLots.length > 0 && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                      LOT สินค้า
                    </label>
                    <select
                      value={lotFilter}
                      onChange={(e) => setLotFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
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

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    ประเภท & สไตล์
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      className="rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2 py-2 text-[11px] font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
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
                      className="rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2 py-2 text-[11px] font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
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
                  <label className="mb-1 block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    สถานะ & เรียงลำดับ
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as "all" | StockStatus)}
                      className="rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2 py-2 text-[11px] font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    >
                      <option value="all">ทุกสถานะ</option>
                      <option value="available">ตัวว่าง</option>
                      <option value="reserved">ติดจอง</option>
                      <option value="sold">SOLD</option>
                    </select>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                      className="rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-2 py-2 text-[11px] font-medium text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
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
              <p className="text-xs font-semibold text-stone-600 dark:text-stone-400">
                แสดง{" "}
                <span className="font-medium text-[#181715] dark:text-[#F5F2EB]">
                  {displayedProducts.length}
                </span>{" "}
                จาก {fullCatalogLoaded ? filteredProducts.length : stats.total} รายการ
                {loadingFullCatalog
                  ? " · กำลังโหลดรายการเพิ่มเติม..."
                  : " (แตะที่รูปเพื่อดูรายละเอียด / เปิดดูรูปเพิ่มบน IG)"}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-semibold text-stone-700 ring-1 ring-[#E2DCD1] hover:bg-[#181715] hover:text-white dark:bg-[#1C1B19] dark:text-stone-200 dark:ring-[#34312D] dark:hover:bg-[#F3EFE8] dark:hover:text-[#111110]"
                >
                  <RotateCcw className="h-3 w-3" />
                  ล้างตัวกรอง
                </button>
              )}
            </div>

            {filteredProducts.length === 0 ? (
              <div className="mx-2 mt-4 rounded-3xl border border-dashed border-[#D6CEC0] bg-white px-6 py-16 text-center sm:mx-0 dark:border-[#34312D] dark:bg-[#171614]">
                <p className="text-base font-medium text-[#181715] sm:text-lg dark:text-[#F5F2EB]">
                  {loadingFullCatalog ? "กำลังโหลดสินค้าทั้งหมด..." : "ไม่พบสินค้าที่ตรงกับตัวกรอง"}
                </p>
                <p className="mt-1 text-xs text-stone-500 sm:text-sm dark:text-stone-400">
                  {loadingFullCatalog
                    ? "รอสักครู่เดียว ระบบกำลังดึงข้อมูลจากแคชความเร็วสูง"
                    : "ลองเปลี่ยนไซส์ โทนสี หรือกดล้างตัวกรองเพื่อดูรายการทั้งหมด"}
                </p>
                {!loadingFullCatalog && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#181715] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-stone-800 sm:text-sm dark:bg-[#F3EFE8] dark:text-[#111110]"
                  >
                    <X className="h-4 w-4" />
                    แสดงสินค้าทั้งหมด
                  </button>
                )}
              </div>
            ) : (
              <section className="grid grid-cols-3 gap-1 sm:grid-cols-3 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4">
                {displayedProducts.map((product, idx) => {
                  const statusMeta = STATUS_LABELS[product.status];
                  const isSold = product.status === "sold";
                  const isReserved = product.status === "reserved";
                  const isLocked = isSold || isReserved;
                  const photoCount = product.images?.length ?? 1;
                  const compactSize = product.shortSize || product.size;
                  const thumbSrc = getThumbUrl(product.imageUrl, 360, product.igPostId);
                  const isInCart = cartIdSet.has(product.id);

                  return (
                    <article
                      key={product.id}
                      aria-label={product.title}
                      onPointerEnter={() => prefetchIgMedia(product.igPostId)}
                      onTouchStart={() => prefetchIgMedia(product.igPostId)}
                      onClick={() => openProductModal(product)}
                      className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-md bg-white transition-all [content-visibility:auto] [contain-intrinsic-size:200px_280px] sm:rounded-2xl sm:border sm:shadow-2xs sm:hover:-translate-y-0.5 sm:hover:shadow-md dark:bg-[#1A1917] ${
                        isInCart
                          ? "ring-2 ring-emerald-500 sm:border-emerald-500"
                          : "sm:border-[#E6E0D5] sm:dark:border-[#2B2926]"
                      }`}
                    >
                      {/* 3:4 Portrait Photo (Edge-cached WebP ~11KB from Singapore Edge!) */}
                      <div className="relative aspect-[3/4] overflow-hidden bg-[#D9D9D9] dark:bg-[#24221F]">
                        <img
                          src={thumbSrc}
                          alt=""
                          loading={idx < 6 ? "eager" : "lazy"}
                          fetchPriority={idx < 6 ? "high" : "auto"}
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (img.dataset.fallbackDone) return;
                            img.dataset.fallbackDone = "1";
                            img.src = product.imageUrl;
                          }}
                          className={`h-full w-full object-cover transition-transform duration-300 group-hover:scale-105 ${
                            isSold ? "opacity-70 grayscale-[35%]" : ""
                          }`}
                        />

                        <div className="absolute top-1.5 right-1.5 left-1.5 flex items-center justify-between gap-1 sm:top-2.5 sm:right-2.5 sm:left-2.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-medium shadow-xs sm:px-2.5 sm:py-1 sm:text-[11px] ${statusMeta.badgeClass}`}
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
                            <span className="rounded-full bg-white/92 px-1.5 py-0.5 font-display text-[9px] font-semibold text-[#233754] shadow-xs sm:px-2 sm:text-[10px]">
                              {product.code}
                            </span>
                          </div>
                        </div>

                        {isSold && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/22">
                            <span className="rounded-lg bg-[#181715]/88 px-2 py-1 font-display text-[10px] font-semibold tracking-wider text-white sm:rounded-xl sm:px-3.5 sm:py-1.5 sm:text-xs">
                              SOLD OUT
                            </span>
                          </div>
                        )}

                        {isReserved && (
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-amber-950/18">
                            <span className="rounded-lg bg-amber-500/95 px-2 py-1 text-center text-[9.5px] font-semibold text-white shadow-sm sm:rounded-xl sm:px-3 sm:py-1.5 sm:text-[11px]">
                              ติดจอง · ทักสอบถาม
                            </span>
                          </div>
                        )}

                        {/* Mobile-Only Quick Add-to-Cart Mini Pill (locked when sold OR reserved!) */}
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCartItem(product);
                            }}
                            aria-label={
                              isInCart
                                ? `นำ ${product.code} ออกจากตะกร้า`
                                : `เพิ่ม ${product.code} ลงตะกร้า`
                            }
                            className={`absolute right-1.5 bottom-7 z-10 flex h-6 w-6 items-center justify-center rounded-full shadow-md transition active:scale-90 sm:hidden ${
                              isInCart
                                ? "bg-emerald-500 text-white"
                                : "bg-[#181715]/80 text-white backdrop-blur-xs"
                            }`}
                          >
                            {isInCart ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}

                        {/* Mobile-Only IG-Style Bottom Price & Real Measurement Overlay */}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-1.5 pt-5 pb-1.5 text-white sm:hidden">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-display text-[11px] font-semibold leading-none">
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

                        <div className="absolute bottom-2.5 left-2.5 hidden sm:block">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#181715]/78 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-xs">
                            {product.group === "bag" ? (
                              <ShoppingBag className="h-3 w-3" />
                            ) : product.group === "hat" ? (
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3"><path d="M4 15c0-4.5 3.6-8 8-8s8 3.5 8 8" /><path d="M2 15c3 1.8 17 1.8 20 0" /></svg>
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
                          <div className="flex items-center justify-between gap-1.5 text-[11px] text-stone-500 dark:text-stone-400">
                            <span className="inline-flex items-center gap-1 font-medium text-stone-700 dark:text-stone-300">
                              <span
                                className="h-2.5 w-2.5 rounded-full border border-stone-300 dark:border-stone-600"
                                style={{ backgroundColor: product.colorHex }}
                              />
                              สี{product.color}
                            </span>
                            <span className="max-w-[118px] truncate rounded-md bg-[#F4F1EB] px-1.5 py-0.5 text-[10px] font-medium text-stone-700 dark:bg-[#272522] dark:text-stone-200">
                              {compactSize}
                            </span>
                          </div>

                          <h3 className="mt-1.5 line-clamp-2 text-xs font-bold leading-snug text-[#181715] group-hover:underline sm:text-sm dark:text-[#F5F2EB]">
                            {product.title}
                          </h3>

                          <p className="mt-1 text-[11px] font-medium text-stone-600 dark:text-stone-400">
                            {product.size}
                          </p>

                          {/* Clean Defect Line: "ไม่มี" when clean, amber when defect exists */}
                          {product.defectNote ? (
                            <p className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                              • ตำหนิ: {product.defectNote}
                            </p>
                          ) : (
                            <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
                              • ตำหนิ: ไม่มี
                            </p>
                          )}
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#F1EDE5] pt-2.5 dark:border-[#2B2926]">
                          <span className="font-display text-base font-semibold text-[#181715] dark:text-[#F5F2EB]">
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
                              className="inline-flex items-center gap-1 rounded-xl bg-stone-100 px-2.5 py-1.5 text-[11px] font-semibold text-stone-600 hover:bg-stone-200 dark:bg-[#272522] dark:text-stone-300 dark:hover:bg-[#322F2B]"
                            >
                              <Instagram className="h-3 w-3" />
                              <span>ดูโพสต์</span>
                            </a>
                          ) : isReserved ? (
                            <button
                              type="button"
                              onClick={(e) => handleDirectIgOrder(e, product)}
                              className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-amber-600"
                            >
                              <MessageCircle className="h-3 w-3" />
                              <span>ติดจอง · สอบถาม</span>
                            </button>
                          ) : (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleCartItem(product);
                                }}
                                title={isInCart ? "นำออกจากตะกร้า" : "ใส่ตะกร้า"}
                                className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] font-medium transition ${
                                  isInCart
                                    ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"
                                    : "border-[#D8D0C3] bg-[#FAF8F4] text-[#181715] hover:border-[#181715] dark:border-[#34312D] dark:bg-[#24221F] dark:text-stone-100"
                                }`}
                              >
                                {isInCart ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                <span>{isInCart ? "ในตะกร้า" : "ตะกร้า"}</span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleDirectIgOrder(e, product)}
                                className="inline-flex items-center gap-1 rounded-xl bg-[#181715] px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-gradient-to-r hover:from-[#833AB4] hover:via-[#E1306C] hover:to-[#F77737] dark:bg-[#F3EFE8] dark:text-[#111110] dark:hover:text-white"
                              >
                                <MessageCircle className="h-3 w-3" />
                                <span>สั่ง IG</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}

            {/* Smooth Pagination Load More (~21 posts per step so mobile stays snappy!) */}
            {(filteredProducts.length > visibleCount ||
              (!fullCatalogLoaded && !hasActiveFilters && stats.total > visibleCount)) && (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5 px-2">
                {(() => {
                  const totalAvailableInView = fullCatalogLoaded
                    ? filteredProducts.length
                    : stats.total;
                  const remaining = Math.max(0, totalAvailableInView - visibleCount);
                  return (
                    <>
                      <button
                        type="button"
                        disabled={loadingFullCatalog}
                        onClick={() => {
                          void ensureFullCatalogLoaded();
                          setVisibleCount((c) => c + PAGE_STEP);
                        }}
                        className="rounded-full bg-[#181715] px-6 py-2.5 text-xs font-medium text-white shadow-sm transition hover:bg-stone-800 disabled:opacity-60 sm:text-sm dark:bg-[#F3EFE8] dark:text-[#111110] dark:hover:bg-white"
                      >
                        {loadingFullCatalog
                          ? "กำลังโหลดเพิ่ม..."
                          : `ดูสินค้าเพิ่มอีก ${Math.min(PAGE_STEP, remaining)} รายการ (เหลืออีก ${remaining} ชิ้น)`}
                      </button>
                      <button
                        type="button"
                        disabled={loadingFullCatalog}
                        onClick={() => {
                          void ensureFullCatalogLoaded();
                          setVisibleCount(totalAvailableInView);
                        }}
                        className="rounded-full border border-[#D8D0C3] bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 transition hover:border-[#181715] disabled:opacity-60 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-stone-200"
                      >
                        แสดงทั้งหมด ({totalAvailableInView})
                      </button>
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Floating Bottom-Right Cart Button — ONLY shown once the customer adds >= 1 item! */}
      {cartItems.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setCartLaunchMode("web");
            setCartLaunchStep("cart");
            setCartOpen(true);
          }}
          aria-label={`เปิดตะกร้าสินค้า ${cartItems.length} ชิ้น`}
          className="fixed right-4 bottom-5 z-40 flex items-center gap-2.5 rounded-full bg-[#181715] px-4 py-3 text-white shadow-2xl ring-2 ring-white/25 transition hover:scale-[1.03] active:scale-95 sm:right-6 sm:bottom-6 dark:bg-[#F3EFE8] dark:text-[#111110] dark:ring-black/20"
        >
          <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] text-white">
            <ShoppingBag className="h-4 w-4" />
            <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1 font-display text-[10px] font-semibold text-white ring-2 ring-[#181715] dark:ring-[#F3EFE8]">
              {cartItems.length}
            </span>
          </span>
          <div className="pr-0.5 text-left leading-tight">
            <p className="text-xs font-semibold">ตะกร้า ({cartItems.length})</p>
            <p className="font-display text-[10.5px] font-medium opacity-80">
              {cartSubtotal > 0 ? `฿${cartSubtotal.toLocaleString()}` : "ก๊อปลิงก์สั่ง IG"}
            </p>
          </div>
        </button>
      )}

      <CartDrawer
        open={cartOpen}
        items={cartItems}
        igUsername={config.igUsername}
        initialCheckoutMode={cartLaunchMode}
        initialStep={cartLaunchStep}
        onClose={() => setCartOpen(false)}
        onRemoveItem={removeCartItem}
        onClearCart={clearCart}
        onOpenProduct={openProductModal}
        onNotify={showToast}
        onWebOrderPendingLock={(lockedItemIds, orderId) => {
          const lockedSet = new Set(lockedItemIds);
          lockedItemIds.forEach((id) => activePendingIdsRef.current.add(id));
          setProducts((prev) =>
            prev.map((item) =>
              lockedSet.has(item.id)
                ? {
                    ...item,
                    status: "reserved",
                    statusSource: "admin_override",
                    statusEvidence: `รอโอนหน้าเว็บ (#${orderId}) · ล็อก 10 นาที`,
                  }
                : item
            )
          );
        }}
        onWebOrderExpiredRestore={(restoredItemIds) => {
          const restoredSet = new Set(restoredItemIds);
          restoredItemIds.forEach((id) => activePendingIdsRef.current.delete(id));
          let restoredRecords: ProductRecord[] = [];
          setProducts((prev) => {
            const next = prev.map((item) =>
              restoredSet.has(item.id) && item.status !== "sold"
                ? {
                    ...item,
                    status: "available" as StockStatus,
                    statusSource: "ig_caption" as const,
                    statusEvidence: undefined,
                  }
                : item
            );
            restoredRecords = next.filter(
              (item) => restoredSet.has(item.id) && item.status === "available"
            );
            return next;
          });
          setCartItems((prev) => {
            const existingIds = new Set(prev.map((i) => i.id));
            const updatedPrev = prev.map((i) =>
              restoredSet.has(i.id) ? { ...i, status: "available" as StockStatus } : i
            );
            const missing = restoredRecords.filter((r) => !existingIds.has(r.id));
            return missing.length > 0 ? [...updatedPrev, ...missing] : updatedPrev;
          });
        }}
        onWebOrderComplete={(lockedItemIds, lockedStatus) => {
          const lockedSet = new Set(lockedItemIds);
          lockedItemIds.forEach((id) => activePendingIdsRef.current.delete(id));
          setProducts((prev) =>
            prev.map((item) =>
              lockedSet.has(item.id)
                ? {
                    ...item,
                    status: lockedStatus,
                    statusSource: "admin_override",
                    statusEvidence:
                      lockedStatus === "sold"
                        ? "ขายแล้วผ่านเว็บ"
                        : "โอนผ่านเว็บแล้ว · รอแอดมินเช็กยอด",
                  }
                : item
            )
          );
          setCartItems([]);
        }}
      />

      <ProductModal
        product={selectedProduct}
        onClose={() => setSelectedProduct(null)}
        inCart={selectedProduct ? cartIdSet.has(selectedProduct.id) : false}
        onToggleCart={toggleCartItem}
        onQuickWebPay={(product) => {
          if (product.status !== "available" || !product.price) return;
          if (!cartIdSet.has(product.id) && !previewMode) {
            trackAnalyticsEvent("add_to_cart", {
              productId: product.id,
              productCode: product.code,
            });
          }
          setCartItems((prev) =>
            prev.some((i) => i.id === product.id) ? prev : [...prev, product]
          );
          setSelectedProduct(null);
          setCartLaunchMode("web");
          setCartLaunchStep("customer");
          setCartOpen(true);
        }}
        onLiveStatusDetected={(productId, liveStatus) => {
          setProducts((prev) =>
            prev.map((item) =>
              item.id === productId ? { ...item, status: liveStatus } : item
            )
          );
          setSelectedProduct((prev) =>
            prev && prev.id === productId ? { ...prev, status: liveStatus } : prev
          );
          if (
            liveStatus === "sold" ||
            (liveStatus === "reserved" && !activePendingIdsRef.current.has(productId))
          ) {
            setCartItems((prev) => prev.filter((item) => item.id !== productId));
          }
        }}
      />
    </div>
  );
}
