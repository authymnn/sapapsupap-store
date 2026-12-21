"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  QrCode,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react";
import { getThumbUrl } from "@/lib/image-url";
import { trackAnalyticsEvent } from "@/lib/analytics-client";
import type { ProductRecord } from "@/lib/types";

interface CartDrawerProps {
  open: boolean;
  items: ProductRecord[];
  igUsername: string;
  initialCheckoutMode?: "ig" | "web";
  initialStep?: "cart" | "customer";
  onClose: () => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onOpenProduct: (product: ProductRecord) => void;
  onNotify: (message: string) => void;
  onWebOrderPendingLock?: (lockedItemIds: string[], orderId: string) => void;
  onWebOrderExpiredRestore?: (restoredItemIds: string[], orderId: string) => void;
  onWebOrderComplete?: (lockedItemIds: string[], lockedStatus: "reserved" | "sold") => void;
}

type CheckoutMode = "ig" | "web";
type DrawerStep = "cart" | "customer" | "payment" | "success";

interface CreatedOrderState {
  orderId: string;
  createdAt?: string;
  expiresAt?: string;
  subtotal: number;
  shippingFee: number;
  grandTotal: number;
  items: Array<{
    id: string;
    code: string;
    title: string;
    size: string;
    color?: string;
    price: number;
    igPermalink: string;
  }>;
  customer: {
    phone: string;
    name: string;
    address: string;
    postalCode?: string;
    igHandle?: string;
    note?: string;
  };
  payment: {
    merchantName: string;
    accountHolder: string;
    dynamicQrDataUrl: string;
    originalQrDataUrl: string;
  };
}

interface SlipAiReport {
  provider?: string;
  model?: string | null;
  checks?: {
    isBankSlip: boolean;
    amountMatch: boolean;
    timeValid: boolean;
    recipientMatch: boolean;
    noTamperSignals: boolean;
  };
  amountBaht?: number | null;
  expectedAmount?: number;
  transferDateRaw?: string | null;
  recipientName?: string | null;
  senderName?: string | null;
  summaryTh?: string | null;
  sendingBankName?: string;
  transRef?: string;
}

interface CompletedOrderState {
  orderId: string;
  grandTotal: number;
  items: CreatedOrderState["items"];
  customer: CreatedOrderState["customer"];
  sendingBankName?: string;
  transRef?: string;
  verifiedAmount?: number | null;
  slipDate?: string | null;
  verificationTier?: "bank_api" | "ai_vision" | "local_mini_qr";
  igBotPostedCodes: string[];
  igDmSent?: boolean;
  igReceiptUrl?: string;
  telegramSent: boolean;
  conflictCodes: string[];
}

const FLAT_SHIPPING_FEE = 40;
const LAST_PHONE_STORAGE_KEY = "sapap_customer_phone_v1";

export function buildMultiItemOrderMessage(items: ProductRecord[]): string {
  const lines: string[] = [
    `สวัสดีครับ สนใจสั่งซื้อ ${items.length} ชิ้นนี้ครับ (ยังว่างอยู่ไหมครับ?)`,
    "",
  ];

  let subtotal = 0;
  let hasUnpriced = false;

  items.forEach((item, idx) => {
    const pricePart = item.price ? ` · ฿${item.price.toLocaleString()}` : "";
    if (item.price) subtotal += item.price;
    else hasUnpriced = true;

    lines.push(`${idx + 1}. [${item.code}] ${item.title} (${item.size}${pricePart})`);
    lines.push(`   ${item.igPermalink}`);
  });

  if (subtotal > 0) {
    lines.push("");
    const totalWithShipping = subtotal + FLAT_SHIPPING_FEE;
    lines.push(
      hasUnpriced
        ? `รวมเฉพาะรายการที่มีราคา: ฿${subtotal.toLocaleString()} (+ค่าส่งเหมา ${FLAT_SHIPPING_FEE}฿)`
        : `รวมสินค้า ${items.length} ชิ้น: ฿${subtotal.toLocaleString()} (+ค่าส่งเหมา ${FLAT_SHIPPING_FEE}฿ = ฿${totalWithShipping.toLocaleString()})`
    );
  }

  return lines.join("\n");
}

function buildCustomerConfirmIgMessage(order: CompletedOrderState): string {
  const itemLines = order.items
    .map((it, idx) => `${idx + 1}. [${it.code}] ${it.title} (฿${it.price.toLocaleString()})`)
    .join("\n");
  const postalPart = order.customer.postalCode ? ` ${order.customer.postalCode}.` : ".";
  return [
    `สวัสดีครับ แจ้งยืนยันการชำระเงินผ่านเว็บเรียบร้อยแล้วครับ 🙏`,
    `รหัสออเดอร์: #${order.orderId}`,
    `ยอดโอน: ฿${order.grandTotal.toLocaleString()}`,
    ``,
    `รายการสินค้า (${order.items.length} ชิ้น):`,
    itemLines,
    ``,
    `ที่อยู่จัดส่ง:`,
    `${order.customer.name}`,
    `${order.customer.address}${postalPart}  ${order.customer.phone}`,
    ``,
    `รบกวนแอดมินช่วยตรวจสอบและยืนยันออเดอร์ให้อีกครั้งนะครับ ขอบคุณมากครับ 🙏`,
  ].join("\n");
}

function cleanThaiPhoneDigits(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("66") && digits.length === 11) {
    digits = "0" + digits.slice(2);
  }
  return digits.slice(0, 10);
}

export function CartDrawer({
  open,
  items,
  igUsername,
  initialCheckoutMode = "ig",
  initialStep = "cart",
  onClose,
  onRemoveItem,
  onClearCart,
  onOpenProduct,
  onNotify,
  onWebOrderPendingLock,
  onWebOrderExpiredRestore,
  onWebOrderComplete,
}: CartDrawerProps) {
  const [copied, setCopied] = useState(false);
  const [copiedConfirm, setCopiedConfirm] = useState(false);
  const [readyDmUrl, setReadyDmUrl] = useState<string | null>(null);
  const [readyRef, setReadyRef] = useState<string | null>(null);

  // 2-option Checkout & Multi-step Web QR Payment State
  const [checkoutMode, setCheckoutMode] = useState<CheckoutMode>(initialCheckoutMode);
  const [step, setStep] = useState<DrawerStep>(initialStep);

  // Customer form + returning customer phone auto-lookup
  const [phone, setPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [customerIg, setCustomerIg] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [lookingUpPhone, setLookingUpPhone] = useState(false);
  const [foundCustomerInfo, setFoundCustomerInfo] = useState<{
    phone: string;
    orderCount: number;
  } | null>(null);
  const [lookupStatusText, setLookupStatusText] = useState<string | null>(null);
  const lastLookedUpRef = useRef<string>("");

  // Order creation & QR state
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<CreatedOrderState | null>(null);
  const [useOriginalQr, setUseOriginalQr] = useState(false);
  const [remainingSec, setRemainingSec] = useState<number>(600);
  const [expiredNotice, setExpiredNotice] = useState<string | null>(null);
  const expiringOrderRef = useRef<string | null>(null);

  // Slip upload & instant AI verification state
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string | null>(null);
  const [inspectingSlip, setInspectingSlip] = useState(false);
  const [inspectToken, setInspectToken] = useState<string | null>(null);
  const [slipAiReport, setSlipAiReport] = useState<SlipAiReport | null>(null);
  const [slipPassed, setSlipPassed] = useState(false);
  const [submittingSlip, setSubmittingSlip] = useState(false);
  const [slipError, setSlipError] = useState<string | null>(null);
  const [completedOrder, setCompletedOrder] = useState<CompletedOrderState | null>(null);
  const slipInputRef = useRef<HTMLInputElement | null>(null);
  const inspectSeqRef = useRef(0);

  const itemsSignature = useMemo(
    () => items.map((i) => `${i.id}:${i.price ?? ""}`).join("|"),
    [items]
  );

  // Reset step/mode when drawer opens fresh (preserve active payment or let expired payment run auto-restore!)
  useEffect(() => {
    if (!open) return;
    if (createdOrder?.expiresAt && step === "payment") {
      return;
    }
    setCheckoutMode(initialCheckoutMode);
    setStep(initialStep);
    setFormError(null);
    setSlipError(null);
    setCompletedOrder(null);
    setCreatedOrder(null);
    setUseOriginalQr(false);
    setSlipFile(null);
    setInspectingSlip(false);
    setInspectToken(null);
    setSlipAiReport(null);
    setSlipPassed(false);
    if (slipPreviewUrl) {
      URL.revokeObjectURL(slipPreviewUrl);
      setSlipPreviewUrl(null);
    }

    // Restore last used phone on this device for instant 1-second repeat checkout
    try {
      const savedPhone = localStorage.getItem(LAST_PHONE_STORAGE_KEY);
      if (savedPhone && /^0\d{9}$/.test(savedPhone) && !phone) {
        setPhone(savedPhone);
      }
    } catch {
      // ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCheckoutMode, initialStep]);

  // 10-minute live countdown timer while awaiting bank transfer slip (auto-cancels & restores cart at 00:00!)
  useEffect(() => {
    if (step !== "payment" || !createdOrder?.expiresAt) return;
    const targetMs = new Date(createdOrder.expiresAt).getTime();
    if (!Number.isFinite(targetMs)) return;

    const triggerExpire = async () => {
      if (expiringOrderRef.current === createdOrder.orderId || submittingSlip) return;
      expiringOrderRef.current = createdOrder.orderId;
      try {
        await fetch("/api/web-checkout/expire", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: createdOrder.orderId }),
        });
      } catch {
        // server sweep will also catch it
      }
      const restoredIds = createdOrder.items.map((it) => it.id);
      onWebOrderExpiredRestore?.(restoredIds, createdOrder.orderId);
      setExpiredNotice(
        `หมดเวลาโอน 10 นาทีแล้ว ระบบยกเลิกออเดอร์ #${createdOrder.orderId} และคืนสินค้าทั้ง ${createdOrder.items.length} ชิ้นกลับเข้าตะกร้าให้เรียบร้อยแล้วครับ`
      );
      setCreatedOrder(null);
      setStep("cart");
      onNotify(`หมดเวลาโอน 10 นาที — คืนสินค้ากลับเข้าตะกร้าแล้วครับ`);
    };

    const tick = () => {
      const left = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setRemainingSec(left);
      if (left <= 0) {
        void triggerExpire();
      }
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [step, createdOrder, submittingSlip, onWebOrderExpiredRestore, onNotify]);

  // Clean up object URL on unmount
  useEffect(() => {
    return () => {
      if (slipPreviewUrl) URL.revokeObjectURL(slipPreviewUrl);
    };
  }, [slipPreviewUrl]);

  // Pre-create durable ?ref=cart_xxx order link for IG DM mode
  useEffect(() => {
    if (!open || items.length === 0) {
      setReadyDmUrl(null);
      setReadyRef(null);
      return;
    }

    let cancelled = false;
    setReadyDmUrl(null);
    setReadyRef(null);

    fetch("/api/cart-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: items.map((it) => ({
          id: it.id,
          code: it.code,
          title: it.title,
          size: it.size,
          color: it.color,
          price: it.price,
          igPermalink: it.igPermalink,
        })),
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.ok || !data?.dmUrl) return;
        setReadyDmUrl(String(data.dmUrl));
        setReadyRef(String(data.ref || ""));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [open, itemsSignature, items]);

  const lookupCustomerByPhone = useCallback(async (rawPhone: string, silent = false) => {
    const clean = cleanThaiPhoneDigits(rawPhone);
    if (!/^0\d{9}$/.test(clean)) {
      if (!silent) {
        setLookupStatusText("กรุณากรอกเบอร์โทรศัพท์ 10 หลัก (ขึ้นต้นด้วย 0)");
      }
      return;
    }
    lastLookedUpRef.current = clean;
    setLookingUpPhone(true);
    setLookupStatusText(null);
    try {
      const res = await fetch("/api/customer/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: clean }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        found?: boolean;
        customer?: {
          phone: string;
          name: string;
          address: string;
          postalCode?: string;
          igHandle?: string;
          orderCount: number;
        };
      } | null;

      if (data?.ok && data.found && data.customer) {
        setCustomerName(data.customer.name);
        setCustomerAddress(data.customer.address);
        if (data.customer.postalCode) {
          setPostalCode(data.customer.postalCode.replace(/\D/g, "").slice(0, 5));
        } else {
          const zipMatch = data.customer.address.match(/\b([1-9]\d{4})\b/);
          if (zipMatch?.[1]) setPostalCode(zipMatch[1]);
        }
        if (data.customer.igHandle) {
          setCustomerIg(data.customer.igHandle);
        }
        setFoundCustomerInfo({
          phone: data.customer.phone,
          orderCount: data.customer.orderCount,
        });
        setLookupStatusText(null);
      } else {
        setFoundCustomerInfo(null);
        setLookupStatusText(
          "ไม่พบประวัติเดิม — กรอกชื่อและที่อยู่ครั้งนี้ แล้วรอบหน้ากรอกแค่เบอร์จะขึ้นอัตโนมัติครับ"
        );
      }
    } catch {
      if (!silent) {
        setLookupStatusText("ค้นหาข้อมูลไม่สำเร็จ สามารถกรอกชื่อและที่อยู่ด้านล่างได้เลยครับ");
      }
    } finally {
      setLookingUpPhone(false);
    }
  }, []);

  // Auto-lookup whenever customer enters a complete 10-digit Thai phone number on step === "customer"
  useEffect(() => {
    if (!open || step !== "customer") return;
    const clean = cleanThaiPhoneDigits(phone);
    if (clean.length === 10 && clean !== lastLookedUpRef.current) {
      void lookupCustomerByPhone(clean, true);
    } else if (clean.length < 10) {
      setFoundCustomerInfo(null);
      setLookupStatusText(null);
    }
  }, [open, step, phone, lookupCustomerByPhone]);

  const summary = useMemo(() => {
    let subtotal = 0;
    let unpricedCount = 0;
    for (const item of items) {
      if (item.price && item.price > 0) subtotal += item.price;
      else unpricedCount++;
    }
    return {
      subtotal,
      unpricedCount,
      canWebPay: items.length > 0 && subtotal > 0 && unpricedCount === 0,
      grandTotal: subtotal > 0 ? subtotal + FLAT_SHIPPING_FEE : 0,
    };
  }, [items]);

  const orderMessage = useMemo(() => buildMultiItemOrderMessage(items), [items]);

  if (!open) return null;

  const dmUrl = readyDmUrl || `https://ig.me/m/${igUsername}`;

  const copyPlainText = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        return true;
      } catch {
        return false;
      }
    }
  };

  const copyMessage = async (): Promise<boolean> => {
    const ok = await copyPlainText(orderMessage);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2600);
    }
    return ok;
  };

  const handleCopyConfirmOnly = async () => {
    if (!completedOrder) return;
    const text = buildCustomerConfirmIgMessage(completedOrder);
    const ok = await copyPlainText(text);
    if (ok) {
      setCopiedConfirm(true);
      setTimeout(() => setCopiedConfirm(false), 2600);
    }
    onNotify(
      ok
        ? `คัดลอกข้อความยืนยัน #${completedOrder.orderId} แล้ว! กดวางส่งในแชท @${igUsername} ได้เลยครับ`
        : "ไม่สามารถคัดลอกอัตโนมัติได้ กรุณากดคัดลอกข้อความจากกล่องด้านบนครับ"
    );
  };

  const handleCopyAndOpenConfirmIg = () => {
    if (!completedOrder) return;
    const text = buildCustomerConfirmIgMessage(completedOrder);
    const targetUrl = completedOrder.igReceiptUrl || `https://ig.me/m/${igUsername}`;
    // Open synchronously inside click gesture so iOS Safari / IG WebView never blocks it
    window.open(targetUrl, "_blank", "noopener,noreferrer");
    void copyPlainText(text).then((ok) => {
      if (ok) {
        setCopiedConfirm(true);
        setTimeout(() => setCopiedConfirm(false), 2600);
      }
      onNotify(
        ok
          ? `คัดลอกข้อความยืนยันแล้ว! กดวางส่งให้แอดมิน @${igUsername} ในแชทได้เลยครับ`
          : `กำลังเปิดแชท @${igUsername} เพื่อยืนยันออเดอร์ #${completedOrder.orderId}...`
      );
    });
  };

  const handleCopyOnly = async () => {
    const ok = await copyMessage();
    onNotify(
      ok
        ? `คัดลอกรายการทั้ง ${items.length} ชิ้นพร้อมลิงก์แล้ว!`
        : "ไม่สามารถคัดลอกอัตโนมัติได้ กรุณากดคัดลอกจากกล่องข้อความ"
    );
  };

  const handleOrderAllOnIg = () => {
    window.open(dmUrl, "_blank", "noopener,noreferrer");
    void copyMessage().then((ok) => {
      if (readyRef) {
        onNotify(
          ok
            ? `กำลังเปิดแชท @${igUsername} พร้อมส่งรายการ ${items.length} ชิ้นอัตโนมัติ (คัดลอกสำรองไว้ให้แล้ว)`
            : `กำลังเปิดแชท @${igUsername} พร้อมรหัสตะกร้า ${readyRef}...`
        );
      } else {
        onNotify(
          ok
            ? `คัดลอกรายการ ${items.length} ชิ้นพร้อมลิงก์แล้ว! กดวางในแชท @${igUsername} ได้เลย`
            : `กำลังเปิดแชท @${igUsername}...`
        );
      }
    });
  };

  const handleCreateWebOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanPhone = cleanThaiPhoneDigits(phone);
    if (!/^0\d{9}$/.test(cleanPhone)) {
      setFormError("กรุณากรอกเบอร์โทรศัพท์ 10 หลักให้ถูกต้อง (เช่น 0812345678)");
      return;
    }
    if (customerName.trim().length < 2) {
      setFormError("กรุณากรอกชื่อ-นามสกุลผู้รับครับ");
      return;
    }
    if (customerAddress.trim().length < 8) {
      setFormError("กรุณากรอกที่อยู่จัดส่งให้ครบถ้วน (บ้านเลขที่/ตำบล/อำเภอ/จังหวัด)");
      return;
    }
    const cleanPostal = postalCode.replace(/\D/g, "");
    if (!/^[1-9]\d{4}$/.test(cleanPostal)) {
      setFormError("กรุณากรอกรหัสไปรษณีย์ 5 หลักให้ถูกต้อง (เช่น 10310, 45130)");
      return;
    }

    setCreatingOrder(true);
    trackAnalyticsEvent("checkout_start", {
      productId: items[0]?.id,
      productCode: items[0]?.code,
    });
    try {
      const res = await fetch("/api/web-checkout/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemIds: items.map((i) => i.id),
          customer: {
            phone: cleanPhone,
            name: customerName.trim(),
            address: customerAddress.trim(),
            postalCode: cleanPostal,
            igHandle: customerIg.trim(),
            note: customerNote.trim(),
          },
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFormError(data?.error || "ไม่สามารถสร้าง QR ชำระเงินได้ กรุณาลองใหม่ครับ");
        return;
      }

      try {
        localStorage.setItem(LAST_PHONE_STORAGE_KEY, cleanPhone);
      } catch {
        // ignore storage errors
      }

      setExpiredNotice(null);
      expiringOrderRef.current = null;
      const expiresAt =
        typeof data.order.expiresAt === "string"
          ? data.order.expiresAt
          : new Date(Date.now() + 10 * 60 * 1000).toISOString();
      setRemainingSec(Math.max(1, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000)));
      setCreatedOrder({
        orderId: data.order.orderId,
        createdAt: data.order.createdAt,
        expiresAt,
        subtotal: data.order.subtotal,
        shippingFee: data.order.shippingFee,
        grandTotal: data.order.grandTotal,
        items: data.order.items,
        customer: data.order.customer,
        payment: data.payment,
      });
      onWebOrderPendingLock?.(
        (data.order.items || []).map((i: { id: string }) => i.id),
        data.order.orderId
      );
      setUseOriginalQr(false);
      setSlipFile(null);
      setInspectingSlip(false);
      setInspectToken(null);
      setSlipAiReport(null);
      setSlipPassed(false);
      if (slipPreviewUrl) {
        URL.revokeObjectURL(slipPreviewUrl);
        setSlipPreviewUrl(null);
      }
      setSlipError(null);
      setStep("payment");
    } catch {
      setFormError("การเชื่อมต่อขัดข้อง กรุณาลองกดสร้าง QR อีกครั้งครับ");
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleSlipSelect = async (file: File | null) => {
    const seq = ++inspectSeqRef.current;
    setSlipError(null);
    setInspectToken(null);
    setSlipAiReport(null);
    setSlipPassed(false);
    if (slipPreviewUrl) {
      URL.revokeObjectURL(slipPreviewUrl);
      setSlipPreviewUrl(null);
    }
    setSlipFile(file);
    if (!file || !createdOrder) {
      setInspectingSlip(false);
      return;
    }

    setSlipPreviewUrl(URL.createObjectURL(file));
    setInspectingSlip(true);

    try {
      const fd = new FormData();
      fd.append("orderId", createdOrder.orderId);
      fd.append("slip", file);

      const res = await fetch("/api/web-checkout/inspect-slip", {
        method: "POST",
        body: fd,
      });
      const data = await res.json().catch(() => null);
      if (seq !== inspectSeqRef.current) return; // stale upload

      if (data?.aiReport) {
        setSlipAiReport(data.aiReport);
      }

      if (!res.ok || !data?.ok || !data?.inspectToken) {
        setSlipPassed(false);
        setInspectToken(null);
        setSlipError(
          data?.error ||
            "ตรวจสอบสลิปไม่ผ่าน (ยอดหรือเวลาไม่ตรง) กรุณาแนบสลิปใหม่ครับ"
        );
        return;
      }

      setInspectToken(String(data.inspectToken));
      setSlipPassed(true);
      setSlipError(null);
    } catch {
      if (seq !== inspectSeqRef.current) return;
      setSlipPassed(false);
      setInspectToken(null);
      setSlipError("เชื่อมต่อระบบตรวจสอบสลิปไม่สำเร็จ กรุณาลองเลือกรูปสลิปใหม่อีกครั้งครับ");
    } finally {
      if (seq === inspectSeqRef.current) {
        setInspectingSlip(false);
      }
    }
  };

  const handleDownloadQr = () => {
    if (!createdOrder) return;
    const src = useOriginalQr
      ? createdOrder.payment.originalQrDataUrl
      : createdOrder.payment.dynamicQrDataUrl;
    const a = document.createElement("a");
    a.href = src;
    a.download = `QR-sapapsupap-${createdOrder.orderId}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onNotify("บันทึกรูป QR แล้ว! เปิดแอปธนาคารเลือกสแกนจากคลังรูปได้เลย");
  };

  const handleSubmitSlip = async () => {
    if (!createdOrder) return;
    if (!slipFile) {
      setSlipError("กรุณาแนบรูปสลิปการโอนเงินก่อนกดยืนยันครับ");
      return;
    }
    if (!slipPassed || !inspectToken) {
      setSlipError("สลิปยังไม่ผ่านการตรวจสอบ กรุณาแนบสลิปที่มียอดและเวลาถูกต้องก่อนครับ");
      return;
    }

    setSlipError(null);
    setSubmittingSlip(true);
    try {
      const fd = new FormData();
      fd.append("orderId", createdOrder.orderId);
      fd.append("slip", slipFile);
      fd.append("inspectToken", inspectToken);

      const res = await fetch("/api/web-checkout/submit-slip", {
        method: "POST",
        body: fd,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        if (data?.expired) {
          onWebOrderExpiredRestore?.(
            createdOrder.items.map((it) => it.id),
            createdOrder.orderId
          );
          setExpiredNotice(
            data.error ||
              `ออเดอร์ #${createdOrder.orderId} หมดเวลาโอน 10 นาทีแล้ว ระบบคืนสินค้าเข้าตะกร้าให้แล้วครับ`
          );
          setCreatedOrder(null);
          setStep("cart");
          return;
        }
        setSlipError(
          data?.error || "ตรวจสอบสลิปไม่ผ่าน กรุณาแนบรูปสลิปการโอนจากแอปธนาคารอีกครั้งครับ"
        );
        return;
      }

      const lockedIds: string[] = Array.isArray(data.lockedItemIds)
        ? data.lockedItemIds
        : createdOrder.items.map((i) => i.id);
      const lockedStatus: "reserved" | "sold" =
        data.lockedStatus === "sold" ? "sold" : "reserved";

      setCompletedOrder({
        orderId: createdOrder.orderId,
        grandTotal: createdOrder.grandTotal,
        items: createdOrder.items,
        customer: createdOrder.customer,
        sendingBankName: data.order?.slip?.sendingBankName,
        transRef: data.order?.slip?.transRef,
        verifiedAmount: data.order?.slip?.verifiedAmount ?? null,
        slipDate: data.order?.slip?.slipDate ?? null,
        verificationTier: data.order?.slip?.verificationTier,
        igBotPostedCodes: Array.isArray(data.igBotPostedCodes) ? data.igBotPostedCodes : [],
        igDmSent: Boolean(data.igDmSent),
        igReceiptUrl:
          typeof data.igReceiptUrl === "string"
            ? data.igReceiptUrl
            : `https://ig.me/m/${igUsername}?ref=order_${createdOrder.orderId}`,
        telegramSent: Boolean(data.telegramSent),
        conflictCodes: Array.isArray(data.conflictCodes) ? data.conflictCodes : [],
      });
      setStep("success");

      // Lock items in storefront state & clear cart
      if (onWebOrderComplete) {
        onWebOrderComplete(lockedIds, lockedStatus);
      } else {
        onClearCart();
      }
      onNotify(`ยืนยันออเดอร์ #${createdOrder.orderId} เรียบร้อยแล้ว!`);
    } catch {
      setSlipError("ส่งสลิปไม่สำเร็จชั่วคราว กรุณากดตรวจสอบอีกครั้งครับ");
    } finally {
      setSubmittingSlip(false);
    }
  };

  const activeQrUrl = createdOrder
    ? useOriginalQr
      ? createdOrder.payment.originalQrDataUrl
      : createdOrder.payment.dynamicQrDataUrl
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[93dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-[#FAF8F4] shadow-2xl sm:rounded-3xl dark:border dark:border-[#2E2C28] dark:bg-[#171614]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-stone-300 dark:bg-stone-700" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E6E0D5] px-4 py-3 sm:px-5 dark:border-[#2B2926]">
          <div className="flex items-center gap-2">
            {(step === "customer" || step === "payment") && (
              <button
                type="button"
                onClick={() => setStep(step === "payment" ? "customer" : "cart")}
                aria-label="ย้อนกลับ"
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-white text-stone-700 ring-1 ring-[#E2DCD1] transition hover:bg-stone-100 dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#34312D]"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]">
              {step === "payment" ? (
                <QrCode className="h-4 w-4" />
              ) : step === "success" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 dark:text-emerald-600" />
              ) : (
                <ShoppingBag className="h-4 w-4" />
              )}
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                {step === "cart" && `ตะกร้าสินค้า (${items.length} ชิ้น)`}
                {step === "customer" && "กรอกข้อมูลจัดส่ง (1/2)"}
                {step === "payment" && "สแกน QR จ่ายเงิน & แนบสลิป (2/2)"}
                {step === "success" && "สั่งซื้อสำเร็จ!"}
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                {step === "cart" && `เลือกจ่ายผ่านแอดมิน IG หรือจ่ายเลยผ่านเว็บ · ส่งเหมา +40฿`}
                {step === "customer" && "ลูกค้าเดิมกรอกแค่เบอร์โทร ข้อมูลขึ้นให้อัตโนมัติ"}
                {step === "payment" &&
                  (createdOrder ? `ออเดอร์ #${createdOrder.orderId} · ยอด ฿${createdOrder.grandTotal.toLocaleString()}` : "")}
                {step === "success" &&
                  (completedOrder ? `รหัสออเดอร์ #${completedOrder.orderId}` : "")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {step === "cart" && items.length > 0 && (
              <button
                type="button"
                onClick={onClearCart}
                className="rounded-full px-2.5 py-1 text-[11px] font-medium text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
              >
                ล้างตะกร้า
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดตะกร้า"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-stone-700 ring-1 ring-[#E2DCD1] transition hover:bg-[#181715] hover:text-white dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#34312D]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* ==================== STEP: SUCCESS ==================== */}
        {step === "success" && completedOrder ? (
          <>
            <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-4 sm:px-5">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 text-center dark:border-emerald-800/70 dark:bg-emerald-950/40">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white shadow-sm">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <h3 className="mt-2.5 text-base font-bold text-emerald-950 dark:text-emerald-200">
                  ได้รับออเดอร์และสลิปแล้วครับ!
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-emerald-800 dark:text-emerald-300">
                  ส่งรายการสินค้า รูปสลิป และที่อยู่จัดส่งให้แอดมินเรียบร้อยแล้ว
                  พร้อมล็อกสินค้าบนหน้าเว็บไว้ให้คุณแล้วครับ
                </p>
                <div className="mt-3 inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#181715] shadow-2xs dark:bg-[#1F1E1B] dark:text-[#F5F2EB]">
                  <span>ออเดอร์ #{completedOrder.orderId}</span>
                  <span className="text-stone-300">|</span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    ฿{completedOrder.grandTotal.toLocaleString()}
                  </span>
                </div>
              </div>

              {completedOrder.conflictCodes.length > 0 && (
                <div className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <p>
                    หมายเหตุ: รายการ <strong>{completedOrder.conflictCodes.join(", ")}</strong>{" "}
                    มีลูกค้าท่านอื่นโอนตัดหน้าเมื่อสักครู่ ระบบแจ้งเตือนแอดมินพร้อมสลิปของคุณแล้ว
                    แอดมินจะรีบติดต่อกลับเพื่อเปลี่ยนตัวหรือโอนคืนให้ครับ
                  </p>
                </div>
              )}

              {/* Final Step: Copy Confirmation Message & Send to Admin in IG DM */}
              <div className="rounded-2xl border-2 border-pink-300 bg-gradient-to-br from-pink-50/80 via-white to-amber-50/70 p-3.5 text-xs shadow-xs dark:border-pink-800/70 dark:from-pink-950/35 dark:via-[#1F1E1B] dark:to-amber-950/25">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                      📌 ขั้นตอนสุดท้าย: โปรดทักยืนยันกับแอดมินใน IG อีกครั้ง
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-stone-700 dark:text-stone-300">
                      เพื่อให้แอดมินตรวจสอบยอดและส่งเลขพัสดุให้ทางแชทได้ทันที
                      โปรดกดปุ่มด้านล่างเพื่อก๊อปข้อความนี้แล้วส่งเข้าแชท{" "}
                      <strong>@{igUsername}</strong> อีกครั้งนะครับ ขอบคุณที่อุดหนุนครับ 🙏
                    </p>
                  </div>
                </div>

                <div className="mt-2.5 rounded-xl border border-stone-200 bg-white/95 p-2.5 dark:border-[#34312D] dark:bg-[#171614]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium text-stone-500 dark:text-stone-400">
                      ข้อความยืนยันออเดอร์ (ก๊อปส่งในแชท IG)
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyConfirmOnly}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-pink-700 hover:underline dark:text-pink-400"
                    >
                      {copiedConfirm ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span className="text-emerald-600 dark:text-emerald-400">คัดลอกแล้ว</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>ก๊อปข้อความ</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap break-words font-sans text-[11px] leading-relaxed text-stone-700 dark:text-stone-300">
                    {buildCustomerConfirmIgMessage(completedOrder)}
                  </pre>
                </div>

                {completedOrder.igDmSent && (
                  <p className="mt-2 rounded-xl bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                    ✅ ระบบส่งสรุปยอดเข้าแชท IG @{igUsername} ให้อัตโนมัติด้วยแล้ว (หรือกดทักยืนยันซ้ำได้เลย)
                  </p>
                )}
              </div>

              {/* Verified Slip Details */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 text-xs dark:border-[#2B2926] dark:bg-[#1F1E1B]">
                <p className="font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  ผลการตรวจสอบสลิป & สถานะจอง
                </p>
                <div className="mt-2 space-y-1 text-stone-600 dark:text-stone-300">
                  <p>
                    สถานะ:{" "}
                    <strong className="text-emerald-700 dark:text-emerald-400">
                      {completedOrder.verificationTier === "bank_api"
                        ? "ตรวจสลิปตรงยอดผ่านระบบธนาคารแล้ว"
                        : "ตรวจสอบสลิปตรงยอดและเวลาแล้ว · รอแอดมินยืนยัน"}
                    </strong>
                  </p>
                  {completedOrder.verifiedAmount != null && (
                    <p>ยอดที่ตรวจสอบได้: ฿{completedOrder.verifiedAmount.toLocaleString()}</p>
                  )}
                  {completedOrder.slipDate && <p>เวลาโอนบนสลิป: {completedOrder.slipDate}</p>}
                  {completedOrder.sendingBankName && (
                    <p>ธนาคารผู้โอน: {completedOrder.sendingBankName}</p>
                  )}
                  {completedOrder.transRef && (
                    <p className="break-all">
                      เลขอ้างอิง: <code className="font-mono text-[11px]">{completedOrder.transRef}</code>
                    </p>
                  )}
                  {completedOrder.igBotPostedCodes.length > 0 && (
                    <p className="text-amber-700 dark:text-amber-300">
                      🤖 เม้นต์ติดจองบนโพสต์ IG แล้ว ({completedOrder.igBotPostedCodes.join(", ")})
                    </p>
                  )}
                </div>
              </div>

              {/* Customer Shipping Summary (Shop Packing Format) */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 text-xs dark:border-[#2B2926] dark:bg-[#1F1E1B]">
                <p className="font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  ที่อยู่จัดส่ง (บันทึกไว้ใช้รอบหน้าแล้ว)
                </p>
                <div className="mt-1.5 space-y-1 text-stone-600 dark:text-stone-300">
                  <p className="font-semibold text-[#181715] dark:text-stone-100">
                    {completedOrder.customer.name}
                  </p>
                  <p className="leading-relaxed">
                    {completedOrder.customer.address}
                    {completedOrder.customer.postalCode
                      ? ` ${completedOrder.customer.postalCode}.`
                      : ""}{" "}
                    {completedOrder.customer.phone}
                  </p>
                  <p className="font-display text-[11px] font-medium text-[#233754] dark:text-[#D5C5B2]">
                    {completedOrder.items.map((i) => i.code).join(", ")}
                  </p>
                </div>
              </div>

              {/* Ordered Items */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 text-xs dark:border-[#2B2926] dark:bg-[#1F1E1B]">
                <p className="font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  สินค้าที่สั่ง ({completedOrder.items.length} ชิ้น)
                </p>
                <ul className="mt-2 space-y-1.5">
                  {completedOrder.items.map((it) => (
                    <li
                      key={it.id}
                      className="flex items-center justify-between gap-2 text-stone-700 dark:text-stone-300"
                    >
                      <span className="truncate">
                        <strong>[{it.code}]</strong> {it.title}
                      </span>
                      <span className="shrink-0 font-display font-medium text-[#181715] dark:text-stone-100">
                        ฿{it.price.toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 border-t border-[#E6E0D5] bg-white px-4 py-3 dark:border-[#2B2926] dark:bg-[#171614]">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center rounded-2xl border border-[#D8D0C3] bg-[#FAF8F4] px-3.5 py-3 text-xs font-medium text-[#181715] transition hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
              >
                ปิด
              </button>
              <button
                type="button"
                onClick={handleCopyAndOpenConfirmIg}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-4 py-3 text-xs font-semibold text-white shadow-sm transition hover:brightness-105 sm:text-sm"
              >
                <MessageCircle className="h-4 w-4 shrink-0" />
                <span>
                  {copiedConfirm
                    ? "คัดลอกแล้ว · เปิดแชท IG..."
                    : "ก๊อปข้อความ & ทักยืนยันแอดมิน IG"}
                </span>
              </button>
            </div>
          </>
        ) : step === "payment" && createdOrder ? (
          /* ==================== STEP: QR PAYMENT + SLIP UPLOAD ==================== */
          <>
            <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5 sm:px-5">
              {/* 10-Minute Hold Countdown Banner */}
              <div
                className={`flex items-start gap-2.5 rounded-2xl border p-3 text-xs ${
                  remainingSec <= 60
                    ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800/80 dark:bg-rose-950/50 dark:text-rose-200"
                    : remainingSec <= 180
                    ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/45 dark:text-amber-200"
                    : "border-sky-200 bg-sky-50/90 text-sky-950 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-200"
                }`}
              >
                <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      สถานะ: รอโอน · ล็อกสินค้าให้คุณแล้ว
                    </span>
                    <span className="rounded-full bg-white/90 px-2.5 py-0.5 font-mono text-xs font-semibold text-[#181715] ring-1 ring-black/10 dark:bg-[#191816] dark:text-[#F5F2EB] dark:ring-white/15">
                      {String(Math.floor(remainingSec / 60)).padStart(2, "0")}:
                      {String(remainingSec % 60).padStart(2, "0")}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug opacity-85">
                    กรุณาโอนและแนบสลิปภายใน 10 นาที หากเกินเวลาระบบจะยกเลิกออเดอร์และคืนสินค้ากลับเข้าตะกร้าอัตโนมัติครับ
                  </p>
                </div>
              </div>

              {/* Amount + Account Card */}
              <div className="rounded-2xl border border-emerald-200 bg-white p-4 text-center shadow-2xs dark:border-emerald-900/60 dark:bg-[#1F1E1B]">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>
                    {useOriginalQr
                      ? "QR ถุงเงิน (กรอกยอดเองตามด้านล่าง)"
                      : "QR ถุงเงิน · ล็อกยอดโอนอัตโนมัติ"}
                  </span>
                </div>

                <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#181715] dark:text-[#F5F2EB]">
                  ฿{createdOrder.grandTotal.toLocaleString()}.00
                </p>
                <p className="mt-0.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                  {createdOrder.payment.merchantName} ({createdOrder.payment.accountHolder})
                </p>

                {activeQrUrl && (
                  <div className="mx-auto mt-3 inline-block rounded-2xl border border-stone-200 bg-white p-3 shadow-xs">
                    <img
                      src={activeQrUrl}
                      alt="Thai QR Payment สภาพสุภาพ.สโตร์"
                      className="h-52 w-52 sm:h-56 sm:w-56"
                    />
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#181715] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-stone-800 dark:bg-[#F3EFE8] dark:text-[#111110]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>บันทึกรูป QR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseOriginalQr((v) => !v)}
                    className="rounded-xl border border-[#D8D0C3] bg-[#FAF8F4] px-3 py-2 text-[11px] font-semibold text-stone-700 transition hover:border-[#181715] dark:border-[#34312D] dark:bg-[#262420] dark:text-stone-300"
                  >
                    {useOriginalQr
                      ? "กลับใช้ QR ล็อกยอดอัตโนมัติ"
                      : "สแกนไม่ติด? ใช้ QR กรอกยอดเอง"}
                  </button>
                </div>
              </div>

              {/* Slip Upload Section with Instant AI Verification */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 dark:border-[#2B2926] dark:bg-[#1F1E1B]">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                      แนบสลิปการโอนเงิน (ตรวจสอบยอดและเวลาอัตโนมัติ)
                    </p>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400">
                      ใช้รูปสลิปเต็มใบจากแอปธนาคารที่มี QR มุมล่าง — ถ้ายอด/เวลาไม่ตรงระบบจะแจ้งทันที
                    </p>
                  </div>
                </div>

                <input
                  ref={slipInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    e.target.value = "";
                    void handleSlipSelect(f);
                  }}
                  className="hidden"
                />

                {!slipPreviewUrl ? (
                  <button
                    type="button"
                    onClick={() => slipInputRef.current?.click()}
                    className="mt-2.5 flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-[#D8D0C3] bg-[#FAF8F4] px-4 py-6 text-center transition hover:border-emerald-500 hover:bg-emerald-50/40 dark:border-[#3A3732] dark:bg-[#252320] dark:hover:border-emerald-600"
                  >
                    <ImagePlus className="h-7 w-7 text-stone-400 dark:text-stone-500" />
                    <span className="text-xs font-medium text-[#181715] dark:text-stone-100">
                      กดเพื่อเลือกรูปสลิปโอนเงิน
                    </span>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400">
                      ระบบจะตรวจสอบยอด ฿{createdOrder.grandTotal.toLocaleString()}, เวลาโอน, ชื่อร้าน และ QR อัตโนมัติ
                    </span>
                  </button>
                ) : (
                  <div
                    className={`mt-2.5 rounded-2xl border p-2.5 ${
                      inspectingSlip
                        ? "border-sky-200 bg-sky-50/60 dark:border-sky-800/60 dark:bg-sky-950/30"
                        : slipPassed
                        ? "border-emerald-300 bg-emerald-50/60 dark:border-emerald-800/70 dark:bg-emerald-950/35"
                        : "border-rose-300 bg-rose-50/60 dark:border-rose-800/70 dark:bg-rose-950/35"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <img
                        src={slipPreviewUrl}
                        alt="ตัวอย่างสลิปที่แนบ"
                        className="h-20 w-16 shrink-0 rounded-xl border border-stone-200 object-cover dark:border-stone-700"
                      />
                      <div className="min-w-0 flex-1">
                        {inspectingSlip ? (
                          <>
                            <p className="flex items-center gap-1.5 text-xs font-semibold text-sky-900 dark:text-sky-200">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              <span>กำลังตรวจสอบสลิป...</span>
                            </p>
                            <p className="mt-0.5 text-[11px] text-sky-700 dark:text-sky-300">
                              กำลังเช็กยอด ฿{createdOrder.grandTotal.toLocaleString()}, เวลาโอน, ชื่อบัญชี และ QR
                            </p>
                          </>
                        ) : slipPassed ? (
                          <>
                            <p className="flex items-center gap-1 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                              <span>ตรวจสอบสลิปผ่านครบทุกข้อ!</span>
                            </p>
                            <div className="mt-1 space-y-0.5 text-[11px] text-emerald-900 dark:text-emerald-300">
                              {slipAiReport?.amountBaht != null && (
                                <p>
                                  ✅ ยอดโอนตรง:{" "}
                                  <strong>฿{slipAiReport.amountBaht.toLocaleString()}</strong>
                                </p>
                              )}
                              {slipAiReport?.transferDateRaw && (
                                <p>✅ เวลาโอน: {slipAiReport.transferDateRaw}</p>
                              )}
                              {slipAiReport?.recipientName && (
                                <p className="truncate">
                                  ✅ ผู้รับ: {slipAiReport.recipientName}
                                </p>
                              )}
                              {slipAiReport?.sendingBankName && (
                                <p className="truncate text-[10.5px] opacity-80">
                                  🏦 {slipAiReport.sendingBankName}
                                </p>
                              )}
                            </div>
                          </>
                        ) : (
                          <>
                            <p className="flex items-center gap-1 text-xs font-semibold text-rose-800 dark:text-rose-200">
                              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                              <span>ตรวจสอบสลิปไม่ผ่าน</span>
                            </p>
                            {slipAiReport && (
                              <div className="mt-1 space-y-0.5 text-[11px] text-rose-900 dark:text-rose-200">
                                <p>
                                  {slipAiReport.checks?.amountMatch ? "✅" : "❌"} ยอดบนสลิป:{" "}
                                  <strong>
                                    {slipAiReport.amountBaht != null
                                      ? `฿${slipAiReport.amountBaht.toLocaleString()}`
                                      : "อ่านไม่ชัด"}
                                  </strong>{" "}
                                  (ต้องโอน ฿{createdOrder.grandTotal.toLocaleString()})
                                </p>
                                {slipAiReport.transferDateRaw && (
                                  <p>
                                    {slipAiReport.checks?.timeValid ? "✅" : "❌"} เวลาโอน:{" "}
                                    {slipAiReport.transferDateRaw}
                                  </p>
                                )}
                                {slipAiReport.recipientName && (
                                  <p className="truncate">
                                    {slipAiReport.checks?.recipientMatch ? "✅" : "❌"} ผู้รับ:{" "}
                                    {slipAiReport.recipientName}
                                  </p>
                                )}
                              </div>
                            )}
                          </>
                        )}

                        {!inspectingSlip && (
                          <button
                            type="button"
                            onClick={() => slipInputRef.current?.click()}
                            className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-[#181715] ring-1 ring-stone-300 transition hover:bg-stone-100 dark:bg-[#22201D] dark:text-stone-100 dark:ring-stone-600"
                          >
                            <span>{slipPassed ? "เปลี่ยนรูปสลิป" : "แนบสลิปใหม่"}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {slipError && (
                  <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{slipError}</span>
                  </div>
                )}
              </div>

              {/* Mini Order Recap */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white px-3.5 py-2.5 text-[11px] text-stone-600 dark:border-[#2B2926] dark:bg-[#1F1E1B] dark:text-stone-300">
                <p className="font-medium text-[#181715] dark:text-stone-100">
                  ส่งถึง: {createdOrder.customer.name} ({createdOrder.customer.phone})
                </p>
                <p className="mt-0.5 line-clamp-2">{createdOrder.customer.address}</p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 border-t border-[#E6E0D5] bg-white px-4 py-3 dark:border-[#2B2926] dark:bg-[#171614]">
              <button
                type="button"
                disabled={submittingSlip || inspectingSlip || !slipFile || !slipPassed}
                onClick={handleSubmitSlip}
                className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {inspectingSlip ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>กำลังตรวจสอบสลิป...</span>
                  </>
                ) : submittingSlip ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>กำลังจองสินค้า & ส่งให้แอดมิน...</span>
                  </>
                ) : !slipFile ? (
                  <>
                    <ShieldCheck className="h-4 w-4" />
                    <span>กรุณาแนบสลิปเพื่อตรวจสอบก่อน</span>
                  </>
                ) : !slipPassed ? (
                  <>
                    <AlertCircle className="h-4 w-4" />
                    <span>สลิปไม่ผ่าน · กรุณาแนบสลิปใหม่</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4" />
                    <span>ยืนยันสั่งซื้อ & ส่งให้แอดมินตรวจ</span>
                  </>
                )}
              </button>
            </div>
          </>
        ) : step === "customer" ? (
          /* ==================== STEP: CUSTOMER CONTACT & ADDRESS ==================== */
          <form onSubmit={handleCreateWebOrder} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5 sm:px-5">
              {/* Compact Order Total Banner */}
              <div className="flex items-center justify-between rounded-2xl border border-[#E6E0D5] bg-white px-3.5 py-2.5 text-xs dark:border-[#2B2926] dark:bg-[#1F1E1B]">
                <div>
                  <span className="font-medium text-[#181715] dark:text-[#F5F2EB]">
                    สินค้า {items.length} ชิ้น + ส่งเหมา {FLAT_SHIPPING_FEE}฿
                  </span>
                  <p className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
                    {items.map((i) => i.code).join(", ")}
                  </p>
                </div>
                <span className="font-display text-base font-semibold text-emerald-700 dark:text-emerald-400">
                  ฿{summary.grandTotal.toLocaleString()}
                </span>
              </div>

              {/* Phone with Returning Customer Auto-Lookup */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 dark:border-[#2B2926] dark:bg-[#1F1E1B]">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  <Phone className="h-3.5 w-3.5 text-emerald-600" />
                  <span>เบอร์โทรศัพท์ (ลูกค้าเดิมกรอกเบอร์ขึ้นข้อมูลเลย) *</span>
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    value={phone}
                    onChange={(e) => setPhone(cleanThaiPhoneDigits(e.target.value))}
                    placeholder="0812345678"
                    maxLength={10}
                    className="w-full rounded-xl border border-[#D8D0C3] bg-[#FAF8F4] px-3 py-2.5 font-display text-sm font-medium tracking-wider text-[#181715] focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#252320] dark:text-stone-100"
                  />
                  <button
                    type="button"
                    disabled={lookingUpPhone || cleanThaiPhoneDigits(phone).length < 10}
                    onClick={() => void lookupCustomerByPhone(phone, false)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#D8D0C3] bg-[#FAF8F4] px-3 py-2.5 text-xs font-medium text-[#181715] transition hover:border-[#181715] disabled:opacity-50 dark:border-[#34312D] dark:bg-[#252320] dark:text-stone-100"
                  >
                    {lookingUpPhone ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    <span>ดึงข้อมูล</span>
                  </button>
                </div>

                {foundCustomerInfo && (
                  <div className="mt-2 flex items-center gap-1.5 rounded-xl bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      พบข้อมูลลูกค้าเดิม
                      {foundCustomerInfo.orderCount > 0
                        ? ` (เคยสั่ง ${foundCustomerInfo.orderCount} ครั้ง)`
                        : ""}{" "}
                      — กรอกชื่อและที่อยู่ให้แล้ว (แก้ไขได้)
                    </span>
                  </div>
                )}

                {!foundCustomerInfo && lookupStatusText && (
                  <p className="mt-1.5 text-[11px] text-stone-500 dark:text-stone-400">
                    {lookupStatusText}
                  </p>
                )}
              </div>

              {/* Name & Address */}
              <div className="space-y-3 rounded-2xl border border-[#E6E0D5] bg-white p-3.5 dark:border-[#2B2926] dark:bg-[#1F1E1B]">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                    <User className="h-3.5 w-3.5 text-stone-500" />
                    <span>ชื่อ-นามสกุล ผู้รับ *</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="เช่น สมชาย ใจดี"
                    className="mt-1 w-full rounded-xl border border-[#D8D0C3] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#252320] dark:text-stone-100"
                  />
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                    <MapPin className="h-3.5 w-3.5 text-stone-500" />
                    <span>ที่อยู่จัดส่งแบบละเอียด *</span>
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={customerAddress}
                    onChange={(e) => setCustomerAddress(e.target.value)}
                    placeholder="บ้านเลขที่ หมู่ ซอย ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด"
                    className="mt-1 w-full rounded-xl border border-[#D8D0C3] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#252320] dark:text-stone-100"
                  />
                </div>

                <div>
                  <label className="flex items-center justify-between text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                    <span>รหัสไปรษณีย์ (5 หลัก) *</span>
                    <span className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400">
                      บังคับกรอก
                    </span>
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    maxLength={5}
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value.replace(/\D/g, "").slice(0, 5))}
                    placeholder="เช่น 10310, 45130"
                    className="mt-1 w-full rounded-xl border border-[#D8D0C3] bg-[#FAF8F4] px-3 py-2 font-display text-sm font-medium tracking-widest text-[#181715] focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#252320] dark:text-stone-100"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600 dark:text-stone-400">
                      ชื่อ IG ของคุณ (ไม่บังคับ)
                    </label>
                    <input
                      type="text"
                      value={customerIg}
                      onChange={(e) => setCustomerIg(e.target.value)}
                      placeholder="@your_ig"
                      className="mt-1 w-full rounded-xl border border-[#D8D0C3] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#252320] dark:text-stone-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600 dark:text-stone-400">
                      หมายเหตุ (ไม่บังคับ)
                    </label>
                    <input
                      type="text"
                      value={customerNote}
                      onChange={(e) => setCustomerNote(e.target.value)}
                      placeholder="เช่น ฝากถุง / โทรก่อนส่ง"
                      className="mt-1 w-full rounded-xl border border-[#D8D0C3] bg-[#FAF8F4] px-3 py-2 text-xs text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#252320] dark:text-stone-100"
                    />
                  </div>
                </div>
              </div>

              {formError && (
                <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2 border-t border-[#E6E0D5] bg-white px-4 py-3 dark:border-[#2B2926] dark:bg-[#171614]">
              <button
                type="submit"
                disabled={creatingOrder || !summary.canWebPay}
                className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {creatingOrder ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>กำลังเช็กสต็อกสด & สร้าง QR...</span>
                  </>
                ) : (
                  <>
                    <QrCode className="h-4 w-4" />
                    <span>สร้าง QR โอนเงิน ฿{summary.grandTotal.toLocaleString()}</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </form>
        ) : (
          /* ==================== STEP: CART REVIEW + 2 PAYMENT OPTIONS ==================== */
          <>
            <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5 sm:px-5">
              {expiredNotice && (
                <div className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0 flex-1">
                    <p>{expiredNotice}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpiredNotice(null)}
                    aria-label="ปิดแจ้งเตือน"
                    className="rounded-lg p-0.5 opacity-70 hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              {items.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium text-stone-700 dark:text-stone-300">
                    ยังไม่มีสินค้าในตะกร้า
                  </p>
                  <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                    กดปุ่ม + ใส่ตะกร้าที่สินค้าที่ชอบ แล้วค่อยเลือกจ่ายผ่าน IG หรือจ่ายเลยผ่านเว็บได้เลย
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    {items.map((item, idx) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-3 rounded-2xl border border-[#E6E0D5] bg-white p-2.5 shadow-2xs dark:border-[#2B2926] dark:bg-[#1F1E1B]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenProduct(item);
                          }}
                          className="relative h-16 w-12 shrink-0 overflow-hidden rounded-xl bg-[#E5E3DE] dark:bg-[#2A2824]"
                        >
                          <img
                            src={getThumbUrl(item.imageUrl, 360, item.igPostId)}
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
                            className="h-full w-full object-cover"
                          />
                          <span className="absolute top-0.5 left-0.5 rounded bg-black/70 px-1 text-[9px] font-medium text-white">
                            {idx + 1}
                          </span>
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-[#F4F1EB] px-1.5 py-0.5 font-display text-[10px] font-semibold text-[#233754] dark:bg-[#2B2926] dark:text-[#D5C5B2]">
                              {item.code}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] text-stone-500 dark:text-stone-400">
                              <span
                                className="h-2 w-2 rounded-full border border-stone-300 dark:border-stone-600"
                                style={{ backgroundColor: item.colorHex }}
                              />
                              สี{item.color}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenProduct(item);
                            }}
                            className="mt-0.5 block w-full truncate text-left text-xs font-medium text-[#181715] hover:underline dark:text-[#F5F2EB]"
                          >
                            {item.title}
                          </button>

                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <span className="truncate text-[11px] text-stone-500 dark:text-stone-400">
                              {item.size}
                            </span>
                            <span className="shrink-0 font-display text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                              {item.price ? `฿${item.price.toLocaleString()}` : "DM"}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-col items-center gap-1">
                          <a
                            href={item.igPermalink}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="ดูโพสต์บน IG"
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FAF8F4] text-stone-600 ring-1 ring-[#E6E0D5] hover:text-[#181715] dark:bg-[#272522] dark:text-stone-300 dark:ring-[#34312D]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => onRemoveItem(item.id)}
                            title="นำออกจากตะกร้า"
                            aria-label={`ลบ ${item.code} ออกจากตะกร้า`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-50 text-rose-600 transition hover:bg-rose-600 hover:text-white dark:bg-rose-950/50 dark:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Subtotal Box */}
                  <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 text-xs dark:border-[#2B2926] dark:bg-[#1F1E1B]">
                    <div className="flex items-center justify-between text-stone-600 dark:text-stone-400">
                      <span>ราคาสินค้า ({items.length} ชิ้น)</span>
                      <span className="font-medium text-[#181715] dark:text-stone-100">
                        {summary.subtotal > 0
                          ? `฿${summary.subtotal.toLocaleString()}`
                          : "สอบถามทาง DM"}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-stone-600 dark:text-stone-400">
                      <span>ค่าส่งเหมาเอกชน (ไม่จำกัดชิ้น)</span>
                      <span className="font-semibold text-[#181715] dark:text-stone-100">
                        +{FLAT_SHIPPING_FEE}฿
                      </span>
                    </div>
                    {summary.grandTotal > 0 && (
                      <div className="mt-2 flex items-center justify-between border-t border-[#EFECE5] pt-2 text-sm font-semibold text-[#181715] dark:border-[#2E2C28] dark:text-[#F5F2EB]">
                        <span>ยอดรวมสุทธิ</span>
                        <span className="font-display text-base">
                          ฿{summary.grandTotal.toLocaleString()}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* 2-Option Payment Selector */}
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold text-stone-600 dark:text-stone-400">
                      เลือกวิธีสั่งซื้อ / ชำระเงิน
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setCheckoutMode("web")}
                        className={`relative flex flex-col items-start rounded-2xl border-2 p-3 text-left transition ${
                          checkoutMode === "web"
                            ? "border-emerald-600 bg-emerald-50/70 shadow-xs dark:border-emerald-500 dark:bg-emerald-950/40"
                            : "border-[#E6E0D5] bg-white hover:border-stone-400 dark:border-[#2E2C28] dark:bg-[#1F1E1B]"
                        }`}
                      >
                        <span className="absolute top-2 right-2 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                          เร็วสุด
                        </span>
                        <span
                          className={`flex h-7 w-7 items-center justify-center rounded-xl ${
                            checkoutMode === "web"
                              ? "bg-emerald-600 text-white"
                              : "bg-stone-100 text-stone-700 dark:bg-[#2C2A26] dark:text-stone-300"
                          }`}
                        >
                          <QrCode className="h-4 w-4" />
                        </span>
                        <p className="mt-2 text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                          จ่ายเลยผ่านเว็บ
                        </p>
                        <p className="mt-0.5 text-[10.5px] leading-snug text-stone-500 dark:text-stone-400">
                          สแกน QR ถุงเงิน + แนบสลิป ล็อกสินค้าทันที
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setCheckoutMode("ig")}
                        className={`relative flex flex-col items-start rounded-2xl border-2 p-3 text-left transition ${
                          checkoutMode === "ig"
                            ? "border-[#E1306C] bg-pink-50/60 shadow-xs dark:border-pink-500 dark:bg-pink-950/30"
                            : "border-[#E6E0D5] bg-white hover:border-stone-400 dark:border-[#2E2C28] dark:bg-[#1F1E1B]"
                        }`}
                      >
                        <span
                          className={`flex h-7 w-7 items-center justify-center rounded-xl ${
                            checkoutMode === "ig"
                              ? "bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] text-white"
                              : "bg-stone-100 text-stone-700 dark:bg-[#2C2A26] dark:text-stone-300"
                          }`}
                        >
                          <MessageCircle className="h-4 w-4" />
                        </span>
                        <p className="mt-2 text-xs font-semibold text-[#181715] dark:text-[#F5F2EB]">
                          จ่ายผ่านแอดมิน IG
                        </p>
                        <p className="mt-0.5 text-[10.5px] leading-snug text-stone-500 dark:text-stone-400">
                          ส่งรายการทั้งหมดเข้าแชท @{igUsername}
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* Mode-Specific Details */}
                  {checkoutMode === "web" ? (
                    <div className="rounded-2xl border border-emerald-200/80 bg-white p-3 text-xs dark:border-emerald-900/50 dark:bg-[#1F1E1B]">
                      {summary.unpricedCount > 0 ? (
                        <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                          <p>
                            มีสินค้า {summary.unpricedCount} ชิ้นที่ไม่ได้ระบุราคาในโพสต์
                            กรุณาลบออกก่อนจ่ายผ่านเว็บ หรือสลับไปเลือก{" "}
                            <strong>จ่ายผ่านแอดมิน IG</strong> แทนครับ
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-1 text-[11px] text-stone-600 dark:text-stone-300">
                          <p className="font-medium text-emerald-800 dark:text-emerald-300">
                            ขั้นตอนจ่ายผ่านเว็บ (ไม่เกิน 1 นาที):
                          </p>
                          <p>1. กรอกเบอร์โทร + ชื่อ + ที่อยู่ (รอบหน้ากรอกแค่เบอร์จะขึ้นอัตโนมัติ)</p>
                          <p>2. สแกน QR ถุงเงินยอดตรง ฿{summary.grandTotal.toLocaleString()} แล้วแนบสลิป</p>
                          <p>3. ระบบตรวจสลิป ล็อกสินค้าทันที และส่งออเดอร์ให้ร้านเตรียมจัดส่ง</p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-stone-200/80 bg-white p-3 dark:border-[#2E2C28] dark:bg-[#1F1E1B]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-medium text-stone-500 dark:text-stone-400">
                          {readyRef
                            ? `พร้อมส่งเข้าแชท IG อัตโนมัติ (${readyRef}) + คัดลอกสำรอง`
                            : "ข้อความพร้อมลิงก์ทุกชิ้น (คัดลอกอัตโนมัติเมื่อกดไปแชท IG)"}
                        </span>
                        <button
                          type="button"
                          onClick={handleCopyOnly}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#181715] hover:underline dark:text-stone-200"
                        >
                          {copied ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                              <span className="text-emerald-600 dark:text-emerald-400">
                                คัดลอกแล้ว
                              </span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>คัดลอก</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-all font-sans text-[11px] leading-relaxed text-stone-700 dark:text-stone-300">
                        {orderMessage}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Footer CTA */}
            {items.length > 0 && (
              <div className="flex shrink-0 items-center gap-2 border-t border-[#E6E0D5] bg-white px-4 py-3 dark:border-[#2B2926] dark:bg-[#171614]">
                {checkoutMode === "web" ? (
                  <button
                    type="button"
                    disabled={!summary.canWebPay}
                    onClick={() => {
                      setFormError(null);
                      setStep("customer");
                    }}
                    className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <QrCode className="h-4 w-4" />
                    <span>
                      กรอกที่อยู่ & สแกนจ่ายเลย (฿{summary.grandTotal.toLocaleString()})
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleCopyOnly}
                      className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-[#D8D0C3] bg-[#FAF8F4] px-3.5 py-3 text-xs font-medium text-[#181715] transition hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
                    >
                      {copied ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                      <span>{copied ? "คัดลอกแล้ว" : "ก๊อปลิงก์"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleOrderAllOnIg}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-4 py-3 text-xs font-semibold text-white shadow-sm transition hover:brightness-105 sm:text-sm"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span>ส่งรายการเข้าแชท IG ({items.length} ชิ้น)</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
