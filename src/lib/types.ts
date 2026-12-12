export type ProductGroup = "shirt" | "pants" | "bag" | "other";

export type StockStatus = "available" | "reserved" | "sold";

export type StatusSource =
  | "ig_caption"
  | "ig_owner_comment"
  | "admin_override"
  | "default";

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

export interface AiClassificationResult {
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
  size: string;
  measurements: string;
  fitOrCapacity: string;
  defectNote?: string;
  styles: string[];
  price: number | null;
  status: StockStatus;
  statusSource: StatusSource;
  statusEvidence?: string;
}

export interface ProductRecord {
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
  mode: "live-ig" | "demo-simulator" | "manual-test";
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
