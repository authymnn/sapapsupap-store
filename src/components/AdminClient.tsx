"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Filter,
  Instagram,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PackageCheck,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
  Wand2,
  X,
} from "lucide-react";
import type { AdminAuthMeta } from "@/lib/admin-auth";
import { computeStorefrontCounts } from "@/lib/catalog-projection";
import {
  ALL_CATEGORIES,
  ALL_SIZE_FILTER_OPTIONS,
  ALL_STYLES,
  COLOR_PALETTE,
  MAIN_COLOR_FILTER_OPTIONS,
  MAIN_COLOR_NAMES,
  STATUS_LABELS,
  STATUS_SOURCE_LABELS,
} from "@/lib/constants";
import { getThumbUrl } from "@/lib/image-url";
import type {
  AiClassificationResult,
  ProductGroup,
  ProductRecord,
  RawIgPost,
  StockStatus,
  StoreConfig,
  SyncLogEntry,
} from "@/lib/types";
import { AdminAnalyticsPanel } from "./AdminAnalyticsPanel";
import { AdminOrdersPanel } from "./AdminOrdersPanel";
import { AdminQrTestPanel } from "./AdminQrTestPanel";
import { AdminStorePreview } from "./AdminStorePreview";

interface RuntimeStatus {
  hasGemini: boolean;
  hasLiveIg: boolean;
  aiModel: string;
  igMode: string;
}

interface AdminClientProps {
  initialProducts: ProductRecord[];
  initialConfig: StoreConfig;
  initialSyncLogs: SyncLogEntry[];
  initialPendingDrops: RawIgPost[];
  initialRuntime: RuntimeStatus;
  initialAuthMeta: AdminAuthMeta;
}

const SAMPLE_IMAGES = [
  { label: "L238.46 กระเป๋าหูรูดลายทาง", url: "/products/real/L238-46.jpg" },
  { label: "L238.45 กระเป๋าย่ามชมพู-แดง", url: "/products/real/L238-45.jpg" },
  { label: "L238.44 กระเป๋าโท้ทหนังดำ", url: "/products/real/L238-44.jpg" },
  { label: "L238.43 กระเป๋าสะพายดำ", url: "/products/real/L238-43.jpg" },
  { label: "L238.39 กางเกงทรงกระบอกเบจ", url: "/products/real/L238-39.jpg" },
  { label: "L238.36 กางเกงขาบานพลีทน้ำตาล", url: "/products/real/L238-36.jpg" },
  { label: "L238.35 กางเกงลายสก๊อต", url: "/products/real/L238-35.jpg" },
  { label: "ตัวอย่างเสื้อเชิ้ตฟ้า", url: "/products/oxford-blue-shirt.jpg" },
  { label: "ตัวอย่างแจ็คเก็ตน้ำตาล", url: "/products/brown-work-jacket.jpg" },
];

const CAPTION_PRESETS = [
  {
    label: "ตัวอย่างเสื้อ",
    imageUrl: "/products/oxford-blue-shirt.jpg",
    ownerComment: "",
    caption: `L239.01 Oxford เสื้อเชิ้ตแขนยาวสีฟ้าอ่อน ผ้านุ่มทรงสวย
▪️Size: 46/29 ( รอบอก / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 280฿
🌐 ค่าส่งเหมา 40฿`,
  },
  {
    label: "ตัวอย่างกระเป๋า",
    imageUrl: "/products/real/L238-44.jpg",
    ownerComment: "",
    caption: `L238.44 DEODORANT NAME กระเป๋าทรงโท้ทสะพายไหล่ สีดำ
▪️Size:  16*11/21
( กระเป๋า / สายพร้อมกระเป๋า ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 250฿`,
  },
  {
    label: "ตัวอย่างขายแล้ว",
    imageUrl: "/products/real/L238-40.jpg",
    ownerComment: "",
    caption: `L238.40 hama กระเป๋าสะพานทรงสวย สายปรับได้ สีเขียว
▪️Size:  14*10 / 30
▪️ตำหนิ: ขาดด้านใน
▪️ราคา❌SOLD❌`,
  },
  {
    label: "โพสต์แจ้งจัดส่ง",
    imageUrl: "/logo.jpg",
    ownerComment: "",
    caption: `จัดส่งให้แล้วครับ📮
เช็คเลขแทรคได้ที่ LINE OPENCHAT ส่งไปในทางแชทเรียบร้อยครับ
🤎ขอบคุณที่อุดหนุนกันนะครับ SAPAPSUPAP.STORE`,
  },
];

type AdminTab =
  | "web-orders"
  | "analytics"
  | "catalog"
  | "filtered-logs"
  | "ai-tester"
  | "qr-test"
  | "ig-api-guide"
  | "security";

const TAB_TITLES: Record<AdminTab, { title: string; short: string }> = {
  "web-orders": { title: "ออเดอร์ & ลูกค้า", short: "ออเดอร์" },
  analytics: { title: "สถิติเว็บ & ผู้เข้าชม", short: "สถิติเว็บ" },
  catalog: { title: "จัดการสินค้า", short: "สินค้า" },
  "filtered-logs": { title: "โพสต์ประกาศ & ประวัติซิงก์", short: "โพสต์ซ่อน" },
  "ai-tester": { title: "ทดสอบแคปชัน IG", short: "ทดสอบแคปชัน" },
  "qr-test": { title: "เทสโอน QR ถุงเงิน", short: "เทส QR" },
  "ig-api-guide": { title: "เชื่อมต่อ IG API", short: "เชื่อมต่อ IG" },
  security: { title: "รหัสผ่าน & แชท IG", short: "ตั้งค่า" },
};

const ADMIN_PAGE_STEP = 24;

function formatRelativeThai(iso: string | null): string {
  if (!iso) return "เพิ่งอัปเดต";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "เมื่อสักครู่";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ชม. ที่แล้ว`;
  return new Date(iso).toLocaleDateString("th-TH", { day: "numeric", month: "short" });
}

export function AdminClient({
  initialProducts,
  initialConfig,
  initialSyncLogs,
  initialRuntime,
  initialAuthMeta,
}: AdminClientProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<AdminTab>("web-orders");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [qrPanelMounted, setQrPanelMounted] = useState(false);
  const [analyticsMounted, setAnalyticsMounted] = useState(false);
  const [onlineNowCount, setOnlineNowCount] = useState<number | null>(null);
  const [isDark, setIsDark] = useState(false);

  const [products, setProducts] = useState<ProductRecord[]>(initialProducts);
  const [config, setConfig] = useState<StoreConfig>(initialConfig);
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>(initialSyncLogs);
  const [runtime, setRuntime] = useState<RuntimeStatus>(initialRuntime);
  const [authMeta, setAuthMeta] = useState<AdminAuthMeta>(initialAuthMeta);

  const [ordersSummary, setOrdersSummary] = useState({
    totalOrders: 0,
    pendingOrders: 0,
    totalCustomers: 0,
  });

  const [isSyncing, setIsSyncing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null);
  const [pendingStatusAction, setPendingStatusAction] = useState<{
    product: ProductRecord;
    nextStatus: StockStatus;
    mode: "change" | "sync_only";
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Admin Catalog Filters + Pagination
  const [adminSearch, setAdminSearch] = useState("");
  const [adminGroup, setAdminGroup] = useState<"all" | ProductGroup>("all");
  const [adminStatus, setAdminStatus] = useState<
    "all" | StockStatus | "hidden" | "locked"
  >("all");
  const [adminColor, setAdminColor] = useState<string>("all");
  const [adminSize, setAdminSize] = useState<string>("all");
  const [adminLot, setAdminLot] = useState<string>("all");
  const [adminSort, setAdminSort] = useState<"newest" | "price_asc" | "price_desc">("newest");
  const [adminVisibleCount, setAdminVisibleCount] = useState(ADMIN_PAGE_STEP);

  // Security / Change Password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [settingIcebreaker, setSettingIcebreaker] = useState(false);
  const [icebreakerResult, setIcebreakerResult] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Caption Tester state
  const [testCaption, setTestCaption] = useState(CAPTION_PRESETS[0].caption);
  const [testOwnerComment, setTestOwnerComment] = useState("");
  const [testImageUrl, setTestImageUrl] = useState(CAPTION_PRESETS[0].imageUrl);
  const [aiPreview, setAiPreview] = useState<AiClassificationResult | null>(null);
  const [isTestingAi, setIsTestingAi] = useState(false);

  // Third-Party Feed Connector state (Behold.so & Apify)
  const [beholdUrl, setBeholdUrl] = useState(initialConfig.beholdFeedUrl || "");
  const [apifyToken, setApifyToken] = useState("");
  const [apifyLimit, setApifyLimit] = useState<number>(60);
  const [replaceOnImport, setReplaceOnImport] = useState<boolean>(false);

  // Sync theme state on mount
  useEffect(() => {
    setIsDark(document.documentElement.classList.contains("dark"));
  }, []);

  // Lock background scroll & allow ESC to close mobile slide drawer
  useEffect(() => {
    if (!drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen]);

  const toggleTheme = () => {
    const next = !isDark;
    setIsDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("sapap_theme", next ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  };

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }, []);

  const navigateTab = useCallback((tab: AdminTab) => {
    setActiveTab(tab);
    setPreviewMode(false);
    setDrawerOpen(false);
    if (tab === "qr-test") setQrPanelMounted(true);
    if (tab === "analytics") setAnalyticsMounted(true);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, []);

  const openStorePreview = useCallback(() => {
    setDrawerOpen(false);
    setPreviewMode(true);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, []);

  // Keep local products immediately in sync when admin confirms SOLD or cancels in Orders panel
  const handleOrderMutated = useCallback(
    (orderId: string, action: "confirm_sold" | "cancel_release", itemIds: string[]) => {
      const idSet = new Set(itemIds);
      setProducts((prev) =>
        prev.map((p) => {
          if (!idSet.has(p.id)) return p;
          if (action === "confirm_sold") {
            return {
              ...p,
              status: "sold",
              statusSource: "admin_override",
              statusEvidence: `🤖 ❌SOLD❌ (#${orderId})`,
              lockStatusFromIgSync: true,
            };
          }
          return {
            ...p,
            status: "available",
            statusSource: "ig_caption",
            statusEvidence: undefined,
            lockStatusFromIgSync: false,
          };
        })
      );
    },
    []
  );

  // EXACT same storefront counts as customer page (/)
  const counts = useMemo(
    () => computeStorefrontCounts(products, config),
    [products, config]
  );

  const productItems = useMemo(() => products.filter((p) => p.isProduct), [products]);
  const filteredOutItems = useMemo(() => products.filter((p) => !p.isProduct), [products]);

  const adminLots = useMemo(() => {
    const lots = Array.from(
      new Set(
        productItems
          .map((p) => p.lotCode || p.code.match(/^(L\d+)/i)?.[1]?.toUpperCase())
          .filter((x): x is string => Boolean(x))
      )
    );
    return lots.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [productItems]);

  const filteredAdminProducts = useMemo(() => {
    const q = adminSearch.trim().toLowerCase();
    return productItems
      .filter((p) => {
        if (adminGroup !== "all" && p.group !== adminGroup) return false;
        if (adminStatus === "hidden") {
          if (!p.hiddenByAdmin) return false;
        } else if (adminStatus === "locked") {
          if (!p.lockStatusFromIgSync) return false;
        } else if (adminStatus !== "all" && p.status !== adminStatus) {
          return false;
        }
        if (adminColor !== "all") {
          if (adminColor === "อื่นๆ") {
            if (MAIN_COLOR_NAMES.has(p.color)) return false;
          } else if (p.color !== adminColor) {
            return false;
          }
        }
        if (adminSize !== "all") {
          const buckets = p.standardSizes ?? [];
          if (!buckets.includes(adminSize) && p.size !== adminSize) return false;
        }
        if (adminLot !== "all") {
          const itemLot = p.lotCode || p.code.match(/^(L\d+)/i)?.[1]?.toUpperCase();
          if (itemLot !== adminLot) return false;
        }
        if (q) {
          const hay = `${p.code} ${p.lotCode || ""} ${p.title} ${p.category} ${p.color} ${p.size} ${p.measurements} ${p.rawCaption}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (adminSort === "price_asc") return (a.price ?? 999999) - (b.price ?? 999999);
        if (adminSort === "price_desc") return (b.price ?? 0) - (a.price ?? 0);
        return new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime();
      });
  }, [
    productItems,
    adminSearch,
    adminGroup,
    adminStatus,
    adminColor,
    adminSize,
    adminLot,
    adminSort,
  ]);

  const displayedAdminProducts = useMemo(
    () => filteredAdminProducts.slice(0, adminVisibleCount),
    [filteredAdminProducts, adminVisibleCount]
  );

  const hasAdminFilters =
    adminSearch.trim() !== "" ||
    adminGroup !== "all" ||
    adminStatus !== "all" ||
    adminColor !== "all" ||
    adminSize !== "all" ||
    adminLot !== "all" ||
    adminSort !== "newest";

  const resetAdminFilters = () => {
    setAdminSearch("");
    setAdminGroup("all");
    setAdminStatus("all");
    setAdminColor("all");
    setAdminSize("all");
    setAdminLot("all");
    setAdminSort("newest");
    setAdminVisibleCount(ADMIN_PAGE_STEP);
  };

  const jumpToStatusFilter = (status: "all" | StockStatus) => {
    setAdminStatus(status);
    setAdminVisibleCount(ADMIN_PAGE_STEP);
    navigateTab("catalog");
  };

  const handleSetupIcebreaker = async () => {
    setSettingIcebreaker(true);
    setIcebreakerResult(null);
    try {
      const res = await fetch("/api/admin/webhook-setup", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setIcebreakerResult({
          type: "error",
          text: data.error || "ตั้งค่าปุ่ม Icebreaker ไม่สำเร็จ",
        });
        return;
      }
      setIcebreakerResult({
        type: "success",
        text: data.message || "ตั้งค่าปุ่ม Icebreaker บนแชท IG เรียบร้อยแล้ว",
      });
      showToast("ตั้งค่าปุ่ม Icebreaker บนแชท IG สำเร็จ");
    } catch {
      setIcebreakerResult({ type: "error", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
    } finally {
      setSettingIcebreaker(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/admin/logout", { method: "POST" });
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);
    if (!currentPassword.trim() || !newPassword.trim()) {
      setPasswordFeedback({ type: "error", text: "กรุณากรอกรหัสผ่านให้ครบทุกช่อง" });
      return;
    }
    if (newPassword.trim().length < 6) {
      setPasswordFeedback({ type: "error", text: "รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร" });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({ type: "error", text: "รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน" });
      return;
    }

    setSavingPassword(true);
    try {
      const res = await fetch("/api/admin/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setPasswordFeedback({
          type: "error",
          text: data.error || "ไม่สามารถเปลี่ยนรหัสผ่านได้",
        });
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setAuthMeta({
        isDefault: false,
        updatedAt: data.updatedAt || new Date().toISOString(),
        storage: data.storage || authMeta.storage,
      });
      setPasswordFeedback({
        type: "success",
        text: "เปลี่ยนรหัสผ่านเรียบร้อยแล้ว (อุปกรณ์อื่นจะต้องล็อกอินใหม่)",
      });
      showToast("บันทึกรหัสผ่านใหม่สำเร็จ");
    } catch {
      setPasswordFeedback({ type: "error", text: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่" });
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSync = async (
    pullNextPendingDrop = false,
    extra?: {
      beholdFeedUrl?: string;
      apifyToken?: string;
      apifyResultsLimit?: number;
      replaceCatalog?: boolean;
    }
  ) => {
    setIsSyncing(true);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pullNextPendingDrop, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(`ซิงก์ไม่สำเร็จ: ${data.error || "ลองใหม่อีกครั้ง"}`);
        return;
      }
      setProducts(data.products);
      setConfig(data.config);
      setSyncLogs(data.syncLogs);
      setRuntime(data.runtime);
      showToast(data.log?.summary || "ซิงก์ข้อมูล IG สำเร็จ");
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSimulateIgAction = async (
    product: ProductRecord,
    action: "mark_sold_caption" | "mark_sold_comment" | "mark_reserved_comment" | "restore_available"
  ) => {
    setBusyId(product.id);
    try {
      const res = await fetch("/api/ig-simulator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ igPostId: product.igPostId, action }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "จำลองไม่สำเร็จ");
        return;
      }
      setProducts(data.products);
      setConfig(data.config);
      setSyncLogs(data.syncLogs);
      showToast(data.log?.summary || "อัปเดตสำเร็จ");
    } finally {
      setBusyId(null);
    }
  };

  const handlePatchProduct = async (
    id: string,
    patch: Partial<ProductRecord> & { syncIgComment?: boolean }
  ) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok || !data.product) {
        showToast(data?.error || "บันทึกไม่สำเร็จ");
        return;
      }
      setProducts((prev) => prev.map((p) => (p.id === id ? data.product : p)));
      if (editingProduct?.id === id) setEditingProduct(null);
      if (pendingStatusAction?.product.id === id) setPendingStatusAction(null);

      const igRes = data.igCommentResult as
        | {
            ok: boolean;
            action: string;
            deletedCount: number;
            message?: string;
            error?: string;
          }
        | null
        | undefined;

      if (patch.syncIgComment && igRes) {
        if (!igRes.ok) {
          showToast(
            `บันทึก [${data.product.code}] ลง Supabase แล้ว แต่ IG มีปัญหา: ${igRes.error || "ไม่สำเร็จ"}`
          );
        } else if (igRes.action === "posted_sold") {
          showToast(`บันทึก [${data.product.code}] ถาวร + เม้นต์ 🤖 ❌SOLD❌ บน IG แล้ว`);
        } else if (igRes.action === "posted_reserved") {
          showToast(`บันทึก [${data.product.code}] ถาวร + เม้นต์ 🤖 ติดจองบน IG แล้ว`);
        } else if (igRes.action === "deleted") {
          showToast(
            igRes.deletedCount > 0
              ? `บันทึก [${data.product.code}] เป็นพร้อมส่ง + ลบเม้นต์ 🤖 บน IG แล้ว (${igRes.deletedCount})`
              : `บันทึก [${data.product.code}] เป็นพร้อมส่งถาวรแล้ว (ไม่มีเม้นต์ 🤖 ค้างบน IG)`
          );
        } else {
          showToast(`บันทึก [${data.product.code}] ถาวรลง Supabase เรียบร้อย`);
        }
      } else {
        showToast(`บันทึก [${data.product.code}] ถาวรลง Supabase เรียบร้อย`);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteProduct = async (product: ProductRecord) => {
    setBusyId(product.id);
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(product.id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setProducts((prev) => prev.filter((p) => p.id !== product.id));
        showToast(`ลบ [${product.code}] ออกจากแค็ตตาล็อกแล้ว`);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateConfig = async (patch: Partial<StoreConfig>) => {
    const res = await fetch("/api/store", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (res.ok && data.config) {
      setConfig(data.config);
      showToast("บันทึกการตั้งค่าแล้ว");
    }
  };

  const handleRunAiTest = async (commitToStore: boolean) => {
    if (!testCaption.trim()) return;
    setIsTestingAi(true);
    try {
      const res = await fetch("/api/ai-classify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caption: testCaption,
          ownerComment: testOwnerComment,
          imageUrl: testImageUrl,
          commitToStore,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "วิเคราะห์ไม่สำเร็จ");
        return;
      }
      setAiPreview(data.classification);
      if (commitToStore && data.product) {
        setProducts((prev) => [data.product, ...prev]);
        showToast(
          data.classification.isProduct
            ? `เพิ่ม [${data.product.code}] ขึ้นหน้าร้านแล้ว`
            : "โพสต์นี้ไม่ใช่สินค้า ระบบเก็บไว้ในรายการโพสต์ประกาศแล้ว"
        );
      }
    } finally {
      setIsTestingAi(false);
    }
  };

  // ==================== IN-APP STOREFRONT PREVIEW MODE ====================
  if (previewMode) {
    return (
      <AdminStorePreview
        products={products}
        config={config}
        onExit={() => setPreviewMode(false)}
        onRefreshData={() => void handleSync(false)}
        isSyncing={isSyncing}
      />
    );
  }

  // ==================== SIDEBAR NAVIGATION ITEMS ====================
  const mainNavItems: Array<{
    id: AdminTab;
    label: string;
    icon: typeof PackageCheck;
    badge?: number | string;
    badgeTone?: "amber" | "emerald" | "neutral";
  }> = [
    {
      id: "web-orders",
      label: "ออเดอร์ & ลูกค้า",
      icon: PackageCheck,
      badge: ordersSummary.pendingOrders > 0 ? ordersSummary.pendingOrders : ordersSummary.totalOrders || undefined,
      badgeTone: ordersSummary.pendingOrders > 0 ? "amber" : "neutral",
    },
    {
      id: "analytics",
      label: "สถิติเว็บ",
      icon: BarChart3,
      badge:
        onlineNowCount !== null && onlineNowCount > 0
          ? `${onlineNowCount} ออนไลน์`
          : undefined,
      badgeTone: "emerald",
    },
    {
      id: "catalog",
      label: "จัดการสินค้า",
      icon: ShoppingBag,
      badge: counts.loadedTotal,
      badgeTone: "neutral",
    },
  ];

  const toolNavItems: Array<{
    id: AdminTab;
    label: string;
    icon: typeof Filter;
    badge?: number;
  }> = [
    {
      id: "filtered-logs",
      label: "โพสต์ประกาศ & ประวัติซิงก์",
      icon: Filter,
      badge: filteredOutItems.length > 0 ? filteredOutItems.length : undefined,
    },
    { id: "ai-tester", label: "ทดสอบแคปชัน IG", icon: Wand2 },
    { id: "qr-test", label: "เทสโอน QR ถุงเงิน", icon: QrCode },
    { id: "ig-api-guide", label: "เชื่อมต่อ IG API", icon: Instagram },
    { id: "security", label: "รหัสผ่าน & แชท IG", icon: KeyRound },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white text-[#181715] dark:bg-[#161513] dark:text-[#F3EFE8]">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-[#ECE6DC] px-4 py-3.5 dark:border-[#282623]">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src="/logo.jpg"
            alt="สภาพสุภาพ สโตร์"
            className="h-9 w-9 shrink-0 rounded-xl border border-[#D8C7B8] object-cover dark:border-[#3A3631]"
          />
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-extrabold text-[#181715] dark:text-[#F5F2EB]">
              สภาพสุภาพ สโตร์
            </p>
            <p className="flex items-center gap-1 text-[10.5px] text-stone-500 dark:text-stone-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span className="truncate">
                {runtime.hasLiveIg ? "IG Live" : "โหมดทดสอบ"} · {formatRelativeThai(config.lastSyncAt)}
              </span>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="ปิดเมนู"
          className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 lg:hidden dark:text-stone-400 dark:hover:bg-[#24221F]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Nav Groups */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        <div>
          <p className="mb-1.5 px-2.5 text-[10.5px] font-bold tracking-wider text-stone-400 uppercase dark:text-stone-500">
            จัดการร้าน
          </p>
          <div className="space-y-1">
            {mainNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-bold transition ${
                    isActive
                      ? "bg-[#181715] text-white shadow-2xs dark:bg-[#F3EFE8] dark:text-[#111110]"
                      : "text-stone-700 hover:bg-[#F5F1E9] dark:text-stone-300 dark:hover:bg-[#22201D]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        item.badgeTone === "amber"
                          ? "bg-amber-500 text-white"
                          : item.badgeTone === "emerald"
                          ? "bg-emerald-600 text-white"
                          : isActive
                          ? "bg-white/20 text-white dark:bg-black/15 dark:text-[#111110]"
                          : "bg-stone-100 text-stone-600 dark:bg-[#262421] dark:text-stone-300"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}

            {/* In-App Storefront Preview Action */}
            <button
              type="button"
              onClick={openStorePreview}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2.5 text-left text-xs font-bold text-emerald-900 transition hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/70"
            >
              <span className="flex items-center gap-2.5">
                <Smartphone className="h-4 w-4 shrink-0" />
                <span>จำลองหน้าร้าน</span>
              </span>
              <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9.5px] font-extrabold text-white">
                พรีวิว
              </span>
            </button>
          </div>
        </div>

        <div>
          <p className="mb-1.5 px-2.5 text-[10.5px] font-bold tracking-wider text-stone-400 uppercase dark:text-stone-500">
            เครื่องมือ & ตั้งค่า
          </p>
          <div className="space-y-1">
            {toolNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-bold transition ${
                    isActive
                      ? "bg-[#181715] text-white shadow-2xs dark:bg-[#F3EFE8] dark:text-[#111110]"
                      : "text-stone-700 hover:bg-[#F5F1E9] dark:text-stone-300 dark:hover:bg-[#22201D]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        isActive
                          ? "bg-white/20 text-white dark:bg-black/15 dark:text-[#111110]"
                          : "bg-stone-100 text-stone-600 dark:bg-[#262421] dark:text-stone-300"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Sidebar Footer Actions */}
      <div className="space-y-2 border-t border-[#ECE6DC] p-3 dark:border-[#282623]">
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            void handleSync(false);
          }}
          disabled={isSyncing}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#181715] px-3 py-2 text-xs font-bold text-white transition hover:bg-stone-800 disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110] dark:hover:bg-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
          <span>{isSyncing ? "กำลังซิงก์ IG..." : "ซิงก์ IG ตอนนี้"}</span>
        </button>

        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-600 hover:text-white disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>{loggingOut ? "กำลังออก..." : "ออกจากระบบ"}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-[#FAF8F4] text-[#181715] dark:bg-[#111110] dark:text-[#F3EFE8]">
      {/* Desktop Fixed Left Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-[#E6E0D5] lg:sticky lg:top-0 lg:block lg:h-screen dark:border-[#282623]">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Out Sidebar Drawer */}
      <div
        className={`fixed inset-0 z-50 lg:hidden ${
          drawerOpen ? "pointer-events-auto" : "pointer-events-none"
        }`}
        aria-hidden={!drawerOpen}
      >
        <div
          onClick={() => setDrawerOpen(false)}
          className={`absolute inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 ${
            drawerOpen ? "opacity-100" : "opacity-0"
          }`}
        />
        <aside
          className={`absolute inset-y-0 left-0 w-[276px] max-w-[84vw] shadow-2xl transition-transform duration-200 ease-out ${
            drawerOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          {sidebarContent}
        </aside>
      </div>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Sticky Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-[#E6E0D5] bg-[#FAF8F4]/95 px-3 backdrop-blur-md sm:px-5 dark:border-[#282623] dark:bg-[#111110]/95">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="เปิดเมนูหลังบ้าน"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#DFD8CC] bg-white text-[#181715] transition hover:border-[#181715] lg:hidden dark:border-[#302D29] dark:bg-[#191816] dark:text-stone-100"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>
            <img
              src="/logo.jpg"
              alt="สภาพสุภาพ สโตร์"
              className="h-8 w-8 shrink-0 rounded-lg border border-[#D8C7B8] object-cover lg:hidden dark:border-[#3A3631]"
            />
            <div className="min-w-0">
              <h1 className="truncate text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                {TAB_TITLES[activeTab].title}
              </h1>
              <p className="hidden text-[11px] text-stone-500 sm:block dark:text-stone-400">
                @{config.igUsername} · อัปเดต {formatRelativeThai(config.lastSyncAt)}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={openStorePreview}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950/80"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>ดูหน้าร้าน</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSync(false)}
              disabled={isSyncing}
              title="ซิงก์ข้อมูลล่าสุดจาก IG"
              aria-label="ซิงก์ IG"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#DFD8CC] bg-white text-[#181715] transition hover:border-[#181715] disabled:opacity-50 dark:border-[#302D29] dark:bg-[#191816] dark:text-stone-200"
            >
              <RefreshCw className={`h-4 w-4 ${isSyncing ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? "โหมดสว่าง" : "โหมดมืด"}
              title={isDark ? "โหมดสว่าง" : "โหมดมืด"}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#DFD8CC] bg-white text-[#181715] transition hover:border-[#181715] dark:border-[#302D29] dark:bg-[#191816] dark:text-amber-300"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Toast */}
        {toast && (
          <div className="fixed right-3 bottom-20 left-3 z-50 mx-auto flex max-w-md items-center gap-2 rounded-2xl bg-[#181715] px-4 py-2.5 text-xs font-semibold text-white shadow-xl lg:right-5 lg:bottom-5 lg:left-auto dark:bg-[#F3EFE8] dark:text-[#111110]">
            <Check className="h-4 w-4 shrink-0 text-emerald-400 dark:text-emerald-600" />
            <span>{toast}</span>
          </div>
        )}

        {/* Main Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-3 pt-4 pb-24 sm:px-5 lg:px-6 lg:pb-12">
          {/* Compact Synced KPI Strip (100% matched with customer storefront counts!) */}
          {(activeTab === "web-orders" || activeTab === "catalog") && (
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
              <button
                type="button"
                onClick={() => jumpToStatusFilter("all")}
                className="rounded-2xl border border-[#E6E0D5] bg-white p-3 text-left transition hover:border-[#181715] dark:border-[#2C2A26] dark:bg-[#191816] dark:hover:border-stone-500"
              >
                <p className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                  รายการทั้งหมด
                </p>
                <p className="mt-0.5 font-display text-xl font-extrabold text-[#181715] sm:text-2xl dark:text-[#F5F2EB]">
                  {counts.displayTotal.toLocaleString()}
                </p>
                <p className="truncate text-[10px] text-stone-400 dark:text-stone-500">
                  เสื้อ {counts.shirts} · กางเกง {counts.pants} · กระเป๋า {counts.bags} · หมวก {counts.hats}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToStatusFilter("available")}
                className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-3 text-left transition hover:border-emerald-500 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:hover:border-emerald-600"
              >
                <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                  ตัวว่าง (พร้อมส่ง)
                </p>
                <p className="mt-0.5 font-display text-xl font-extrabold text-emerald-900 sm:text-2xl dark:text-emerald-200">
                  {counts.available.toLocaleString()}
                </p>
                <p className="truncate text-[10px] text-emerald-700/80 dark:text-emerald-400/80">
                  พร้อมสั่งซื้อทันที
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToStatusFilter("reserved")}
                className="rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-left transition hover:border-amber-500 dark:border-amber-800/70 dark:bg-amber-950/40 dark:hover:border-amber-600"
              >
                <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  ติดจอง
                </p>
                <p className="mt-0.5 font-display text-xl font-extrabold text-amber-900 sm:text-2xl dark:text-amber-200">
                  {counts.reserved.toLocaleString()}
                </p>
                <p className="truncate text-[10px] text-amber-700/80 dark:text-amber-400/80">
                  รอโอน / ติดคิว
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToStatusFilter("sold")}
                className="rounded-2xl border border-[#DFD8CC] bg-stone-100/90 p-3 text-left transition hover:border-stone-500 dark:border-[#322F2B] dark:bg-[#22201D] dark:hover:border-stone-500"
              >
                <p className="text-[11px] font-semibold text-stone-600 dark:text-stone-400">
                  ขายแล้ว (SOLD)
                </p>
                <p className="mt-0.5 font-display text-xl font-extrabold text-[#181715] sm:text-2xl dark:text-[#F5F2EB]">
                  {counts.displaySold.toLocaleString()}
                </p>
                <p className="truncate text-[10px] text-stone-500 dark:text-stone-400">
                  ล็อตล่าสุด {counts.loadedSold} ชิ้น
                </p>
              </button>
            </div>
          )}

          {/* ==================== TAB: WEB ORDERS & CUSTOMERS (Persistent Mount = Zero Flicker!) ==================== */}
          <div className={activeTab === "web-orders" ? "block" : "hidden"}>
            <AdminOrdersPanel
              onOrdersSummary={setOrdersSummary}
              onOrderMutated={handleOrderMutated}
            />
          </div>

          {/* ==================== TAB: WEB ANALYTICS DASHBOARD ==================== */}
          {analyticsMounted && (
            <div className={activeTab === "analytics" ? "block" : "hidden"}>
              <AdminAnalyticsPanel onOnlineCountChange={setOnlineNowCount} />
            </div>
          )}

          {/* ==================== TAB: CATALOG ==================== */}
          {activeTab === "catalog" && (
            <section className="space-y-3">
              {/* Compact Filter & Sync Settings Toolbar */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs sm:p-4 dark:border-[#2C2A26] dark:bg-[#191816]">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="relative col-span-2 lg:col-span-2">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                    <input
                      type="text"
                      value={adminSearch}
                      onChange={(e) => {
                        setAdminSearch(e.target.value);
                        setAdminVisibleCount(ADMIN_PAGE_STEP);
                      }}
                      placeholder="ค้นหารหัส L239, ชื่อ, ขนาด..."
                      className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] py-2 pr-3 pl-8 text-xs font-medium text-[#181715] placeholder:text-stone-400 focus:border-[#181715] focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100 dark:focus:border-[#F3EFE8]"
                    />
                  </div>

                  <select
                    aria-label="กรองหมวดสินค้า"
                    value={adminGroup}
                    onChange={(e) => {
                      setAdminGroup(e.target.value as "all" | ProductGroup);
                      setAdminVisibleCount(ADMIN_PAGE_STEP);
                    }}
                    className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                  >
                    <option value="all">ทุกหมวด ({productItems.length})</option>
                    <option value="shirt">เสื้อ ({counts.shirts})</option>
                    <option value="pants">กางเกง ({counts.pants})</option>
                    <option value="bag">กระเป๋า ({counts.bags})</option>
                    <option value="hat">หมวก ({counts.hats})</option>
                  </select>

                  <select
                    aria-label="กรองสถานะสินค้า"
                    value={adminStatus}
                    onChange={(e) => {
                      setAdminStatus(
                        e.target.value as "all" | StockStatus | "hidden" | "locked"
                      );
                      setAdminVisibleCount(ADMIN_PAGE_STEP);
                    }}
                    className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                  >
                    <option value="all">ทุกสถานะ</option>
                    <option value="available">ตัวว่าง ({counts.available})</option>
                    <option value="reserved">ติดจอง ({counts.reserved})</option>
                    <option value="sold">ขายแล้ว ({counts.loadedSold})</option>
                    <option value="hidden">ซ่อนไว้ ({counts.hiddenCount})</option>
                    <option value="locked">ล็อกสถานะ</option>
                  </select>

                  <select
                    aria-label="กรองสี"
                    value={adminColor}
                    onChange={(e) => {
                      setAdminColor(e.target.value);
                      setAdminVisibleCount(ADMIN_PAGE_STEP);
                    }}
                    className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                  >
                    <option value="all">ทุกสี</option>
                    {MAIN_COLOR_FILTER_OPTIONS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>

                  <div className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-1 lg:col-span-1">
                    <select
                      aria-label="กรองไซส์"
                      value={adminSize}
                      onChange={(e) => {
                        setAdminSize(e.target.value);
                        setAdminVisibleCount(ADMIN_PAGE_STEP);
                      }}
                      className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2 py-2 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    >
                      <option value="all">ไซส์</option>
                      {ALL_SIZE_FILTER_OPTIONS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="กรอง LOT"
                      value={adminLot}
                      onChange={(e) => {
                        setAdminLot(e.target.value);
                        setAdminVisibleCount(ADMIN_PAGE_STEP);
                      }}
                      className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2 py-2 text-xs font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    >
                      <option value="all">LOT</option>
                      {adminLots.map((lot) => (
                        <option key={lot} value={lot}>
                          {lot}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Compact Footer Row: Result Count + Sync Toggles + Sort */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1EDE5] pt-2.5 text-[11px] dark:border-[#282623]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-stone-600 dark:text-stone-400">
                      พบ <strong className="text-[#181715] dark:text-stone-100">{filteredAdminProducts.length}</strong> ชิ้น
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#FAF8F4] px-2 py-1 font-semibold text-stone-600 dark:bg-[#24221F] dark:text-stone-300">
                      <input
                        type="checkbox"
                        checked={config.syncSoldFromCaption}
                        onChange={(e) =>
                          handleUpdateConfig({ syncSoldFromCaption: e.target.checked })
                        }
                        className="accent-[#181715]"
                      />
                      <span>ซิงก์แคปชัน</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#FAF8F4] px-2 py-1 font-semibold text-stone-600 dark:bg-[#24221F] dark:text-stone-300">
                      <input
                        type="checkbox"
                        checked={config.syncSoldFromOwnerComment}
                        onChange={(e) =>
                          handleUpdateConfig({ syncSoldFromOwnerComment: e.target.checked })
                        }
                        className="accent-[#181715]"
                      />
                      <span>ซิงก์เม้นต์ร้าน</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="เรียงลำดับ"
                      value={adminSort}
                      onChange={(e) => setAdminSort(e.target.value as typeof adminSort)}
                      className="rounded-lg border border-[#DFD8CC] bg-[#FAF8F4] px-2 py-1 text-[11px] font-semibold text-stone-700 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-200"
                    >
                      <option value="newest">ล่าสุด</option>
                      <option value="price_asc">ราคา น้อย → มาก</option>
                      <option value="price_desc">ราคา มาก → น้อย</option>
                    </select>
                    {hasAdminFilters && (
                      <button
                        type="button"
                        onClick={resetAdminFilters}
                        className="inline-flex items-center gap-0.5 rounded-lg bg-rose-50 px-2 py-1 font-bold text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-800/70"
                      >
                        <X className="h-3 w-3" />
                        <span>ล้าง</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Product List */}
              {filteredAdminProducts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#D6CEC0] bg-white px-5 py-12 text-center dark:border-[#34312D] dark:bg-[#191816]">
                  <p className="text-sm font-bold text-[#181715] dark:text-stone-100">
                    ไม่พบสินค้าที่ตรงกับตัวกรอง
                  </p>
                  <button
                    type="button"
                    onClick={resetAdminFilters}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#181715] px-4 py-2 text-xs font-bold text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    ล้างตัวกรอง
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {displayedAdminProducts.map((item) => {
                    const st = STATUS_LABELS[item.status];
                    const isBusy = busyId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border bg-white p-3 shadow-2xs transition sm:p-3.5 dark:bg-[#191816] ${
                          item.hiddenByAdmin
                            ? "border-dashed border-stone-300 opacity-65 dark:border-[#3A3733]"
                            : "border-[#E6E0D5] dark:border-[#2C2A26]"
                        }`}
                      >
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                          {/* Left: Thumbnail + Info */}
                          <div className="flex min-w-0 items-start gap-3">
                            <img
                              src={getThumbUrl(item.imageUrl, 360)}
                              alt={item.title}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                const img = e.currentTarget;
                                if (img.dataset.fallbackDone) return;
                                img.dataset.fallbackDone = "1";
                                img.src = item.imageUrl;
                              }}
                              className="h-16 w-16 shrink-0 rounded-xl border border-[#EAE4D9] bg-[#F4F1EB] object-cover sm:h-20 sm:w-20 dark:border-[#302D29] dark:bg-[#24221F]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[10.5px] font-bold text-stone-700 dark:bg-[#262421] dark:text-stone-200">
                                  {item.code}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${st.badgeClass}`}
                                >
                                  <span className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`} />
                                  {st.label}
                                </span>
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#F4F1EB] px-2 py-0.5 text-[10.5px] font-semibold text-stone-600 dark:bg-[#262421] dark:text-stone-300">
                                  {item.group === "bag" ? (
                                    <ShoppingBag className="h-2.5 w-2.5" />
                                  ) : (
                                    <Shirt className="h-2.5 w-2.5" />
                                  )}
                                  {item.category}
                                </span>
                                {item.lockStatusFromIgSync && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                                    <Lock className="h-2.5 w-2.5" />
                                    ล็อก
                                  </span>
                                )}
                                {item.hiddenByAdmin && (
                                  <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                                    ซ่อน
                                  </span>
                                )}
                              </div>

                              <h3 className="mt-1 truncate text-xs font-bold text-[#181715] sm:text-sm dark:text-[#F5F2EB]">
                                {item.title}
                              </h3>

                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-stone-600 dark:text-stone-400">
                                <span className="inline-flex items-center gap-1">
                                  <span
                                    className="h-2.5 w-2.5 rounded-full border border-stone-300 dark:border-stone-600"
                                    style={{ backgroundColor: item.colorHex }}
                                  />
                                  สี{item.color}
                                </span>
                                <span>{item.size}</span>
                                <span className="font-display font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                                  {item.price ? `฿${item.price.toLocaleString()}` : "-"}
                                </span>
                              </div>

                              {item.statusEvidence && (
                                <p className="mt-1 truncate text-[10.5px] text-stone-500 dark:text-stone-400">
                                  {STATUS_SOURCE_LABELS[item.statusSource]} · {item.statusEvidence}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Right: Compact Action Row */}
                          <div className="flex flex-col gap-2 lg:items-end">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <select
                                aria-label="เปลี่ยนสถานะสินค้า"
                                value={item.status}
                                disabled={isBusy}
                                onChange={(e) => {
                                  const nextStatus = e.target.value as StockStatus;
                                  if (nextStatus === item.status) return;
                                  setPendingStatusAction({
                                    product: item,
                                    nextStatus,
                                    mode: "change",
                                  });
                                }}
                                className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                              >
                                <option value="available">ตัวว่าง</option>
                                <option value="reserved">ติดจอง</option>
                                <option value="sold">ขายแล้ว</option>
                              </select>

                              {runtime.hasLiveIg && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setPendingStatusAction({
                                      product: item,
                                      nextStatus: item.status,
                                      mode: "sync_only",
                                    })
                                  }
                                  title="ยืนยันให้บอทไปเม้นต์ / ลบเม้นต์ 🤖 บนโพสต์ IG ตามสถานะนี้"
                                  className="inline-flex items-center gap-1 rounded-xl border border-pink-200 bg-pink-50 px-2.5 py-1.5 text-[11.5px] font-bold text-pink-700 transition hover:bg-pink-600 hover:text-white disabled:opacity-50 dark:border-pink-900/60 dark:bg-pink-950/40 dark:text-pink-300 dark:hover:bg-pink-600 dark:hover:text-white"
                                >
                                  <Instagram className="h-3 w-3" />
                                  <span>เม้นต์ IG</span>
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handlePatchProduct(item.id, {
                                    lockStatusFromIgSync: !item.lockStatusFromIgSync,
                                  })
                                }
                                title="ล็อกสถานะไม่ให้ซิงก์ IG เขียนทับ"
                                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-semibold transition ${
                                  item.lockStatusFromIgSync
                                    ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                                    : "border-[#DFD8CC] bg-white text-stone-600 hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-300"
                                }`}
                              >
                                {item.lockStatusFromIgSync ? (
                                  <Lock className="h-3 w-3" />
                                ) : (
                                  <Unlock className="h-3 w-3" />
                                )}
                                <span>{item.lockStatusFromIgSync ? "ล็อกอยู่" : "ล็อก"}</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handlePatchProduct(item.id, {
                                    hiddenByAdmin: !item.hiddenByAdmin,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-stone-700 hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-300"
                              >
                                {item.hiddenByAdmin ? (
                                  <Eye className="h-3 w-3" />
                                ) : (
                                  <EyeOff className="h-3 w-3" />
                                )}
                                <span>{item.hiddenByAdmin ? "แสดง" : "ซ่อน"}</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setEditingProduct(item)}
                                className="inline-flex items-center gap-1 rounded-xl bg-[#181715] px-2.5 py-1.5 text-[11.5px] font-semibold text-white hover:bg-stone-800 dark:bg-[#F3EFE8] dark:text-[#111110]"
                              >
                                <Pencil className="h-3 w-3" />
                                <span>แก้</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteProduct(item)}
                                title="ลบรายการนี้"
                                className="rounded-xl border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-600 hover:text-white dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            {/* Only show demo IG simulator row when NOT on live Meta IG */}
                            {!runtime.hasLiveIg && (
                              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#FAF8F4] px-2 py-1 text-[10.5px] ring-1 ring-[#EAE4D9] dark:bg-[#22201D] dark:ring-[#34312D]">
                                <span className="font-bold text-pink-600 dark:text-pink-400">
                                  จำลอง IG:
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleSimulateIgAction(item, "mark_sold_caption")}
                                  className="rounded-md bg-white px-1.5 py-0.5 font-semibold text-stone-700 ring-1 ring-stone-200 dark:bg-[#191816] dark:text-stone-300 dark:ring-[#34312D]"
                                >
                                  SOLD
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleSimulateIgAction(item, "mark_reserved_comment")}
                                  className="rounded-md bg-white px-1.5 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200 dark:bg-[#191816] dark:text-amber-300 dark:ring-amber-800"
                                >
                                  ติดจอง
                                </button>
                                {item.status !== "available" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleSimulateIgAction(item, "restore_available")}
                                    className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-800"
                                  >
                                    ว่าง
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {filteredAdminProducts.length > adminVisibleCount && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setAdminVisibleCount((c) => c + ADMIN_PAGE_STEP)}
                    className="rounded-full bg-[#181715] px-4 py-2 text-xs font-bold text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                  >
                    โหลดเพิ่ม +{Math.min(ADMIN_PAGE_STEP, filteredAdminProducts.length - adminVisibleCount)} (เหลือ {filteredAdminProducts.length - adminVisibleCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdminVisibleCount(filteredAdminProducts.length)}
                    className="rounded-full border border-[#D8D0C3] bg-white px-4 py-2 text-xs font-semibold text-stone-700 dark:border-[#34312D] dark:bg-[#191816] dark:text-stone-300"
                  >
                    แสดงทั้งหมด
                  </button>
                </div>
              )}
            </section>
          )}

          {/* ==================== TAB: FILTERED POSTS (ANNOUNCEMENTS) & SYNC LOGS ==================== */}
          {activeTab === "filtered-logs" && (
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-6 dark:border-[#2C2A26] dark:bg-[#191816]">
                <h2 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                  โพสต์ประกาศ / ไม่ใช่สินค้า ({filteredOutItems.length})
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                  โพสต์แจ้งเลขพัสดุ รีวิวลูกค้า หรือประกาศล็อตใหม่จาก IG ที่ระบบซ่อนไว้ไม่ให้ปนกับหน้าร้าน (กดกู้คืนเป็นสินค้าได้หากคัดผิด)
                </p>

                <div className="mt-3.5 space-y-2.5">
                  {filteredOutItems.length === 0 ? (
                    <p className="rounded-xl bg-[#FAF8F4] p-5 text-center text-xs text-stone-500 dark:bg-[#22201D] dark:text-stone-400">
                      ไม่มีโพสต์ที่ถูกซ่อนไว้
                    </p>
                  ) : (
                    filteredOutItems.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] p-3 dark:border-[#2E2B27] dark:bg-[#22201D]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                            ซ่อนจากหน้าร้าน
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handlePatchProduct(item.id, {
                                isProduct: true,
                                group: "shirt",
                                category: "เสื้อยืด",
                              })
                            }
                            className="text-xs font-bold text-[#181715] underline hover:text-emerald-700 dark:text-stone-200 dark:hover:text-emerald-400"
                          >
                            กู้คืนเป็นสินค้า
                          </button>
                        </div>
                        <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-stone-700 dark:text-stone-300">
                          {item.rawCaption}
                        </p>
                        {item.aiReason && (
                          <p className="mt-1.5 text-[11px] font-medium text-rose-700 dark:text-rose-400">
                            เหตุผล: {item.aiReason}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-6 dark:border-[#2C2A26] dark:bg-[#191816]">
                <h2 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                  ประวัติการซิงก์ IG
                </h2>
                <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                  บันทึกการดึงโพสต์ใหม่และการอัปเดตสถานะ SOLD / ติดจอง
                </p>

                <div className="mt-3.5 space-y-2.5">
                  {syncLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl border border-[#EAE4D9] bg-[#FAF8F4] p-3 dark:border-[#2E2B27] dark:bg-[#22201D]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-xs font-bold text-[#181715] dark:text-[#F5F2EB]">
                          {new Date(log.timestamp).toLocaleString("th-TH")}
                        </span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-stone-600 ring-1 ring-stone-200 dark:bg-[#191816] dark:text-stone-300 dark:ring-[#34312D]">
                          {log.mode === "live-ig"
                            ? "Meta IG API"
                            : log.mode === "behold"
                            ? "Behold.so"
                            : log.mode === "apify"
                            ? "Apify"
                            : "IG Sync"}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-semibold text-stone-800 dark:text-stone-200">
                        {log.summary}
                      </p>
                      <ul className="mt-1 space-y-0.5 text-[11px] text-stone-600 dark:text-stone-400">
                        {log.details.map((d, idx) => (
                          <li key={idx}>• {d}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* ==================== TAB: CAPTION TESTER ==================== */}
          {activeTab === "ai-tester" && (
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-7 dark:border-[#2C2A26] dark:bg-[#191816]">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-amber-500" />
                  <h2 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                    ทดสอบอ่านแคปชัน IG
                  </h2>
                </div>
                <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                  วางแคปชันจากโพสต์ร้านเพื่อเช็กว่าระบบแยกหมวด สี ไซส์ ราคา และสถานะได้ตรงไหม
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {CAPTION_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setTestCaption(preset.caption);
                        setTestOwnerComment(preset.ownerComment);
                        setTestImageUrl(preset.imageUrl);
                        setAiPreview(null);
                      }}
                      className="rounded-full border border-[#E2DCD1] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-semibold text-stone-700 hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-300"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="mt-3 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      แคปชัน IG
                    </label>
                    <textarea
                      rows={5}
                      value={testCaption}
                      onChange={(e) => setTestCaption(e.target.value)}
                      placeholder="วางแคปชันโพสต์ IG ที่นี่..."
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] p-2.5 text-xs text-[#181715] focus:border-[#181715] focus:outline-none sm:text-sm dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-stone-700 dark:text-stone-300">
                        คอมเมนต์ร้าน (ถ้ามี)
                      </label>
                      <input
                        type="text"
                        value={testOwnerComment}
                        onChange={(e) => setTestOwnerComment(e.target.value)}
                        placeholder="เช่น ⚠️1คิวDM⚠️ หรือ SOLD"
                        className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-stone-700 dark:text-stone-300">
                        รูปตัวอย่าง
                      </label>
                      <select
                        value={testImageUrl}
                        onChange={(e) => setTestImageUrl(e.target.value)}
                        className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                      >
                        {SAMPLE_IMAGES.map((img) => (
                          <option key={img.url} value={img.url}>
                            {img.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isTestingAi}
                      onClick={() => handleRunAiTest(false)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#181715] bg-white px-3.5 py-2 text-xs font-bold text-[#181715] disabled:opacity-50 dark:border-[#F3EFE8] dark:bg-[#22201D] dark:text-stone-100"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{isTestingAi ? "กำลังวิเคราะห์..." : "ทดสอบอ่านแคปชัน"}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isTestingAi}
                      onClick={() => handleRunAiTest(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>เพิ่มลงแค็ตตาล็อก</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-5 dark:border-[#2C2A26] dark:bg-[#191816]">
                <h3 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                  ผลการแยกข้อมูล
                </h3>
                {!aiPreview ? (
                  <div className="mt-4 rounded-xl border border-dashed border-[#DFD8CC] bg-[#FAF8F4] px-4 py-10 text-center dark:border-[#34312D] dark:bg-[#22201D]">
                    <Wand2 className="mx-auto h-7 w-7 text-stone-400" />
                    <p className="mt-2 text-xs font-semibold text-stone-600 dark:text-stone-400">
                      กด &ldquo;ทดสอบอ่านแคปชัน&rdquo; เพื่อดูผลลัพธ์
                    </p>
                  </div>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    <div
                      className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                        aiPreview.isProduct
                          ? "border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200"
                          : "border-rose-200 bg-rose-50 text-rose-950 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
                      }`}
                    >
                      {aiPreview.isProduct ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                      )}
                      <div>
                        <p className="font-bold">
                          {aiPreview.isProduct ? "เป็นโพสต์ขายสินค้า" : "ซ่อนอัตโนมัติ (ไม่ใช่สินค้า)"}
                        </p>
                        <p className="mt-0.5 opacity-90">{aiPreview.reason}</p>
                      </div>
                    </div>

                    {aiPreview.isProduct && (
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="col-span-2 rounded-xl bg-[#FAF8F4] p-2.5 dark:bg-[#22201D]">
                          <span className="text-[10.5px] text-stone-500 dark:text-stone-400">ชื่อสินค้า</span>
                          <p className="mt-0.5 font-bold text-[#181715] dark:text-[#F5F2EB]">
                            {aiPreview.title}
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#FAF8F4] p-2.5 dark:bg-[#22201D]">
                          <span className="text-[10.5px] text-stone-500 dark:text-stone-400">หมวด</span>
                          <p className="mt-0.5 font-bold text-[#181715] dark:text-[#F5F2EB]">
                            {aiPreview.category}
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#FAF8F4] p-2.5 dark:bg-[#22201D]">
                          <span className="text-[10.5px] text-stone-500 dark:text-stone-400">สี</span>
                          <p className="mt-0.5 flex items-center gap-1.5 font-bold text-[#181715] dark:text-[#F5F2EB]">
                            <span
                              className="h-2.5 w-2.5 rounded-full border border-stone-300"
                              style={{ backgroundColor: aiPreview.colorHex }}
                            />
                            สี{aiPreview.color}
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#FAF8F4] p-2.5 dark:bg-[#22201D]">
                          <span className="text-[10.5px] text-stone-500 dark:text-stone-400">ขนาด</span>
                          <p className="mt-0.5 font-bold text-[#181715] dark:text-[#F5F2EB]">
                            {aiPreview.size}
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#FAF8F4] p-2.5 dark:bg-[#22201D]">
                          <span className="text-[10.5px] text-stone-500 dark:text-stone-400">ราคา & สถานะ</span>
                          <p className="mt-0.5 font-bold text-[#181715] dark:text-[#F5F2EB]">
                            {aiPreview.price ? `฿${aiPreview.price.toLocaleString()}` : "-"} ·{" "}
                            {STATUS_LABELS[aiPreview.status].label}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* ==================== TAB: IG API CONNECTORS ==================== */}
          {activeTab === "ig-api-guide" && (
            <section className="space-y-4">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs dark:border-emerald-800/70 dark:bg-emerald-950/40">
                <p className="font-extrabold text-emerald-900 dark:text-emerald-200">
                  สถานะปัจจุบัน: {runtime.igMode}
                </p>
                <p className="mt-1 text-emerald-800 dark:text-emerald-300">
                  เว็บเชื่อมต่อกับ Meta Instagram Graph API โดยตรงแล้ว (ดึงโพสต์ + คอมเมนต์ + ซิงก์ SOLD อัตโนมัติ) ส่วนด้านล่างเป็นช่องทางสำรอง (Behold.so / Apify)
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Behold.so */}
                <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs dark:border-[#2C2A26] dark:bg-[#191816]">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                      Behold.so (JSON Feed)
                    </h2>
                    <a
                      href="https://behold.so"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-full border border-[#DFD8CC] px-2.5 py-1 text-[11px] font-bold text-[#181715] dark:border-[#34312D] dark:text-stone-200"
                    >
                      เปิดเว็บ →
                    </a>
                  </div>
                  <div className="mt-3 space-y-2">
                    <input
                      type="url"
                      value={beholdUrl}
                      onChange={(e) => setBeholdUrl(e.target.value)}
                      placeholder="https://feeds.behold.so/xxxxxxxxxxxx"
                      className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    />
                    <button
                      type="button"
                      disabled={isSyncing || !beholdUrl.trim()}
                      onClick={() =>
                        handleSync(false, {
                          beholdFeedUrl: beholdUrl.trim(),
                          replaceCatalog: replaceOnImport,
                        })
                      }
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
                      <span>ดึงจาก Behold.so</span>
                    </button>
                  </div>
                </div>

                {/* Apify */}
                <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs dark:border-[#2C2A26] dark:bg-[#191816]">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                      Apify (ดึงหลาย LOT)
                    </h2>
                    <a
                      href="https://console.apify.com/settings/integrations"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-full border border-[#DFD8CC] px-2.5 py-1 text-[11px] font-bold text-[#181715] dark:border-[#34312D] dark:text-stone-200"
                    >
                      Token →
                    </a>
                  </div>
                  <div className="mt-3 space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={apifyToken}
                        onChange={(e) => setApifyToken(e.target.value)}
                        placeholder="apify_api_xxxx"
                        className="min-w-0 flex-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                      />
                      <select
                        aria-label="จำนวนโพสต์"
                        value={apifyLimit}
                        onChange={(e) => setApifyLimit(Number(e.target.value))}
                        className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2 py-2 text-xs font-bold text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                      >
                        <option value={30}>30 โพสต์</option>
                        <option value={60}>60 โพสต์</option>
                        <option value={100}>100 โพสต์</option>
                      </select>
                    </div>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-stone-600 dark:text-stone-400">
                      <input
                        type="checkbox"
                        checked={replaceOnImport}
                        onChange={(e) => setReplaceOnImport(e.target.checked)}
                        className="accent-[#181715]"
                      />
                      <span>ล้างรายการเก่าแล้วแทนที่ทั้งหมด</span>
                    </label>
                    <button
                      type="button"
                      disabled={isSyncing || !apifyToken.trim()}
                      onClick={() =>
                        handleSync(false, {
                          apifyToken: apifyToken.trim(),
                          apifyResultsLimit: apifyLimit,
                          replaceCatalog: replaceOnImport,
                        })
                      }
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
                      <span>ดึง {apifyLimit} โพสต์จาก Apify</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* ==================== TAB: SECURITY & IG WEBHOOK ==================== */}
          {activeTab === "security" && (
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-7 dark:border-[#2C2A26] dark:bg-[#191816]">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[#233754] dark:text-[#D5C5B2]" />
                  <h2 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                    เปลี่ยนรหัสผ่านแอดมิน
                  </h2>
                </div>

                <form onSubmit={handleChangePassword} className="mt-3.5 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-stone-700 dark:text-stone-300">
                      รหัสผ่านปัจจุบัน
                    </label>
                    <input
                      type={showPasswords ? "text" : "password"}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder="กรอกรหัสผ่านปัจจุบัน..."
                      className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#181715] sm:text-sm dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-stone-700 dark:text-stone-300">
                        รหัสผ่านใหม่ (6+ ตัว)
                      </label>
                      <input
                        type={showPasswords ? "text" : "password"}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        placeholder="ตั้งรหัสผ่านใหม่..."
                        className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#181715] sm:text-sm dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-stone-700 dark:text-stone-300">
                        ยืนยันรหัสใหม่
                      </label>
                      <input
                        type={showPasswords ? "text" : "password"}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                        placeholder="กรอกอีกครั้ง..."
                        className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#181715] sm:text-sm dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                      />
                    </div>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-stone-600 dark:text-stone-400">
                    <input
                      type="checkbox"
                      checked={showPasswords}
                      onChange={(e) => setShowPasswords(e.target.checked)}
                      className="accent-[#181715]"
                    />
                    <span>แสดงรหัสผ่าน</span>
                  </label>

                  {passwordFeedback && (
                    <div
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                        passwordFeedback.type === "success"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                          : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300"
                      }`}
                    >
                      {passwordFeedback.text}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={savingPassword}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-4 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{savingPassword ? "กำลังบันทึก..." : "บันทึกรหัสผ่านใหม่"}</span>
                    </button>
                  </div>
                </form>
              </div>

              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-5 dark:border-[#2C2A26] dark:bg-[#191816]">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                    สถานะความปลอดภัย
                  </h3>
                </div>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between rounded-xl bg-[#FAF8F4] px-3 py-2 dark:bg-[#22201D]">
                    <span className="text-stone-500 dark:text-stone-400">รหัสผ่าน</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        authMeta.isDefault
                          ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                          : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                      }`}
                    >
                      {authMeta.isDefault ? "รหัสเริ่มต้น" : "เปลี่ยนรหัสแล้ว"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-[#FAF8F4] px-3 py-2 dark:bg-[#22201D]">
                    <span className="text-stone-500 dark:text-stone-400">ที่เก็บ</span>
                    <span className="font-bold text-[#181715] dark:text-stone-100">
                      {authMeta.storage === "vercel-blob" ? "Private Blob" : "Local"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-[#FAF8F4] px-3 py-2 dark:bg-[#22201D]">
                    <span className="text-stone-500 dark:text-stone-400">อัปเดตล่าสุด</span>
                    <span className="font-bold text-[#181715] dark:text-stone-100">
                      {authMeta.updatedAt
                        ? new Date(authMeta.updatedAt).toLocaleDateString("th-TH")
                        : "ยังไม่เคยเปลี่ยน"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Meta IG Webhook Card */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-12 dark:border-[#2C2A26] dark:bg-[#191816]">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <Instagram className="h-4 w-4 text-pink-600 dark:text-pink-400" />
                      <h3 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                        IG Webhook & ปุ่มแชทอัตโนมัติ
                      </h3>
                    </div>
                    <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                      ส่งรายการตะกร้าเข้าแชท IG อัตโนมัติเมื่อลูกค้ากดสั่งจากหน้าเว็บ
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleSetupIcebreaker}
                    disabled={settingIcebreaker}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>
                      {settingIcebreaker ? "กำลังตั้งค่า..." : "ตั้งค่าปุ่ม Icebreaker IG"}
                    </span>
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#E6E0D5] bg-[#FAF8F4] p-2.5 text-xs dark:border-[#2E2B27] dark:bg-[#22201D]">
                    <p className="text-[10.5px] font-bold text-stone-500 dark:text-stone-400">
                      Callback URL
                    </p>
                    <code className="mt-0.5 block break-all font-mono text-[11px] font-bold text-[#181715] dark:text-stone-100">
                      https://sapapsupap-store.vercel.app/api/ig-webhook
                    </code>
                  </div>
                  <div className="rounded-xl border border-[#E6E0D5] bg-[#FAF8F4] p-2.5 text-xs dark:border-[#2E2B27] dark:bg-[#22201D]">
                    <p className="text-[10.5px] font-bold text-stone-500 dark:text-stone-400">
                      Verify Token
                    </p>
                    <code className="mt-0.5 block break-all font-mono text-[11px] font-bold text-[#181715] dark:text-stone-100">
                      sapapsupap_ig_verify_2026
                    </code>
                  </div>
                </div>

                {icebreakerResult && (
                  <div
                    className={`mt-2.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
                      icebreakerResult.type === "success"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300"
                    }`}
                  >
                    {icebreakerResult.text}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* ==================== TAB: QR TEST LAB (Lazy-Mounted, Kept Alive!) ==================== */}
          {qrPanelMounted && (
            <div className={activeTab === "qr-test" ? "block" : "hidden"}>
              <AdminQrTestPanel />
            </div>
          )}
        </main>
      </div>

      {/* Mobile Sticky Bottom Quick Nav Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E6E0D5] bg-white/95 px-2 py-1.5 backdrop-blur-md lg:hidden dark:border-[#282623] dark:bg-[#161513]/95">
        <div className="mx-auto grid max-w-md grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => navigateTab("web-orders")}
            className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-bold transition ${
              activeTab === "web-orders"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "text-stone-600 dark:text-stone-400"
            }`}
          >
            <PackageCheck className="h-4 w-4" />
            <span>ออเดอร์</span>
            {ordersSummary.pendingOrders > 0 && (
              <span className="absolute top-1 right-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-extrabold text-white">
                {ordersSummary.pendingOrders}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateTab("analytics")}
            className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-bold transition ${
              activeTab === "analytics"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "text-stone-600 dark:text-stone-400"
            }`}
          >
            <BarChart3 className="h-4 w-4" />
            <span>สถิติเว็บ</span>
            {onlineNowCount !== null && onlineNowCount > 0 && (
              <span className="absolute top-1 right-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-extrabold text-white">
                {onlineNowCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateTab("catalog")}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-bold transition ${
              activeTab === "catalog"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "text-stone-600 dark:text-stone-400"
            }`}
          >
            <ShoppingBag className="h-4 w-4" />
            <span>สินค้า</span>
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-bold transition ${
              activeTab !== "web-orders" &&
              activeTab !== "analytics" &&
              activeTab !== "catalog"
                ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                : "text-stone-600 dark:text-stone-400"
            }`}
          >
            <Menu className="h-4 w-4" />
            <span>เมนูอื่น</span>
          </button>
        </div>
      </nav>

      {/* Status Change & IG Comment Confirmation Modal */}
      {pendingStatusAction && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => !busyId && setPendingStatusAction(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl dark:bg-[#191816]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#833AB4] via-[#E1306C] to-[#F77737] text-white">
                  <Instagram className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-extrabold text-[#181715] dark:text-[#F5F2EB]">
                    {pendingStatusAction.mode === "sync_only"
                      ? "ยืนยันเม้นต์สถานะบนโพสต์ IG"
                      : "ยืนยันเปลี่ยนสถานะสินค้า"}
                  </h3>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    [{pendingStatusAction.product.code}] {pendingStatusAction.product.title}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => setPendingStatusAction(null)}
                className="rounded-lg p-1 text-stone-400 hover:text-stone-600 dark:hover:text-stone-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3.5 rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 text-xs dark:border-[#2C2A26] dark:bg-[#22201D]">
              <div className="flex flex-wrap items-center gap-1.5 font-bold">
                <span className="text-stone-500 dark:text-stone-400">สถานะ:</span>
                {pendingStatusAction.mode === "change" && (
                  <>
                    <span className="rounded-full bg-stone-200/80 px-2 py-0.5 text-[11px] text-stone-700 dark:bg-[#2F2C28] dark:text-stone-300">
                      {STATUS_LABELS[pendingStatusAction.product.status].label}
                    </span>
                    <span className="text-stone-400">→</span>
                  </>
                )}
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                    STATUS_LABELS[pendingStatusAction.nextStatus].badgeClass
                  }`}
                >
                  {STATUS_LABELS[pendingStatusAction.nextStatus].label}
                </span>
              </div>

              <p className="mt-2 leading-relaxed text-stone-600 dark:text-stone-300">
                {pendingStatusAction.nextStatus === "sold" ? (
                  <>
                    ถ้ากด <strong className="text-[#181715] dark:text-white">เม้นต์ลง IG ด้วย</strong>{" "}
                    บอทจะลบเม้นต์ 🤖 เก่า (ถ้ามี) และเม้นต์{" "}
                    <code className="rounded bg-white px-1.5 py-0.5 font-bold text-rose-700 dark:bg-[#191816] dark:text-rose-300">
                      🤖 ❌SOLD❌
                    </code>{" "}
                    ใต้โพสต์ IG ของร้านทันที
                  </>
                ) : pendingStatusAction.nextStatus === "reserved" ? (
                  <>
                    ถ้ากด <strong className="text-[#181715] dark:text-white">เม้นต์ลง IG ด้วย</strong>{" "}
                    บอทจะเม้นต์{" "}
                    <code className="rounded bg-white px-1.5 py-0.5 font-bold text-amber-800 dark:bg-[#191816] dark:text-amber-300">
                      🤖 ติดจองแล้ว · รอแอดมินเช็กยอดครับ ⏳
                    </code>{" "}
                    ใต้โพสต์ IG ของร้านทันที
                  </>
                ) : (
                  <>
                    ถ้ากด <strong className="text-[#181715] dark:text-white">ลบเม้นต์ 🤖 บน IG ด้วย</strong>{" "}
                    บอทจะลบเฉพาะคอมเมนต์ที่ขึ้นต้นด้วย 🤖 ของร้านออกจากโพสต์ IG (ไม่แตะคอมเมนต์คนจริง)
                  </>
                )}
              </p>
            </div>

            <div className="mt-4 space-y-2">
              <button
                type="button"
                disabled={busyId === pendingStatusAction.product.id}
                onClick={() =>
                  void handlePatchProduct(pendingStatusAction.product.id, {
                    status: pendingStatusAction.nextStatus,
                    syncIgComment: true,
                  })
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:brightness-105 disabled:opacity-50"
              >
                <Instagram className="h-4 w-4" />
                <span>
                  {busyId === pendingStatusAction.product.id
                    ? "กำลังบันทึก & อัปเดตบน IG..."
                    : pendingStatusAction.nextStatus === "available"
                    ? "ยืนยัน + ลบเม้นต์ 🤖 บน IG ด้วย"
                    : "ยืนยัน + เม้นต์ลง IG ด้วย"}
                </span>
              </button>

              {pendingStatusAction.mode === "change" && (
                <button
                  type="button"
                  disabled={busyId === pendingStatusAction.product.id}
                  onClick={() =>
                    void handlePatchProduct(pendingStatusAction.product.id, {
                      status: pendingStatusAction.nextStatus,
                      syncIgComment: false,
                    })
                  }
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-4 py-2.5 text-xs font-bold text-[#181715] transition hover:border-[#181715] disabled:opacity-50 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>บันทึกถาวรเฉพาะหน้าเว็บ (ไม่เม้นต์ IG)</span>
                </button>
              )}

              <button
                type="button"
                disabled={busyId === pendingStatusAction.product.id}
                onClick={() => setPendingStatusAction(null)}
                className="w-full rounded-xl py-2 text-xs font-semibold text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-200"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Product Modal */}
      {editingProduct && (
        <EditProductModal
          product={editingProduct}
          hasLiveIg={runtime.hasLiveIg}
          onClose={() => setEditingProduct(null)}
          onSave={(patch) => handlePatchProduct(editingProduct.id, patch)}
        />
      )}
    </div>
  );
}

function EditProductModal({
  product,
  hasLiveIg,
  onClose,
  onSave,
}: {
  product: ProductRecord;
  hasLiveIg: boolean;
  onClose: () => void;
  onSave: (patch: Partial<ProductRecord> & { syncIgComment?: boolean }) => Promise<void>;
}) {
  const [title, setTitle] = useState(product.title);
  const [group, setGroup] = useState(product.group);
  const [category, setCategory] = useState(product.category);
  const [color, setColor] = useState(product.color);
  const [size, setSize] = useState(product.size);
  const [measurements, setMeasurements] = useState(product.measurements);
  const [fitOrCapacity, setFitOrCapacity] = useState(product.fitOrCapacity);
  const [price, setPrice] = useState(product.price ? String(product.price) : "");
  const [status, setStatus] = useState<StockStatus>(product.status);
  const [styles, setStyles] = useState<string[]>(product.styles);
  const [syncIgComment, setSyncIgComment] = useState(false);
  const [saving, setSaving] = useState(false);

  const toggleStyle = (st: string) => {
    setStyles((prev) =>
      prev.includes(st) ? prev.filter((x) => x !== st) : [...prev, st]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        title,
        group,
        category,
        color,
        size,
        measurements,
        fitOrCapacity,
        price: price.trim() ? Number(price) : null,
        status,
        styles,
        syncIgComment: hasLiveIg && syncIgComment,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl dark:bg-[#191816]"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-extrabold text-[#181715] dark:text-[#F5F2EB]">
            แก้ไขสินค้า [{product.code}]
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-400 hover:text-stone-600 dark:hover:text-stone-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2.5 text-xs">
          <div className="col-span-2">
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">
              ชื่อสินค้า
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">
              หมวดหลัก
            </label>
            <select
              value={group}
              onChange={(e) => setGroup(e.target.value as ProductRecord["group"])}
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            >
              <option value="shirt">เสื้อ</option>
              <option value="pants">กางเกง</option>
              <option value="bag">กระเป๋า</option>
              <option value="hat">หมวก</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">
              ประเภท
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            >
              {ALL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">สี</label>
            <select
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            >
              {COLOR_PALETTE.map((c) => (
                <option key={c.name} value={c.name}>
                  สี{c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">
              ขนาด
            </label>
            <input
              type="text"
              value={size}
              onChange={(e) => setSize(e.target.value)}
              placeholder="อก 44 ยาว 28"
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">
              ราคา (บาท)
            </label>
            <input
              type="number"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">
              สถานะ
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as StockStatus)}
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            >
              <option value="available">ตัวว่าง</option>
              <option value="reserved">ติดจอง</option>
              <option value="sold">ขายแล้ว</option>
            </select>
          </div>

          <div className="col-span-2">
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">
              สัดส่วน
            </label>
            <input
              type="text"
              value={measurements}
              onChange={(e) => setMeasurements(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            />
          </div>

          <div className="col-span-2">
            <label className="mb-1 block font-semibold text-stone-600 dark:text-stone-400">
              รายละเอียดทรง / ความจุ
            </label>
            <input
              type="text"
              value={fitOrCapacity}
              onChange={(e) => setFitOrCapacity(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
            />
          </div>

          <div className="col-span-2">
            <label className="mb-1.5 block font-semibold text-stone-600 dark:text-stone-400">
              สไตล์
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_STYLES.map((st) => {
                const selected = styles.includes(st);
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => toggleStyle(st)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      selected
                        ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                        : "bg-[#F4F1EB] text-stone-700 dark:bg-[#262421] dark:text-stone-300"
                    }`}
                  >
                    #{st}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {hasLiveIg && (
          <label className="mt-4 flex cursor-pointer items-start gap-2 rounded-2xl border border-pink-200 bg-pink-50/70 p-3 text-xs dark:border-pink-900/60 dark:bg-pink-950/30">
            <input
              type="checkbox"
              checked={syncIgComment}
              onChange={(e) => setSyncIgComment(e.target.checked)}
              className="mt-0.5 accent-pink-600"
            />
            <span className="leading-snug text-pink-950 dark:text-pink-200">
              <strong>ยืนยันเม้นต์สถานะลงโพสต์ IG ด้วย</strong>{" "}
              <span className="text-[11px] opacity-85">
                ({status === "sold"
                  ? "เม้นต์ 🤖 ❌SOLD❌"
                  : status === "reserved"
                  ? "เม้นต์ 🤖 ติดจองแล้ว"
                  : "ลบเม้นต์ 🤖 ค้างบน IG"})
              </span>
            </span>
          </label>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#DFD8CC] px-4 py-2 text-xs font-semibold text-stone-700 dark:border-[#34312D] dark:text-stone-300"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-4 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110]"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "กำลังบันทึก..." : "บันทึก"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
