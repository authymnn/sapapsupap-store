import {
  BAG_CATEGORIES,
  HAT_CATEGORIES,
  PANTS_CATEGORIES,
  SHIRT_CATEGORIES,
} from "./constants";
import type { ProductRecord, StoreConfig, StoreDatabase } from "./types";

export interface StorefrontBootstrapStats {
  total: number;
  displayTotal: number;
  displaySold: number;
  shirts: number;
  pants: number;
  bags: number;
  hats: number;
  available: number;
  reserved: number;
  sold: number;
  availableLots: string[];
  availableCategories: string[];
  availableStyles: string[];
  locksVersion: string;
}

export interface StorefrontCounts {
  loadedTotal: number;
  displayTotal: number;
  displaySold: number;
  shirts: number;
  pants: number;
  bags: number;
  hats: number;
  available: number;
  reserved: number;
  loadedSold: number;
  hiddenCount: number;
}

/**
 * Single source of truth for storefront & admin stock counts so both screens
 * always show the exact same numbers for รายการทั้งหมด / ตัวว่าง / ติดจอง / ขายแล้ว.
 */
export function computeStorefrontCounts(
  products: ProductRecord[],
  config: Pick<StoreConfig, "igTotalMediaCount" | "igScannedSoldCount">
): StorefrontCounts {
  const allProducts = products.filter((p) => p.isProduct);
  const visibleCatalog = allProducts.filter((p) => !p.hiddenByAdmin);
  const hiddenCount = allProducts.length - visibleCatalog.length;

  const shirts = visibleCatalog.filter((p) => p.group === "shirt").length;
  const pants = visibleCatalog.filter((p) => p.group === "pants").length;
  const bags = visibleCatalog.filter((p) => p.group === "bag").length;
  const hats = visibleCatalog.filter((p) => p.group === "hat").length;
  const available = visibleCatalog.filter((p) => p.status === "available").length;
  const reserved = visibleCatalog.filter((p) => p.status === "reserved").length;
  const loadedSold = visibleCatalog.filter((p) => p.status === "sold").length;

  const scannedSold = loadedSold + (config.igScannedSoldCount ?? 0);
  const allTimeMedia = config.igTotalMediaCount ?? 0;
  const displaySold =
    allTimeMedia > available + reserved + scannedSold
      ? Math.max(scannedSold, allTimeMedia - available - reserved)
      : scannedSold;
  const displayTotal = displaySold + available + reserved;

  return {
    loadedTotal: visibleCatalog.length,
    displayTotal,
    displaySold,
    shirts,
    pants,
    bags,
    hats,
    available,
    reserved,
    loadedSold,
    hiddenCount,
  };
}

/**
 * Strips heavy non-grid fields (full captions, comments, AI debug notes, duplicate single-image arrays)
 * so SSR HTML & /api/catalog stay tiny and fast on Thai mobile networks.
 */
export function toLeanStorefrontProduct(p: ProductRecord): ProductRecord {
  const hasMultiImages = Boolean(p.images && p.images.length > 1);
  return {
    id: p.id,
    code: p.code,
    igPostId: p.igPostId,
    igPermalink: p.igPermalink,
    igUsername: p.igUsername,
    imageUrl: p.imageUrl,
    ...(hasMultiImages ? { images: p.images } : {}),
    rawCaption: "",
    igComments: [],
    postedAt: p.postedAt,
    lastSyncedAt: "",
    lastCaptionHash: "",
    isProduct: p.isProduct,
    aiConfidence: p.aiConfidence,
    aiReason: "",
    aiProvider: p.aiProvider,
    title: p.title,
    group: p.group,
    category: p.category,
    color: p.color,
    colorHex: p.colorHex,
    size: p.size,
    shortSize: p.shortSize,
    measurements: p.measurements,
    fitOrCapacity: p.fitOrCapacity,
    ...(p.defectNote ? { defectNote: p.defectNote } : {}),
    ...(p.lotCode ? { lotCode: p.lotCode } : {}),
    ...(p.standardSizes ? { standardSizes: p.standardSizes } : {}),
    ...(p.waistMin !== undefined ? { waistMin: p.waistMin } : {}),
    ...(p.waistMax !== undefined ? { waistMax: p.waistMax } : {}),
    ...(p.chest !== undefined ? { chest: p.chest } : {}),
    ...(p.garmentLength !== undefined ? { garmentLength: p.garmentLength } : {}),
    ...(p.bagWidth !== undefined ? { bagWidth: p.bagWidth } : {}),
    ...(p.bagHeight !== undefined ? { bagHeight: p.bagHeight } : {}),
    ...(p.bagStrap !== undefined ? { bagStrap: p.bagStrap } : {}),
    ...(p.headMinCm !== undefined ? { headMinCm: p.headMinCm } : {}),
    ...(p.headMaxCm !== undefined ? { headMaxCm: p.headMaxCm } : {}),
    ...(p.sleeveLength ? { sleeveLength: p.sleeveLength } : {}),
    ...(p.pantsLength ? { pantsLength: p.pantsLength } : {}),
    ...(p.bagCarryType ? { bagCarryType: p.bagCarryType } : {}),
    styles: p.styles,
    price: p.price,
    status: p.status,
    statusSource: p.statusSource,
    ...(p.statusEvidence ? { statusEvidence: p.statusEvidence } : {}),
    lockStatusFromIgSync: p.lockStatusFromIgSync,
    hiddenByAdmin: p.hiddenByAdmin,
    featured: p.featured,
    adminEdited: p.adminEdited,
  };
}

export function buildStorefrontBootstrap(
  db: StoreDatabase,
  initialLimit = 21
): {
  initialProducts: ProductRecord[];
  initialConfig: StoreConfig;
  initialStats: StorefrontBootstrapStats;
  totalVisibleCount: number;
} {
  const visibleCatalog = db.products
    .filter((p) => p.isProduct && !p.hiddenByAdmin)
    .sort((a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime());

  const counts = computeStorefrontCounts(db.products, db.config);

  const availableLots = Array.from(
    new Set(
      visibleCatalog
        .filter((p) => p.status === "available" || p.status === "reserved")
        .map((p) => p.lotCode || p.code.match(/^(L\d+)/i)?.[1]?.toUpperCase())
        .filter((x): x is string => Boolean(x))
    )
  ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

  const catFromData = Array.from(new Set(visibleCatalog.map((p) => p.category)));
  const availableCategories =
    catFromData.length > 0
      ? catFromData
      : [...SHIRT_CATEGORIES, ...PANTS_CATEGORIES, ...BAG_CATEGORIES, ...HAT_CATEGORIES];

  const styleSet = new Set<string>();
  visibleCatalog.forEach((p) => p.styles.forEach((s) => styleSet.add(s)));

  const defaultFiltered = db.config.hideSoldByDefault
    ? visibleCatalog.filter((p) => p.status === "available")
    : visibleCatalog;

  const initialProducts = defaultFiltered
    .slice(0, initialLimit)
    .map(toLeanStorefrontProduct);

  const locksVersion = visibleCatalog
    .filter((p) => p.status !== "available")
    .slice(0, 40)
    .map((p) => `${p.code}:${p.status[0]}`)
    .join(",");

  return {
    initialProducts,
    initialConfig: db.config,
    initialStats: {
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
      availableLots,
      availableCategories,
      availableStyles: Array.from(styleSet),
      locksVersion,
    },
    totalVisibleCount: visibleCatalog.length,
  };
}
