export type ProductGroup = "shirt" | "pants" | "bag" | "hat" | "other";

export type StockStatus = "available" | "reserved" | "sold";

export type StatusSource =
  | "ig_caption"
  | "ig_owner_comment"
  | "admin_override"
  | "default";

export type FeedProvider = "behold" | "apify" | "meta-ig" | "demo-simulator";

export interface IgComment {
  id: string;
  username: string;
  text: string;
  timestamp: string;
}

export interface RawIgPost {
  id: string;
  shortcode: string;
  permalink: string;
  mediaUrl: string;
  mediaUrls?: string[];
  caption: string;
  timestamp: string;
  comments: IgComment[];
  isSimulated?: boolean;
  visualColorHint?: { color: string; colorHex: string };
}

export type SleeveLength = "แขนสั้น" | "แขนยาว" | "แขนกุด";
export type PantsLength = "ขายาว" | "ขาสั้น" | "สามส่วน / ห้าส่วน";
export type BagCarryType = "สะพายข้าง" | "สะพายหลัง" | "ถือ / โท้ท" | "คาดอก / เอว";

export interface StructuredMeasurements {
  lotCode?: string; // e.g. "L238", "L237"
  standardSizes?: string[]; // AI-computed filterable size buckets e.g. ["S","M","L","XL","Freesize"] or ["กลาง (M)"]
  waistMin?: number; // inches, e.g. 28
  waistMax?: number; // inches, e.g. 48
  chest?: number; // inches, e.g. 44
  garmentLength?: number; // inches, e.g. 36
  bagWidth?: number; // inches, e.g. 17
  bagHeight?: number; // inches, e.g. 17
  bagStrap?: number; // inches, e.g. 37
  headMinCm?: number; // cm, e.g. 54
  headMaxCm?: number; // cm, e.g. 56
  sleeveLength?: SleeveLength;
  pantsLength?: PantsLength;
  bagCarryType?: BagCarryType;
}

export interface AiClassificationResult extends StructuredMeasurements {
  isProduct: boolean;
  confidence: number;
  reason: string;
  provider: "gemini" | "local-ai";
  codeHint?: string;
  title: string;
  group: ProductGroup;
  category: string;
  color: string;
  colorHex: string;
  size: string; // Real display measurement badge e.g. "เอว 28-48 ยาว 36", "อก 44 ยาว 28", "17×17 สาย 37"
  shortSize: string; // Compact badge for mobile 3-col grid e.g. "เอว 28-48", "อก 44\"", "17×17\""
  measurements: string;
  fitOrCapacity: string;
  defectNote?: string;
  styles: string[];
  price: number | null;
  status: StockStatus;
  statusSource: StatusSource;
  statusEvidence?: string;
}

export interface ProductRecord extends StructuredMeasurements {
  id: string;
  code: string;
  igPostId: string;
  igPermalink: string;
  igUsername: string;
  imageUrl: string;
  images?: string[];
  rawCaption: string;
  igComments: IgComment[];
  postedAt: string;
  lastSyncedAt: string;
  lastCaptionHash: string;

  isProduct: boolean;
  aiConfidence: number;
  aiReason: string;
  aiProvider: "gemini" | "local-ai";

  title: string;
  group: ProductGroup;
  category: string;
  color: string;
  colorHex: string;
  size: string;
  shortSize?: string;
  measurements: string;
  fitOrCapacity: string;
  defectNote?: string;
  styles: string[];
  price: number | null;

  status: StockStatus;
  statusSource: StatusSource;
  statusEvidence?: string;
  lockStatusFromIgSync: boolean;
  hiddenByAdmin: boolean;
  featured: boolean;
  adminEdited: boolean;
}

export interface SyncLogEntry {
  id: string;
  timestamp: string;
  mode: "behold" | "apify" | "live-ig" | "demo-simulator" | "manual-test";
  aiEngine: "gemini" | "local-ai";
  fetchedCount: number;
  newProductsCount: number;
  filteredOutNonProductCount: number;
  statusUpdatedCount: number;
  summary: string;
  details: string[];
}

export interface StoreConfig {
  igUsername: string;
  storeName: string;
  tagline: string;
  storeLocation: string;
  shippingNote: string;
  igTotalMediaCount?: number;
  igScannedSoldCount?: number;
  beholdFeedUrl?: string;
  apifyResultsLimit?: number;
  autoSyncIntervalMinutes: number;
  hideSoldByDefault: boolean;
  syncSoldFromCaption: boolean;
  syncSoldFromOwnerComment: boolean;
  lastSyncAt: string | null;
}

export interface StoreDatabase {
  config: StoreConfig;
  products: ProductRecord[];
  simulatedIgFeed: RawIgPost[];
  pendingIgDrops: RawIgPost[];
  syncLogs: SyncLogEntry[];
}
