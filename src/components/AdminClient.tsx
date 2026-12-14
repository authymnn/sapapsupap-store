"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Filter,
  Instagram,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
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
  Sparkles,
  Trash2,
  Unlock,
  Wand2,
  X,
} from "lucide-react";
import type { AdminAuthMeta } from "@/lib/admin-auth";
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
import { AdminOrdersPanel } from "./AdminOrdersPanel";
import { AdminQrTestPanel } from "./AdminQrTestPanel";
import { Navbar } from "./Navbar";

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
  { label: "L238.46 กระเป๋าหูรูดลายทาง (รูปจริง)", url: "/products/real/L238-46.jpg" },
  { label: "L238.45 กระเป๋าย่ามชมพู-แดง (รูปจริง)", url: "/products/real/L238-45.jpg" },
  { label: "L238.44 กระเป๋าโท้ทหนังดำ (รูปจริง)", url: "/products/real/L238-44.jpg" },
  { label: "L238.43 กระเป๋าสะพายดำ (รูปจริง)", url: "/products/real/L238-43.jpg" },
  { label: "L238.39 กางเกงทรงกระบอกเบจ (รูปจริง)", url: "/products/real/L238-39.jpg" },
  { label: "L238.36 กางเกงขาบานพลีทน้ำตาล (รูปจริง)", url: "/products/real/L238-36.jpg" },
  { label: "L238.35 กางเกงลายสก๊อต (รูปจริง)", url: "/products/real/L238-35.jpg" },
  { label: "ตัวอย่างเสื้อเชิ้ตฟ้า", url: "/products/oxford-blue-shirt.jpg" },
  { label: "ตัวอย่างแจ็คเก็ตน้ำตาล", url: "/products/brown-work-jacket.jpg" },
];

const CAPTION_PRESETS = [
  {
    label: "ตัวอย่างเสื้อ (ฟอร์แมตร้านจริง)",
    imageUrl: "/products/oxford-blue-shirt.jpg",
    ownerComment: "",
    caption: `L239.01 Oxford เสื้อเชิ้ตแขนยาวสีฟ้าอ่อน ผ้านุ่มทรงสวย
▪️Size: 46/29 ( รอบอก / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 280฿
🌐 ค่าส่งเหมา 40฿`,
  },
  {
    label: "ตัวอย่างกระเป๋า (ฟอร์แมตร้านจริง)",
    imageUrl: "/products/real/L238-44.jpg",
    ownerComment: "",
    caption: `L238.44 DEODORANT NAME กระเป๋าทรงโท้ทสะพายไหล่ สีดำ
▪️Size:  16*11/21
( กระเป๋า / สายพร้อมกระเป๋า ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 250฿`,
  },
  {
    label: "ตัวอย่างขายแล้ว (▪️ราคา❌SOLD❌)",
    imageUrl: "/products/real/L238-40.jpg",
    ownerComment: "",
    caption: `L238.40 hama กระเป๋าสะพานทรงสวย สายปรับได้ สีเขียว
▪️Size:  14*10 / 30
▪️ตำหนิ: ขาดด้านใน
▪️ราคา❌SOLD❌`,
  },
  {
    label: "โพสต์แจ้งจัดส่งจริง (AI คัดออก)",
    imageUrl: "/logo.jpg",
    ownerComment: "",
    caption: `จัดส่งให้แล้วครับ📮
เช็คเลขแทรคได้ที่ LINE OPENCHAT ส่งไปในทางแชทเรียบร้อยครับ
🤎ขอบคุณที่อุดหนุนกันนะครับ SAPAPSUPAP.STORE`,
  },
];

type AdminTab =
  | "catalog"
  | "web-orders"
  | "ai-tester"
  | "filtered-logs"
  | "ig-api-guide"
  | "security"
  | "qr-test";

const ADMIN_PAGE_STEP = 24;

export function AdminClient({
  initialProducts,
  initialConfig,
  initialSyncLogs,
  initialPendingDrops,
  initialRuntime,
  initialAuthMeta,
}: AdminClientProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<AdminTab>("catalog");
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts);
  const [config, setConfig] = useState<StoreConfig>(initialConfig);
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>(initialSyncLogs);
  const [pendingDrops, setPendingDrops] = useState<RawIgPost[]>(initialPendingDrops);
  const [runtime, setRuntime] = useState<RuntimeStatus>(initialRuntime);
  const [authMeta, setAuthMeta] = useState<AdminAuthMeta>(initialAuthMeta);

  const [isSyncing, setIsSyncing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null);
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

  // AI Tester state
  const [testCaption, setTestCaption] = useState(CAPTION_PRESETS[0].caption);
  const [testOwnerComment, setTestOwnerComment] = useState("");
  const [testImageUrl, setTestImageUrl] = useState(CAPTION_PRESETS[0].imageUrl);
  const [aiPreview, setAiPreview] = useState<AiClassificationResult | null>(null);
  const [isTestingAi, setIsTestingAi] = useState(false);

  // Free Third-Party Feed Connector state (Behold.so & Apify)
  const [beholdUrl, setBeholdUrl] = useState(initialConfig.beholdFeedUrl || "");
  const [apifyToken, setApifyToken] = useState("");
  const [apifyLimit, setApifyLimit] = useState<number>(60);
  const [replaceOnImport, setReplaceOnImport] = useState<boolean>(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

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
        text: data.message || "ตั้งค่าปุ่ม Icebreaker บนแชท IG เรียบร้อยแล้ว!",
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
        text: "เปลี่ยนรหัสผ่านแอดมินเรียบร้อยแล้ว! (อุปกรณ์อื่นจะต้องล็อกอินใหม่ด้วยรหัสนี้)",
      });
      showToast("บันทึกรหัสผ่านแอดมินใหม่สำเร็จ");
    } catch {
      setPasswordFeedback({ type: "error", text: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" });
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
        showToast(`เกิดข้อผิดพลาด: ${data.error || "ซิงก์ไม่สำเร็จ"}`);
        return;
      }
      setProducts(data.products);
      setConfig(data.config);
      setSyncLogs(data.syncLogs);
      setPendingDrops(data.pendingIgDrops);
      setRuntime(data.runtime);
      showToast(data.log?.summary || "ซิงก์ข้อมูลสำเร็จ");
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
      setPendingDrops(data.pendingIgDrops);
      showToast(data.log?.summary || "จำลองอัปเดต IG และซิงก์สำเร็จ");
    } finally {
      setBusyId(null);
    }
  };

  const handlePatchProduct = async (id: string, patch: Partial<ProductRecord>) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data.product) {
        setProducts((prev) => prev.map((p) => (p.id === id ? data.product : p)));
        if (editingProduct?.id === id) setEditingProduct(null);
        showToast(`บันทึกการแก้ไข [${data.product.code}] เรียบร้อย`);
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
      showToast("บันทึกการตั้งค่าการซิงก์แล้ว");
    }
  };

  const handleResetDemo = async () => {
    setIsSyncing(true);
    try {
      const res = await fetch("/api/store", { method: "DELETE" });
      const data = await res.json();
      if (res.ok) {
        setProducts(data.products);
        setConfig(data.config);
        setSyncLogs(data.syncLogs);
        setPendingDrops(data.pendingIgDrops);
        showToast("รีเซ็ตข้อมูลเดโมกลับเป็นค่าเริ่มต้นแล้ว");
      }
    } finally {
      setIsSyncing(false);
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
            ? `เพิ่ม [${data.product.code}] ${data.product.title} ขึ้นหน้าร้านแล้ว!`
            : `AI คัดกรองโพสต์นี้ออก (ไม่ใช่สินค้า) และเก็บไว้ในแท็บโพสต์ที่คัดออก`
        );
      }
    } finally {
      setIsTestingAi(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#181715] dark:bg-[#111110] dark:text-[#F3EFE8]">
      <Navbar
        igUsername={config.igUsername}
        lastSyncAt={config.lastSyncAt}
        pendingDropsCount={pendingDrops.length}
        isSyncing={isSyncing}
        onQuickSync={() => handleSync(false)}
      />

      {toast && (
        <div className="fixed right-4 bottom-5 z-50 flex max-w-md items-center gap-2.5 rounded-2xl bg-[#181715] px-4 py-3 text-xs font-medium text-white shadow-xl sm:text-sm">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 pt-6 pb-20 sm:px-6 lg:px-8">
        {/* Header Bar */}
        <div className="flex flex-col justify-between gap-4 rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs lg:flex-row lg:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-extrabold text-[#181715] sm:text-2xl">
                หลังบ้านแอดมิน & ระบบซิงก์ IG อัตโนมัติ
              </h1>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  runtime.hasLiveIg
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-amber-100 text-amber-900"
                }`}
              >
                {runtime.igMode}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  runtime.hasGemini
                    ? "bg-indigo-100 text-indigo-800"
                    : "bg-stone-100 text-stone-700"
                }`}
              >
                AI: {runtime.aiModel}
              </span>
            </div>
            <p className="mt-1 text-xs text-stone-500 sm:text-sm">
              จัดการข้อมูลเสื้อและกระเป๋าที่ AI คัดกรอง · จำลองการแก้สถานะ SOLD บน IG · ทดสอบวางแคปชันจริง
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pendingDrops.length > 0 && (
              <button
                type="button"
                onClick={() => handleSync(true)}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:brightness-105 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                <span>
                  จำลองโพสต์ใหม่ลง IG แล้วซิงก์ ({pendingDrops.length} คิว)
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleSync(false)}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-[#181715] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-stone-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
              <span>{isSyncing ? "กำลังซิงก์..." : "ซิงก์ IG ตอนนี้"}</span>
            </button>

            <button
              type="button"
              onClick={handleResetDemo}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-[#DFD8CC] bg-white px-3.5 py-2.5 text-xs font-semibold text-stone-700 transition hover:border-[#181715]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>รีเซ็ตเดโม</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700 transition hover:bg-rose-600 hover:text-white disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{loggingOut ? "กำลังออก..." : "ออกจากระบบ"}</span>
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4">
            <p className="text-xs font-medium text-stone-500">สินค้าทั้งหมด</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-[#181715]">
              {productItems.length}
            </p>
            <p className="text-[11px] text-stone-500">
              เสื้อ {productItems.filter((p) => p.group === "shirt").length} · กางเกง{" "}
              {productItems.filter((p) => p.group === "pants").length} · กระเป๋า{" "}
              {productItems.filter((p) => p.group === "bag").length} · หมวก{" "}
              {productItems.filter((p) => p.group === "hat").length}
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
            <p className="text-xs font-medium text-emerald-800">พร้อมส่ง</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-emerald-900">
              {productItems.filter((p) => p.status === "available").length}
            </p>
            <p className="text-[11px] text-emerald-700">แสดงพร้อมสั่งซื้อ</p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
            <p className="text-xs font-medium text-amber-800">ติดจอง</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-amber-900">
              {productItems.filter((p) => p.status === "reserved").length}
            </p>
            <p className="text-[11px] text-amber-700">รอโอน / ติด CF</p>
          </div>
          <div className="rounded-2xl border border-stone-300 bg-stone-100/70 p-4">
            <p className="text-xs font-medium text-stone-600">ขายแล้ว (SOLD)</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-[#181715]">
              {productItems.filter((p) => p.status === "sold").length}
            </p>
            <p className="text-[11px] text-stone-500">ซิงก์จาก IG / แอดมิน</p>
          </div>
          <div className="col-span-2 rounded-2xl border border-[#E6E0D5] bg-white p-4 sm:col-span-1">
            <p className="text-xs font-medium text-stone-500">AI คัดกรองออก</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-rose-700">
              {filteredOutItems.length}
            </p>
            <p className="text-[11px] text-stone-500">ประกาศ / รีวิว</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="mt-6 flex flex-wrap gap-2 border-b border-[#E6E0D5] pb-3">
          <button
            type="button"
            onClick={() => setActiveTab("catalog")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition sm:text-sm ${
              activeTab === "catalog"
                ? "bg-[#181715] text-white shadow-xs"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50"
            }`}
          >
            <ShoppingBag className="h-4 w-4" />
            <span>จัดการสินค้า & ซิงก์ SOLD จาก IG ({productItems.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("web-orders")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition sm:text-sm ${
              activeTab === "web-orders"
                ? "bg-emerald-700 text-white shadow-xs"
                : "bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200 hover:bg-emerald-100"
            }`}
          >
            <PackageCheck className="h-4 w-4" />
            <span>ออเดอร์เว็บ & ลูกค้า</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("ai-tester")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition sm:text-sm ${
              activeTab === "ai-tester"
                ? "bg-[#181715] text-white shadow-xs"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50"
            }`}
          >
            <Wand2 className="h-4 w-4" />
            <span>ทดสอบวางแคปชัน IG ให้ AI คัดกรอง</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("filtered-logs")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition sm:text-sm ${
              activeTab === "filtered-logs"
                ? "bg-[#181715] text-white shadow-xs"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50"
            }`}
          >
            <Filter className="h-4 w-4" />
            <span>โพสต์ที่ AI คัดออก ({filteredOutItems.length}) & ประวัติซิงก์</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("ig-api-guide")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition sm:text-sm ${
              activeTab === "ig-api-guide"
                ? "bg-[#181715] text-white shadow-xs"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50"
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>ดึง IG ฟรี (Behold.so / Apify / Meta API)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("security")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition sm:text-sm ${
              activeTab === "security"
                ? "bg-[#181715] text-white shadow-xs"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50"
            }`}
          >
            <KeyRound className="h-4 w-4" />
            <span>ตั้งค่ารหัสผ่าน</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("qr-test")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition sm:text-sm ${
              activeTab === "qr-test"
                ? "bg-[#0082B8] text-white shadow-xs"
                : "bg-sky-50 text-sky-900 ring-1 ring-sky-200 hover:bg-sky-100"
            }`}
          >
            <QrCode className="h-4 w-4" />
            <span>เทสโอน QR ถุงเงิน</span>
          </button>
        </div>

        {/* ==================== TAB 1: CATALOG & IG SOLD SIMULATOR ==================== */}
        {activeTab === "catalog" && (
          <section className="mt-5 space-y-4">
            {/* Explanation Callout */}
            <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <Instagram className="mt-0.5 h-5 w-5 shrink-0 text-pink-600" />
                <div className="text-xs leading-relaxed text-amber-950 sm:text-sm">
                  <p className="font-bold">
                    ดึงสถานะ &ldquo;ขายแล้ว (SOLD)&rdquo; จากไอจีอัตโนมัติได้ 2 วิธี:
                  </p>
                  <p className="mt-0.5 text-amber-900">
                    1) ร้านแก้แคปชันเพิ่ม <code>❌ SOLD</code> / <code>ขายแล้ว</code> หรือ 2)
                    ร้านคอมเมนต์ใต้โพสต์ตัวเองว่า <code>ปิดการขาย</code> — ลองกดปุ่มจำลองด้านล่างแล้วสลับไปดูหน้า{" "}
                    <Link href="/" className="font-bold underline">
                      หน้าร้าน
                    </Link>{" "}
                    ได้เลย!
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 ring-1 ring-amber-200">
                  <input
                    type="checkbox"
                    checked={config.syncSoldFromCaption}
                    onChange={(e) =>
                      handleUpdateConfig({ syncSoldFromCaption: e.target.checked })
                    }
                    className="accent-[#181715]"
                  />
                  อ่านจากแคปชัน IG
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 ring-1 ring-amber-200">
                  <input
                    type="checkbox"
                    checked={config.syncSoldFromOwnerComment}
                    onChange={(e) =>
                      handleUpdateConfig({ syncSoldFromOwnerComment: e.target.checked })
                    }
                    className="accent-[#181715]"
                  />
                  อ่านจากเม้นต์ร้านบน IG
                </label>
              </div>
            </div>

            {/* Admin Filter & Search Toolbar */}
            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-4 shadow-2xs">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-7">
                <div className="relative sm:col-span-2">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-400" />
                  <input
                    type="text"
                    value={adminSearch}
                    onChange={(e) => {
                      setAdminSearch(e.target.value);
                      setAdminVisibleCount(ADMIN_PAGE_STEP);
                    }}
                    placeholder="ค้นหารหัส L239, HAT #18, ชื่อ, ขนาด..."
                    className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] py-2 pr-3 pl-9 text-xs font-medium text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
                  />
                </div>

                <select
                  aria-label="กรองหมวดสินค้า"
                  value={adminGroup}
                  onChange={(e) => {
                    setAdminGroup(e.target.value as "all" | ProductGroup);
                    setAdminVisibleCount(ADMIN_PAGE_STEP);
                  }}
                  className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs font-semibold text-[#181715]"
                >
                  <option value="all">ทุกหมวด ({productItems.length})</option>
                  <option value="shirt">
                    เสื้อ ({productItems.filter((p) => p.group === "shirt").length})
                  </option>
                  <option value="pants">
                    กางเกง ({productItems.filter((p) => p.group === "pants").length})
                  </option>
                  <option value="bag">
                    กระเป๋า ({productItems.filter((p) => p.group === "bag").length})
                  </option>
                  <option value="hat">
                    หมวก ({productItems.filter((p) => p.group === "hat").length})
                  </option>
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
                  className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs font-semibold text-[#181715]"
                >
                  <option value="all">ทุกสถานะ</option>
                  <option value="available">พร้อมส่ง</option>
                  <option value="reserved">ติดจอง</option>
                  <option value="sold">ขายแล้ว (SOLD)</option>
                  <option value="hidden">ซ่อนจากหน้าร้าน</option>
                  <option value="locked">ล็อกสถานะไว้</option>
                </select>

                <select
                  aria-label="กรองสี"
                  value={adminColor}
                  onChange={(e) => {
                    setAdminColor(e.target.value);
                    setAdminVisibleCount(ADMIN_PAGE_STEP);
                  }}
                  className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs font-semibold text-[#181715]"
                >
                  <option value="all">ทุกสี</option>
                  {MAIN_COLOR_FILTER_OPTIONS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="กรองไซส์"
                  value={adminSize}
                  onChange={(e) => {
                    setAdminSize(e.target.value);
                    setAdminVisibleCount(ADMIN_PAGE_STEP);
                  }}
                  className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs font-semibold text-[#181715]"
                >
                  <option value="all">ทุกไซส์</option>
                  {ALL_SIZE_FILTER_OPTIONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      ไซส์ {s.label}
                    </option>
                  ))}
                </select>

                <div className="flex gap-1.5">
                  <select
                    aria-label="กรอง LOT"
                    value={adminLot}
                    onChange={(e) => {
                      setAdminLot(e.target.value);
                      setAdminVisibleCount(ADMIN_PAGE_STEP);
                    }}
                    className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs font-semibold text-[#181715]"
                  >
                    <option value="all">ทุก LOT</option>
                    {adminLots.map((lot) => (
                      <option key={lot} value={lot}>
                        {lot}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1EDE5] pt-2.5 text-xs">
                <span className="font-semibold text-stone-600">
                  พบ{" "}
                  <strong className="text-[#181715]">{filteredAdminProducts.length}</strong> จาก{" "}
                  {productItems.length} รายการ (แสดง {displayedAdminProducts.length} ชิ้น)
                </span>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="เรียงลำดับ"
                    value={adminSort}
                    onChange={(e) => setAdminSort(e.target.value as typeof adminSort)}
                    className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1 text-xs font-semibold text-stone-700"
                  >
                    <option value="newest">เรียง: ล่าสุด</option>
                    <option value="price_asc">ราคา: น้อย → มาก</option>
                    <option value="price_desc">ราคา: มาก → น้อย</option>
                  </select>
                  {hasAdminFilters && (
                    <button
                      type="button"
                      onClick={resetAdminFilters}
                      className="inline-flex items-center gap-1 rounded-xl bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-600 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                      ล้างตัวกรอง
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Product List */}
            {filteredAdminProducts.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-[#D6CEC0] bg-white px-6 py-14 text-center">
                <p className="text-sm font-bold text-[#181715]">ไม่พบสินค้าที่ตรงกับตัวกรอง</p>
                <button
                  type="button"
                  onClick={resetAdminFilters}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#181715] px-4 py-2 text-xs font-bold text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  ล้างตัวกรองทั้งหมด
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {displayedAdminProducts.map((item) => {
                  const st = STATUS_LABELS[item.status];
                  const isBusy = busyId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-3xl border bg-white p-4 shadow-2xs transition ${
                        item.hiddenByAdmin
                          ? "border-dashed border-stone-300 opacity-65"
                          : "border-[#E6E0D5]"
                      }`}
                    >
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                        {/* Left: Image & Info */}
                        <div className="flex items-start gap-3.5">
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
                            className="h-20 w-20 shrink-0 rounded-2xl border border-[#EAE4D9] bg-[#F4F1EB] object-cover sm:h-24 sm:w-24"
                          />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700">
                              {item.code}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${st.badgeClass}`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`} />
                              {st.label}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F1EB] px-2.5 py-0.5 text-[11px] font-semibold text-stone-700">
                              {item.group === "bag" ? (
                                <ShoppingBag className="h-3 w-3" />
                              ) : (
                                <Shirt className="h-3 w-3" />
                              )}
                              {item.category}
                            </span>
                            {item.lockStatusFromIgSync && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                <Lock className="h-2.5 w-2.5" />
                                ล็อกสถานะ (IG ไม่เขียนทับ)
                              </span>
                            )}
                            {item.hiddenByAdmin && (
                              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                                ซ่อนจากหน้าร้าน
                              </span>
                            )}
                          </div>

                          <h3 className="mt-1.5 text-sm font-bold text-[#181715] sm:text-base">
                            {item.title}
                          </h3>

                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-600">
                            <span className="inline-flex items-center gap-1">
                              <span
                                className="h-2.5 w-2.5 rounded-full border border-stone-300"
                                style={{ backgroundColor: item.colorHex }}
                              />
                              สี{item.color}
                            </span>
                            <span>ไซส์: {item.size}</span>
                            <span>{item.measurements}</span>
                            <span className="font-bold text-[#181715]">
                              {item.price ? `฿${item.price.toLocaleString()}` : "ไม่ระบุราคา"}
                            </span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                            <span className="rounded-md bg-stone-50 px-2 py-0.5 ring-1 ring-stone-200/70">
                              ที่มาสถานะ: <strong>{STATUS_SOURCE_LABELS[item.statusSource]}</strong>
                              {item.statusEvidence ? ` — ${item.statusEvidence}` : ""}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Right: Controls */}
                      <div className="flex flex-col gap-2 lg:items-end">
                        {/* Quick Admin Status & Edit Row */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            aria-label="เปลี่ยนสถานะสินค้า"
                            value={item.status}
                            disabled={isBusy}
                            onChange={(e) =>
                              handlePatchProduct(item.id, {
                                status: e.target.value as StockStatus,
                              })
                            }
                            className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#181715]"
                          >
                            <option value="available">พร้อมส่ง</option>
                            <option value="reserved">ติดจอง</option>
                            <option value="sold">ขายแล้ว (SOLD)</option>
                          </select>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handlePatchProduct(item.id, {
                                lockStatusFromIgSync: !item.lockStatusFromIgSync,
                              })
                            }
                            title="ล็อกสถานะไม่ให้การซิงก์ IG เขียนทับ"
                            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                              item.lockStatusFromIgSync
                                ? "border-amber-300 bg-amber-50 text-amber-900"
                                : "border-[#DFD8CC] bg-white text-stone-600 hover:border-[#181715]"
                            }`}
                          >
                            {item.lockStatusFromIgSync ? (
                              <Lock className="h-3.5 w-3.5" />
                            ) : (
                              <Unlock className="h-3.5 w-3.5" />
                            )}
                            <span>{item.lockStatusFromIgSync ? "ล็อกอยู่" : "ล็อกสถานะ"}</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handlePatchProduct(item.id, {
                                hiddenByAdmin: !item.hiddenByAdmin,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:border-[#181715]"
                          >
                            {item.hiddenByAdmin ? (
                              <Eye className="h-3.5 w-3.5" />
                            ) : (
                              <EyeOff className="h-3.5 w-3.5" />
                            )}
                            <span>{item.hiddenByAdmin ? "แสดง" : "ซ่อน"}</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setEditingProduct(item)}
                            className="inline-flex items-center gap-1 rounded-xl bg-[#181715] px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>แก้ไข</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteProduct(item)}
                            title="ลบรายการนี้"
                            className="rounded-xl border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-600 hover:text-white"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {/* Simulated IG Actions Row */}
                        <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-[#FAF8F4] px-2.5 py-1.5 ring-1 ring-[#EAE4D9]">
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-pink-700">
                            <Instagram className="h-3 w-3" />
                            จำลองทำบน IG:
                          </span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSimulateIgAction(item, "mark_sold_caption")}
                            className="rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 ring-1 ring-stone-200 hover:bg-[#181715] hover:text-white disabled:opacity-40"
                          >
                            แก้แคปชัน ❌ SOLD
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSimulateIgAction(item, "mark_sold_comment")}
                            className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 ring-1 ring-stone-200 hover:bg-[#181715] hover:text-white disabled:opacity-40"
                          >
                            <MessageSquare className="h-3 w-3" />
                            เม้นต์ร้าน &ldquo;ปิดการขาย&rdquo;
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSimulateIgAction(item, "mark_reserved_comment")}
                            className="rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200 hover:bg-amber-500 hover:text-white disabled:opacity-40"
                          >
                            เม้นต์ ⏳ ติดจอง
                          </button>
                          {item.status !== "available" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSimulateIgAction(item, "restore_available")}
                              className="rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-600 hover:text-white disabled:opacity-40"
                            >
                              ลบป้ายขายแล้ว → ว่าง
                            </button>
                          )}
                        </div>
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
                  className="rounded-full bg-[#181715] px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-stone-800"
                >
                  โหลดเพิ่มอีก {Math.min(ADMIN_PAGE_STEP, filteredAdminProducts.length - adminVisibleCount)} รายการ (เหลือ {filteredAdminProducts.length - adminVisibleCount})
                </button>
                <button
                  type="button"
                  onClick={() => setAdminVisibleCount(filteredAdminProducts.length)}
                  className="rounded-full border border-[#D8D0C3] bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 hover:border-[#181715]"
                >
                  แสดงทั้งหมด ({filteredAdminProducts.length})
                </button>
              </div>
            )}
          </section>
        )}

        {/* ==================== TAB 2: AI CAPTION TESTER ==================== */}
        {activeTab === "ai-tester" && (
          <section className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs lg:col-span-7">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-amber-600" />
                <h2 className="text-base font-extrabold text-[#181715] sm:text-lg">
                  วางแคปชันจริงจาก @sapapsupap.store เพื่อทดสอบ AI คัดกรอง
                </h2>
              </div>
              <p className="mt-1 text-xs text-stone-500">
                ลองก๊อปแคปชันเสื้อหรือกระเป๋าจริงจากไอจีร้านมาวางได้เลย ระบบจะแยกประเภท สี ไซส์ สัดส่วน สไตล์ ราคา และสถานะ SOLD อัตโนมัติ
              </p>

              {/* Presets */}
              <div className="mt-4 flex flex-wrap gap-1.5">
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
                    className="rounded-full border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-1 text-xs font-semibold text-stone-700 transition hover:border-[#181715] hover:bg-white"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-700">
                    แคปชันโพสต์ Instagram
                  </label>
                  <textarea
                    rows={6}
                    value={testCaption}
                    onChange={(e) => setTestCaption(e.target.value)}
                    placeholder="วางแคปชันโพสต์ IG ที่นี่..."
                    className="w-full rounded-2xl border border-[#E2DCD1] bg-[#FAF8F4] p-3 text-sm text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-stone-700">
                      คอมเมนต์ของเจ้าของร้านใต้โพสต์ (ถ้ามี)
                    </label>
                    <input
                      type="text"
                      value={testOwnerComment}
                      onChange={(e) => setTestOwnerComment(e.target.value)}
                      placeholder="เช่น ❌ ปิดการขายครับ หรือ ⏳ ติดจอง"
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-sm text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-stone-700">
                      เลือกรูปสินค้าจำลอง
                    </label>
                    <select
                      value={testImageUrl}
                      onChange={(e) => setTestImageUrl(e.target.value)}
                      className="w-full rounded-xl border border-[#E2DCD1] bg-[#FAF8F4] px-3 py-2 text-sm text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
                    >
                      {SAMPLE_IMAGES.map((img) => (
                        <option key={img.url} value={img.url}>
                          {img.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    disabled={isTestingAi}
                    onClick={() => handleRunAiTest(false)}
                    className="inline-flex items-center gap-2 rounded-2xl border border-[#181715] bg-white px-4 py-2.5 text-xs font-bold text-[#181715] transition hover:bg-stone-100 disabled:opacity-50 sm:text-sm"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>{isTestingAi ? "AI กำลังวิเคราะห์..." : "ทดสอบวิเคราะห์ (Preview)"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isTestingAi}
                    onClick={() => handleRunAiTest(true)}
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#181715] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-stone-800 disabled:opacity-50 sm:text-sm"
                  >
                    <Plus className="h-4 w-4" />
                    <span>วิเคราะห์ด้วย AI + เพิ่มขึ้นหน้าร้านเลย</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right: AI Result Preview */}
            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs lg:col-span-5">
              <h3 className="text-base font-extrabold text-[#181715]">ผลการคัดกรองจาก AI</h3>
              {!aiPreview ? (
                <div className="mt-6 rounded-2xl border border-dashed border-[#DFD8CC] bg-[#FAF8F4] px-5 py-12 text-center">
                  <Wand2 className="mx-auto h-8 w-8 text-stone-400" />
                  <p className="mt-2 text-sm font-semibold text-stone-600">
                    กดปุ่ม &ldquo;ทดสอบวิเคราะห์&rdquo; เพื่อดูผลลัพธ์ JSON จาก AI
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    โหมดปัจจุบัน: {runtime.aiModel}
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <div
                    className={`flex items-start gap-2.5 rounded-2xl border p-3.5 ${
                      aiPreview.isProduct
                        ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                        : "border-rose-200 bg-rose-50 text-rose-950"
                    }`}
                  >
                    {aiPreview.isProduct ? (
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                    )}
                    <div className="text-xs leading-relaxed">
                      <p className="font-bold">
                        {aiPreview.isProduct
                          ? `ผ่านการคัดกรอง: เป็นสินค้าขาย (ความมั่นใจ ${aiPreview.confidence}%)`
                          : `คัดกรองออก: ไม่ใช่โพสต์ขายสินค้า (${aiPreview.confidence}%)`}
                      </p>
                      <p className="mt-0.5 opacity-90">{aiPreview.reason}</p>
                    </div>
                  </div>

                  {aiPreview.isProduct && (
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="col-span-2 rounded-xl bg-[#FAF8F4] p-3">
                        <span className="text-stone-500">ชื่อสินค้าที่ AI ตั้งให้</span>
                        <p className="mt-0.5 text-sm font-bold text-[#181715]">{aiPreview.title}</p>
                      </div>
                      <div className="rounded-xl bg-[#FAF8F4] p-3">
                        <span className="text-stone-500">กลุ่ม / ประเภท</span>
                        <p className="mt-0.5 font-bold text-[#181715]">
                          {aiPreview.group === "hat"
                            ? "หมวก"
                            : aiPreview.group === "bag"
                            ? "กระเป๋า"
                            : aiPreview.group === "pants"
                            ? "กางเกง"
                            : "เสื้อ"}{" "}
                          · {aiPreview.category}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#FAF8F4] p-3">
                        <span className="text-stone-500">สี</span>
                        <p className="mt-0.5 flex items-center gap-1.5 font-bold text-[#181715]">
                          <span
                            className="h-3 w-3 rounded-full border border-stone-300"
                            style={{ backgroundColor: aiPreview.colorHex }}
                          />
                          สี{aiPreview.color}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#FAF8F4] p-3">
                        <span className="text-stone-500">ไซส์ / ขนาด</span>
                        <p className="mt-0.5 font-bold text-[#181715]">{aiPreview.size}</p>
                        <p className="text-[11px] text-stone-500">{aiPreview.measurements}</p>
                      </div>
                      <div className="rounded-xl bg-[#FAF8F4] p-3">
                        <span className="text-stone-500">ราคา & สถานะ</span>
                        <p className="mt-0.5 font-bold text-[#181715]">
                          {aiPreview.price ? `฿${aiPreview.price.toLocaleString()}` : "ไม่ระบุ"} ·{" "}
                          {STATUS_LABELS[aiPreview.status].label}
                        </p>
                        {aiPreview.statusEvidence && (
                          <p className="text-[10px] text-rose-700">{aiPreview.statusEvidence}</p>
                        )}
                      </div>
                      <div className="col-span-2 rounded-xl bg-[#FAF8F4] p-3">
                        <span className="text-stone-500">สไตล์ที่เหมาะ (AI Tags)</span>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {aiPreview.styles.map((s) => (
                            <span
                              key={s}
                              className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-stone-700 ring-1 ring-stone-200"
                            >
                              #{s}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ==================== TAB 3: FILTERED POSTS & SYNC LOGS ==================== */}
        {activeTab === "filtered-logs" && (
          <section className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Filtered-out Non-Product Posts */}
            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs lg:col-span-6">
              <h2 className="text-base font-extrabold text-[#181715]">
                โพสต์ที่ AI คัดกรองออก (ไม่แสดงหน้าร้าน)
              </h2>
              <p className="mt-1 text-xs text-stone-500">
                โพสต์ประกาศรอบส่ง รีวิว หรือโพสต์ไลฟ์สไตล์จะถูกซ่อนอัตโนมัติ เพื่อให้หน้าร้านมีเฉพาะเสื้อและกระเป๋าที่ขายจริง
              </p>

              <div className="mt-4 space-y-3">
                {filteredOutItems.length === 0 ? (
                  <p className="rounded-2xl bg-[#FAF8F4] p-6 text-center text-xs text-stone-500">
                    ยังไม่มีโพสต์ที่ถูกคัดกรองออก
                  </p>
                ) : (
                  filteredOutItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-[#EAE4D9] bg-[#FAF8F4] p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[10px] font-bold text-rose-800">
                          AI คัดออก ({item.aiConfidence}%)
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
                          className="text-xs font-bold text-[#181715] underline hover:text-emerald-700"
                        >
                          กู้คืนเป็นสินค้า
                        </button>
                      </div>
                      <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-stone-700">
                        {item.rawCaption}
                      </p>
                      <p className="mt-2 text-[11px] font-medium text-rose-700">
                        เหตุผล AI: {item.aiReason}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Sync History */}
            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs lg:col-span-6">
              <h2 className="text-base font-extrabold text-[#181715]">
                ประวัติการซิงก์จาก Instagram (Sync Logs)
              </h2>
              <p className="mt-1 text-xs text-stone-500">
                บันทึกทุกรอบการดึงโพสต์ใหม่และการตรวจจับสถานะ SOLD จากแคปชัน/คอมเมนต์
              </p>

              <div className="mt-4 space-y-3">
                {syncLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-2xl border border-[#EAE4D9] bg-[#FAF8F4] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#181715]">
                        {new Date(log.timestamp).toLocaleString("th-TH")}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-stone-600 ring-1 ring-stone-200">
                          {log.mode === "live-ig"
                            ? "Meta IG API"
                            : log.mode === "behold"
                            ? "Behold.so Feed"
                            : log.mode === "apify"
                            ? "Apify Multi-LOT"
                            : log.mode === "manual-test"
                            ? "ทดสอบวางแคปชัน"
                            : "IG Sync"}
                        </span>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                          {log.aiEngine === "gemini" ? "Gemini AI" : "Local AI"}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs font-semibold text-stone-800">{log.summary}</p>
                    <ul className="mt-1.5 space-y-0.5 text-[11px] text-stone-600">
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

        {/* ==================== TAB 4: FREE IG FEED CONNECTORS (Behold.so / Apify / Meta) ==================== */}
        {activeTab === "ig-api-guide" && (
          <section className="mt-5 space-y-5">
            {/* Option 1 & 2: Ready-to-Use Free Connectors */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Behold.so Connector */}
              <div className="rounded-3xl border border-emerald-200 bg-white p-5 shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                      Behold.so · ตัวฟรีได้ 6 โพสต์ / อัปเดตวันละ 1 ครั้ง
                    </span>
                    <h2 className="mt-2 text-base font-extrabold text-[#181715]">
                      เชื่อมต่อผ่าน Behold.so (JSON Feed ฟรี)
                    </h2>
                  </div>
                  <a
                    href="https://behold.so"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded-full border border-[#DFD8CC] px-3 py-1.5 text-xs font-bold text-[#181715] hover:border-[#181715]"
                  >
                    เปิด Behold.so →
                  </a>
                </div>
                <ol className="mt-3 space-y-1.5 text-xs leading-relaxed text-stone-600">
                  <li>1. สมัครฟรีที่ <strong>behold.so</strong> (ใช้มือถือทำได้เลย 1 นาที)</li>
                  <li>2. กดเชื่อมบัญชี <code>@{config.igUsername}</code> → สร้าง Feed แบบ <strong>JSON Feed</strong></li>
                  <li>3. ก๊อปลิงก์ <code>https://feeds.behold.so/...</code> มาวางด้านล่างแล้วกดดึงได้เลย (ได้รูปต้นฉบับครบทุกสไลด์ + รูปไม่หมดอายุ!)</li>
                </ol>

                <div className="mt-4 space-y-2.5">
                  <input
                    type="url"
                    value={beholdUrl}
                    onChange={(e) => setBeholdUrl(e.target.value)}
                    placeholder="https://feeds.behold.so/xxxxxxxxxxxx"
                    className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2.5 text-xs text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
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
                    className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-45"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
                    <span>ดึงโพสต์ + รูปทุกสไลด์จาก Behold.so ทันที</span>
                  </button>
                </div>
              </div>

              {/* Apify Multi-LOT Connector */}
              <div className="rounded-3xl border border-indigo-200 bg-white p-5 shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-900">
                      แนะนำ #2 · ฟรี $5/เดือน · ดึงหลาย LOT รวดเดียว
                    </span>
                    <h2 className="mt-2 text-base font-extrabold text-[#181715]">
                      ดึงหลาย LOT ย้อนหลังผ่าน Apify (ไม่ต้องเชื่อม IG ร้าน)
                    </h2>
                  </div>
                  <a
                    href="https://console.apify.com/settings/integrations"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded-full border border-[#DFD8CC] px-3 py-1.5 text-xs font-bold text-[#181715] hover:border-[#181715]"
                  >
                    ขอ Token ฟรี →
                  </a>
                </div>
                <ol className="mt-3 space-y-1.5 text-xs leading-relaxed text-stone-600">
                  <li>1. สมัครฟรีที่ <strong>apify.com</strong> (ล็อกอินด้วย Google ได้เลย ได้เครดิตฟรี $5/เดือน)</li>
                  <li>2. ไปที่ <strong>Settings → API & Integrations</strong> → กด Copy <strong>Personal API token</strong></li>
                  <li>3. วาง Token ด้านล่างแล้วเลือกจำนวนโพสต์ (เช่น <strong>100 โพสต์</strong> จะกวาดทั้ง LOT 238 + LOT 237 + เสื้อ/กางเกง/กระเป๋า ครบทุกรูปสไลด์!)</li>
                </ol>

                <div className="mt-4 space-y-2.5">
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={apifyToken}
                      onChange={(e) => setApifyToken(e.target.value)}
                      placeholder="apify_api_xxxxxxxxxxxxxxxxxxxx"
                      className="flex-1 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2.5 text-xs text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none"
                    />
                    <select
                      aria-label="จำนวนโพสต์ที่จะดึง"
                      value={apifyLimit}
                      onChange={(e) => setApifyLimit(Number(e.target.value))}
                      className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-2 text-xs font-bold text-[#181715]"
                    >
                      <option value={30}>30 โพสต์</option>
                      <option value={60}>60 โพสต์</option>
                      <option value={100}>100 โพสต์ (หลาย LOT)</option>
                      <option value={150}>150 โพสต์</option>
                    </select>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-[11px] text-stone-600">
                    <input
                      type="checkbox"
                      checked={replaceOnImport}
                      onChange={(e) => setReplaceOnImport(e.target.checked)}
                      className="accent-[#181715]"
                    />
                    <span>ล้างรายการเก่าแล้วแทนที่ด้วยข้อมูลสดทั้งหมด</span>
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
                    className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-indigo-800 disabled:opacity-45"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
                    <span>
                      {isSyncing
                        ? "กำลังกวาดโพสต์หลาย LOT จาก Apify (รอประมาณ 15–30 วินาที)..."
                        : `ดึง ${apifyLimit} โพสต์หลาย LOT จาก @${config.igUsername} ทันที`}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Option 3: Official Meta IG API Guide */}
            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-6 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFECE5] pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-5 w-5 text-pink-600" />
                    <h2 className="text-base font-extrabold text-[#181715] sm:text-lg">
                      ทางเลือก #3: Instagram API ของ Meta โดยตรง (ฟรีตลอดชีพ)
                    </h2>
                  </div>
                  <p className="mt-1 text-xs text-stone-500">
                    นำค่า <code>BEHOLD_FEED_URL</code>, <code>APIFY_API_TOKEN</code> หรือ{" "}
                    <code>IG_ACCESS_TOKEN</code> + <code>GEMINI_API_KEY</code> ไปใส่ใน Vercel Environment Variables เพื่อซิงก์ถาวร
                  </p>
                </div>
                <a
                  href="https://developers.facebook.com/apps/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full bg-[#181715] px-4 py-2 text-xs font-bold text-white hover:bg-stone-800"
                >
                  เปิด Meta for Developers →
                </a>
              </div>

              <pre className="mt-4 overflow-x-auto rounded-2xl bg-[#181715] p-4 text-xs text-stone-100">
{`# เลือกใส่อย่างใดอย่างหนึ่ง ใน Vercel Settings -> Environment Variables
BEHOLD_FEED_URL=https://feeds.behold.so/xxxxxxxx
# หรือ
APIFY_API_TOKEN=apify_api_xxxxxxxxxxxxxxxx
# หรือ (ของ Meta โดยตรง)
IG_ACCESS_TOKEN=IGAAxxxxxxxxxxxxxxxx
IG_USER_ID=me

# แนะนำให้ใส่ด้วย เพื่อให้ Gemini AI ดูสีเสื้อ/กางเกง/กระเป๋าจากรูปจริงอัตโนมัติ
GEMINI_API_KEY=AIzaSyxxxxxxxxxxxxxxxx`}
              </pre>
            </div>
          </section>
        )}

        {/* ==================== TAB 5: SECURITY & CHANGE PASSWORD ==================== */}
        {activeTab === "security" && (
          <section className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs sm:p-6 lg:col-span-7">
              <div className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-[#233754]" />
                <h2 className="text-base font-extrabold text-[#181715] sm:text-lg">
                  เปลี่ยนรหัสผ่านเข้าหน้าแอดมิน
                </h2>
              </div>
              <p className="mt-1 text-xs text-stone-500">
                รหัสผ่านจะถูกเข้ารหัสแบบ Salted Scrypt และบันทึกอย่างปลอดภัย เมื่อเปลี่ยนรหัสแล้วอุปกรณ์อื่นที่เคยล็อกอินไว้จะต้องกรอกรหัสใหม่ทันที
              </p>

              <form onSubmit={handleChangePassword} className="mt-5 space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-bold text-stone-700">
                    รหัสผ่านปัจจุบัน
                  </label>
                  <input
                    type={showPasswords ? "text" : "password"}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    placeholder="กรอกรหัสผ่านปัจจุบัน..."
                    className="w-full rounded-2xl border border-[#DFD8CC] bg-[#FAF8F4] px-3.5 py-2.5 text-sm font-medium focus:border-[#181715] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-stone-700">
                      รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)
                    </label>
                    <input
                      type={showPasswords ? "text" : "password"}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password"
                      placeholder="ตั้งรหัสผ่านใหม่..."
                      className="w-full rounded-2xl border border-[#DFD8CC] bg-[#FAF8F4] px-3.5 py-2.5 text-sm font-medium focus:border-[#181715] focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-stone-700">
                      ยืนยันรหัสผ่านใหม่
                    </label>
                    <input
                      type={showPasswords ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      placeholder="กรอกรหัสผ่านใหม่อีกครั้ง..."
                      className="w-full rounded-2xl border border-[#DFD8CC] bg-[#FAF8F4] px-3.5 py-2.5 text-sm font-medium focus:border-[#181715] focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-stone-600">
                  <input
                    type="checkbox"
                    checked={showPasswords}
                    onChange={(e) => setShowPasswords(e.target.checked)}
                    className="accent-[#181715]"
                  />
                  <span>แสดงรหัสผ่านที่พิมพ์</span>
                </label>

                {passwordFeedback && (
                  <div
                    className={`rounded-2xl border px-3.5 py-2.5 text-xs font-semibold ${
                      passwordFeedback.type === "success"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-rose-200 bg-rose-50 text-rose-700"
                    }`}
                  >
                    {passwordFeedback.text}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#181715] px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-stone-800 disabled:opacity-50 sm:text-sm"
                  >
                    <Save className="h-4 w-4" />
                    <span>{savingPassword ? "กำลังบันทึก..." : "บันทึกรหัสผ่านใหม่"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut}
                    className="inline-flex items-center gap-1.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 transition hover:bg-rose-600 hover:text-white"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>ออกจากระบบทันที</span>
                  </button>
                </div>
              </form>
            </div>

            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs sm:p-6 lg:col-span-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
                <h3 className="text-base font-extrabold text-[#181715]">
                  สถานะความปลอดภัยหลังบ้าน
                </h3>
              </div>

              <div className="mt-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between rounded-2xl bg-[#FAF8F4] px-3.5 py-2.5">
                  <span className="text-stone-500">สถานะรหัสผ่าน</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-bold ${
                      authMeta.isDefault
                        ? "bg-amber-100 text-amber-900"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {authMeta.isDefault ? "กำลังใช้รหัสเริ่มต้น" : "เปลี่ยนรหัสส่วนตัวแล้ว"}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-2xl bg-[#FAF8F4] px-3.5 py-2.5">
                  <span className="text-stone-500">พื้นที่เก็บรหัสผ่าน</span>
                  <span className="font-bold text-[#181715]">
                    {authMeta.storage === "vercel-blob"
                      ? "Private Vercel Blob (ถาวร)"
                      : "ไฟล์เครื่อง (Local)"}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-2xl bg-[#FAF8F4] px-3.5 py-2.5">
                  <span className="text-stone-500">เปลี่ยนรหัสล่าสุด</span>
                  <span className="font-bold text-[#181715]">
                    {authMeta.updatedAt
                      ? new Date(authMeta.updatedAt).toLocaleString("th-TH")
                      : "ยังไม่เคยเปลี่ยน"}
                  </span>
                </div>

                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-900">
                  <p className="font-bold">ล็อกครบทั้งหน้าเว็บและ API หลังบ้าน</p>
                  <p className="mt-1 leading-relaxed">
                    ทั้งหน้า <code>/admin</code> และคำสั่งแก้ไข/ซิงก์สินค้าทั้งหมดต้องผ่านคุกกี้เซสชันที่ลงลายเซ็นแบบ{" "}
                    <code>HttpOnly</code> เท่านั้น (อายุ 7 วัน) ลูกค้าทั่วไปเข้าหน้าร้านได้ปกติโดยไม่ติดรหัส
                  </p>
                </div>
              </div>
            </div>

            {/* Meta IG Webhook Auto-Order Setup Card */}
            <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs sm:p-6 lg:col-span-12">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <Instagram className="h-5 w-5 text-pink-600" />
                    <h3 className="text-base font-extrabold text-[#181715]">
                      ตั้งค่า IG Webhook ส่งรายการตะกร้าเข้าแชทอัตโนมัติ (?ref=cart_xxx)
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-stone-500">
                    วาง Callback URL และ Verify Token ด้านล่างใน Meta Developers → Instagram → Webhooks แล้วติ๊ก{" "}
                    <code>messages</code>, <code>messaging_postbacks</code>, และ <code>messaging_referral</code>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleSetupIcebreaker}
                  disabled={settingIcebreaker}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:brightness-105 disabled:opacity-50"
                >
                  <MessageSquare className="h-4 w-4" />
                  <span>
                    {settingIcebreaker
                      ? "กำลังตั้งค่า Icebreaker..."
                      : "ตั้งค่าปุ่ม Icebreaker บนแชท IG อัตโนมัติ"}
                  </span>
                </button>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 text-xs">
                  <p className="font-bold text-stone-500">Callback URL (วางใน Meta Developers)</p>
                  <code className="mt-1 block break-all font-mono text-xs font-bold text-[#181715]">
                    https://sapapsupap-store.vercel.app/api/ig-webhook
                  </code>
                </div>
                <div className="rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 text-xs">
                  <p className="font-bold text-stone-500">Verify Token (วางใน Meta Developers)</p>
                  <code className="mt-1 block break-all font-mono text-xs font-bold text-[#181715]">
                    sapapsupap_ig_verify_2026
                  </code>
                </div>
              </div>

              {icebreakerResult && (
                <div
                  className={`mt-3 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold ${
                    icebreakerResult.type === "success"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-rose-200 bg-rose-50 text-rose-700"
                  }`}
                >
                  {icebreakerResult.text}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ==================== TAB: WEB ORDERS & CUSTOMERS ==================== */}
        {activeTab === "web-orders" && <AdminOrdersPanel />}

        {/* ==================== TAB 6: TUNG NGERN QR & SLIP TEST LAB ==================== */}
        {activeTab === "qr-test" && <AdminQrTestPanel />}
      </main>

      {/* Edit Product Modal */}
      {editingProduct && (
        <EditProductModal
          product={editingProduct}
          onClose={() => setEditingProduct(null)}
          onSave={(patch) => handlePatchProduct(editingProduct.id, patch)}
        />
      )}
    </div>
  );
}

function EditProductModal({
  product,
  onClose,
  onSave,
}: {
  product: ProductRecord;
  onClose: () => void;
  onSave: (patch: Partial<ProductRecord>) => Promise<void>;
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
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl"
      >
        <h3 className="text-lg font-extrabold text-[#181715]">
          แก้ไขข้อมูลสินค้า [{product.code}]
        </h3>
        <p className="mt-0.5 text-xs text-stone-500">
          แก้ค่าที่ AI อ่านพลาดได้ทันที (ไม่กระทบโพสต์จริงบน Instagram)
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div className="col-span-2">
            <label className="mb-1 block text-xs font-semibold text-stone-600">ชื่อสินค้า</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">กลุ่มสินค้า</label>
            <select
              value={group}
              onChange={(e) => setGroup(e.target.value as ProductRecord["group"])}
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            >
              <option value="shirt">เสื้อ</option>
              <option value="pants">กางเกง</option>
              <option value="bag">กระเป๋า</option>
              <option value="hat">หมวก</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">ประเภท</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            >
              {ALL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">สี</label>
            <select
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            >
              {COLOR_PALETTE.map((c) => (
                <option key={c.name} value={c.name}>
                  สี{c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">
              ขนาดจริง (เช่น เอว 30-33 ยาว 30 หรือ อก 44 ยาว 28)
            </label>
            <input
              type="text"
              value={size}
              onChange={(e) => setSize(e.target.value)}
              placeholder="เอว 30-33 ยาว 30"
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">ราคา (บาท)</label>
            <input
              type="number"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">สถานะ</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as StockStatus)}
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            >
              <option value="available">พร้อมส่ง</option>
              <option value="reserved">ติดจอง</option>
              <option value="sold">ขายแล้ว (SOLD)</option>
            </select>
          </div>

          <div className="col-span-2">
            <label className="mb-1 block text-xs font-semibold text-stone-600">
              สัดส่วน (อก/ยาว หรือ กว้าง×สูง cm)
            </label>
            <input
              type="text"
              value={measurements}
              onChange={(e) => setMeasurements(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            />
          </div>

          <div className="col-span-2">
            <label className="mb-1 block text-xs font-semibold text-stone-600">
              ทรงเสื้อ / ความจุกระเป๋า
            </label>
            <input
              type="text"
              value={fitOrCapacity}
              onChange={(e) => setFitOrCapacity(e.target.value)}
              className="w-full rounded-xl border border-[#DFD8CC] px-3 py-2 text-sm"
            />
          </div>

          <div className="col-span-2">
            <label className="mb-1.5 block text-xs font-semibold text-stone-600">
              สไตล์ / โอกาสใส่
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_STYLES.map((st) => {
                const selected = styles.includes(st);
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => toggleStyle(st)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      selected
                        ? "bg-[#181715] text-white"
                        : "bg-[#F4F1EB] text-stone-700 hover:bg-[#EAE4D9]"
                    }`}
                  >
                    #{st}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#DFD8CC] px-4 py-2 text-xs font-semibold text-stone-700"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-5 py-2 text-xs font-bold text-white hover:bg-stone-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "กำลังบันทึก..." : "บันทึกการแก้ไข"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
