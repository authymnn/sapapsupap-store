"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  Database,
  DownloadCloud,
  ExternalLink,
  Instagram,
  Loader2,
  MapPin,
  PackageCheck,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import type { CustomerProfile, WebOrderRecord } from "@/lib/web-orders";

interface BackendStatus {
  kind: "supabase" | "vercel-blob" | "local";
  label: string;
  hasTelegram: boolean;
  hasBankSlipApi: boolean;
  bankSlipProvider: "easyslip" | "slipok" | null;
  hasAiVision?: boolean;
  aiVisionProvider?: string | null;
}

const ORDER_STATUS_META: Record<
  WebOrderRecord["status"],
  { label: string; className: string }
> = {
  pending_payment: {
    label: "รอแนบสลิป",
    className: "bg-stone-100 text-stone-700 border-stone-200",
  },
  paid_pending_review: {
    label: "แนบสลิปแล้ว · รอเช็กยอด",
    className: "bg-amber-50 text-amber-900 border-amber-200",
  },
  paid_verified: {
    label: "ตรวจสลิปตรงยอดแล้ว",
    className: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  confirmed: {
    label: "ยืนยัน SOLD แล้ว",
    className: "bg-emerald-600 text-white border-emerald-600",
  },
  cancelled: {
    label: "ยกเลิก · คืนสต็อกแล้ว",
    className: "bg-rose-50 text-rose-700 border-rose-200",
  },
};

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: "Asia/Bangkok",
      day: "numeric",
      month: "short",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminOrdersPanel() {
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<"orders" | "customers">("orders");
  const [orders, setOrders] = useState<WebOrderRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [totalCustomers, setTotalCustomers] = useState<number>(0);
  const [backend, setBackend] = useState<BackendStatus | null>(null);
  const [query, setQuery] = useState("");
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [testingTg, setTestingTg] = useState(false);
  const [importingIg, setImportingIg] = useState(false);
  const [importCursor, setImportCursor] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/orders", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setOrders(Array.isArray(data.orders) ? data.orders : []);
        const custList = Array.isArray(data.customers) ? data.customers : [];
        setCustomers(custList);
        setTotalCustomers(
          typeof data.totalCustomers === "number" ? data.totalCustomers : custList.length
        );
        setBackend(data.backend ?? null);
      } else {
        setFeedback({ type: "err", text: data?.error || "โหลดรายการออเดอร์ไม่สำเร็จ" });
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleOrderAction = async (
    orderId: string,
    action: "confirm_sold" | "cancel_release"
  ) => {
    setBusyOrderId(orderId);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, action }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "อัปเดตสถานะไม่สำเร็จ" });
        return;
      }
      setOrders((prev) => prev.map((o) => (o.orderId === orderId ? data.order : o)));
      const deletedCount = typeof data.igBotDeletedCount === "number" ? data.igBotDeletedCount : 0;
      const soldCodes: string[] = Array.isArray(data.igBotSoldPostedCodes)
        ? data.igBotSoldPostedCodes
        : [];
      const igErrors: Array<{ code: string; error: string }> = Array.isArray(data.igBotErrors)
        ? data.igBotErrors
        : [];

      if (action === "confirm_sold") {
        const parts = [`ยืนยันออเดอร์ #${orderId} ล็อกสินค้า SOLD บนหน้าเว็บแล้ว`];
        if (deletedCount > 0) parts.push(`ลบเม้นต์ติดจองบน IG ${deletedCount} รายการ`);
        if (soldCodes.length > 0) parts.push(`เม้นต์ 🤖 ❌SOLD❌ บน IG (${soldCodes.join(", ")}) แล้ว`);
        if (igErrors.length > 0) parts.push(`(หมายเหตุ IG: ${igErrors[0].error})`);
        setFeedback({ type: "ok", text: parts.join(" · ") });
      } else {
        const parts = [`ยกเลิกออเดอร์ #${orderId} และคืนสินค้ากลับเป็นพร้อมส่งแล้ว`];
        if (deletedCount > 0) {
          parts.push(`ลบเม้นต์ 🤖 บนโพสต์ IG ออกให้แล้ว (${deletedCount} รายการ)`);
        } else if (typeof data.igBotAlreadyGoneCount === "number" && data.igBotAlreadyGoneCount > 0) {
          parts.push("เม้นต์ 🤖 บน IG ถูกลบออกไปแล้วก่อนหน้านี้");
        }
        if (igErrors.length > 0) parts.push(`(หมายเหตุ IG: ${igErrors[0].error})`);
        setFeedback({ type: "ok", text: parts.join(" · ") });
      }
    } catch {
      setFeedback({ type: "err", text: "เกิดข้อผิดพลาดในการเชื่อมต่อ" });
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleImportFromIg = async (continueFromCursor = false) => {
    setImportingIg(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/import-ig-customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          maxPages: 12,
          nextCursor: continueFromCursor ? importCursor : null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({
          type: "err",
          text: data?.error || "ดึงข้อมูลลูกค้าจากแชท IG ไม่สำเร็จ",
        });
        return;
      }
      const r = data.result;
      setImportCursor(r.hasMore ? r.nextCursor : null);
      setFeedback({
        type: "ok",
        text: `สแกนแชท IG ${r.conversationsScanned} ห้อง (${r.pagesScanned} หน้า) → พบและบันทึก/อัปเดตลูกค้า ${r.customersImported} รายลง Supabase แล้ว!${
          r.hasMore ? " (กดปุ่ม 'ดึงแชทเก่าต่อ' เพื่อดึงชุดถัดไป)" : " (ดึงครบทั้งหมดแล้ว)"
        }`,
      });
      setSubTab("customers");
      await loadData();
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อระบบดึงแชท IG ไม่สำเร็จ" });
    } finally {
      setImportingIg(false);
    }
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const buildOrderPackingText = (order: WebOrderRecord) => {
    const postal = order.customer.postalCode?.trim() || "";
    const addr = postal
      ? `${order.customer.address.replace(new RegExp(`\\s*${postal}\\.?\\s*$`), "").trim()} ${postal}.`
      : `${order.customer.address.trim()}.`;
    const codes = order.items.map((i) => i.code).join(", ");
    return `${order.customer.name.trim()}\n${addr}  ${order.customer.phone}\n\n${codes}`;
  };

  const handleTestTelegram = async () => {
    setTestingTg(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "test_telegram" }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFeedback({ type: "err", text: data?.error || "ส่งข้อความทดสอบ Telegram ไม่สำเร็จ" });
      } else {
        setFeedback({
          type: "ok",
          text: data.message || "ส่งข้อความทดสอบเข้ากลุ่ม Telegram สำเร็จแล้ว!",
        });
      }
    } catch {
      setFeedback({ type: "err", text: "เชื่อมต่อ Telegram ไม่สำเร็จ" });
    } finally {
      setTestingTg(false);
    }
  };

  const filteredOrders = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter((o) => {
      const hay = [
        o.orderId,
        o.customer.name,
        o.customer.phone,
        o.customer.address,
        o.customer.igHandle || "",
        o.slip?.transRef || "",
        ...o.items.map((i) => `${i.code} ${i.title}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [orders, query]);

  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      const hay = `${c.phone} ${c.name} ${c.address} ${c.igHandle || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [customers, query]);

  return (
    <section className="mt-5 space-y-4">
      {/* System Status & Controls Card */}
      <div className="rounded-3xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-extrabold text-[#181715]">
              ออเดอร์จ่ายผ่านเว็บ (QR ถุงเงิน) & ฐานข้อมูลลูกค้า
            </h2>
            <p className="mt-0.5 text-xs text-stone-500">
              ดูรายละเอียดคำสั่งซื้อ ยืนยัน SOLD หรือยกเลิกคืนสต็อก รวมถึงดูประวัติลูกค้าที่บันทึกด้วยเบอร์โทร
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleImportFromIg(false)}
              disabled={importingIg}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:brightness-105 disabled:opacity-50"
            >
              {importingIg ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <DownloadCloud className="h-3.5 w-3.5" />
              )}
              <span>{importingIg ? "กำลังสแกนแชท IG..." : "ดึงลูกค้าจากแชท IG"}</span>
            </button>
            {importCursor && (
              <button
                type="button"
                onClick={() => void handleImportFromIg(true)}
                disabled={importingIg}
                className="inline-flex items-center gap-1.5 rounded-2xl border border-pink-300 bg-pink-50 px-3.5 py-2 text-xs font-bold text-pink-800 transition hover:bg-pink-100 disabled:opacity-50"
              >
                <Instagram className="h-3.5 w-3.5" />
                <span>ดึงแชทเก่าต่อ</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleTestTelegram}
              disabled={testingTg}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-sky-700 disabled:opacity-50"
            >
              {testingTg ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>ทดสอบแจ้งเตือน Telegram</span>
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-[#DFD8CC] bg-[#FAF8F4] px-3.5 py-2 text-xs font-bold text-[#181715] transition hover:border-[#181715]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>รีเฟรช</span>
            </button>
          </div>
        </div>

        {/* Status Chips */}
        {backend && (
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-emerald-800">
              <Database className="h-3.5 w-3.5" />
              <span>ฐานข้อมูล: {backend.label}</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 ${
                backend.hasTelegram
                  ? "border-sky-200 bg-sky-50 text-sky-800"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              <Send className="h-3.5 w-3.5" />
              <span>
                Telegram: {backend.hasTelegram ? "เชื่อมต่อกลุ่ม สภาพสุภาพ สโตร์ แล้ว" : "ยังไม่ตั้งค่า"}
              </span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 ${
                backend.hasBankSlipApi || backend.hasAiVision
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-200 bg-amber-50 text-amber-900"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>
                ตรวจสลิป:{" "}
                {backend.hasBankSlipApi
                  ? `เช็กยอดผ่าน ${backend.bankSlipProvider?.toUpperCase()} + AI`
                  : backend.hasAiVision
                  ? `AI อ่านยอด+เวลา+ชื่อบัญชี (${backend.aiVisionProvider}) + Mini-QR กันซ้ำ`
                  : "ตรวจ Mini-QR ธนาคาร + กันสลิปซ้ำ"}
              </span>
            </span>
          </div>
        )}

        {feedback && (
          <div
            className={`mt-3 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Sub-tabs & Search */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab("orders")}
            className={`inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-bold transition ${
              subTab === "orders"
                ? "bg-[#181715] text-white"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50"
            }`}
          >
            <PackageCheck className="h-4 w-4" />
            <span>ออเดอร์เว็บ ({orders.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("customers")}
            className={`inline-flex items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-bold transition ${
              subTab === "customers"
                ? "bg-[#181715] text-white"
                : "bg-white text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-50"
            }`}
          >
            <Users className="h-4 w-4" />
            <span>ฐานข้อมูลลูกค้า ({totalCustomers || customers.length})</span>
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ค้นหาเบอร์โทร, ชื่อ, รหัสออเดอร์, L239..."
            className="w-full rounded-2xl border border-[#DFD8CC] bg-white py-2 pr-3 pl-8 text-xs text-[#181715] focus:border-[#181715] focus:outline-none"
          />
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-3xl border border-[#E6E0D5] bg-white py-14 text-xs font-semibold text-stone-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          กำลังโหลดข้อมูลออเดอร์และลูกค้า...
        </div>
      ) : subTab === "orders" ? (
        filteredOrders.length === 0 ? (
          <div className="rounded-3xl border border-[#E6E0D5] bg-white py-14 text-center">
            <p className="text-sm font-bold text-stone-700">ยังไม่มีออเดอร์จ่ายผ่านเว็บ</p>
            <p className="mt-1 text-xs text-stone-500">
              เมื่อลูกค้ากด &quot;จ่ายเลยผ่านเว็บ&quot; จากตะกร้าสินค้า รายการจะเข้ามาแสดงที่นี่และแจ้งเข้ากลุ่ม Telegram ทันที
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredOrders.map((order) => {
              const statusMeta = ORDER_STATUS_META[order.status];
              const isBusy = busyOrderId === order.orderId;
              return (
                <div
                  key={order.orderId}
                  className="rounded-3xl border border-[#E6E0D5] bg-white p-4 shadow-2xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#F2EDE4] pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-sm font-black text-[#181715]">
                          #{order.orderId}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                        {order.telegramNotifiedAt && (
                          <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                            ส่ง Telegram แล้ว
                          </span>
                        )}
                        {order.slip?.igBotSoldComments && order.slip.igBotSoldComments.length > 0 ? (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            🤖 เม้นต์ SOLD บน IG แล้ว
                          </span>
                        ) : order.slip?.igBotComments &&
                          order.slip.igBotComments.length > 0 &&
                          !order.slip.igBotCommentsDeletedAt ? (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            🤖 เม้นต์ติดจองบน IG แล้ว
                          </span>
                        ) : order.status === "cancelled" && order.slip?.igBotCommentsDeletedAt ? (
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-bold text-stone-600">
                            ลบเม้นต์ 🤖 บน IG แล้ว
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-[11px] text-stone-500">
                        สั่งเมื่อ {formatDateTime(order.createdAt)}
                        {order.slip
                          ? ` · สลิป ${order.slip.sendingBankName} (Ref: ${order.slip.transRef})`
                          : ""}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-display text-lg font-black text-emerald-700">
                        ฿{order.grandTotal.toLocaleString()}
                      </p>
                      <p className="text-[10.5px] text-stone-500">
                        สินค้า ฿{order.subtotal.toLocaleString()} + ส่ง ฿{order.shippingFee}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    {/* Customer Block */}
                    <div className="rounded-2xl bg-[#FAF8F4] p-3 text-xs">
                      <p className="font-extrabold text-[#181715]">
                        👤 {order.customer.name}
                      </p>
                      <p className="mt-1 flex items-center gap-1.5 font-mono text-[11.5px] font-bold text-emerald-800">
                        <Phone className="h-3.5 w-3.5" />
                        {order.customer.phone}
                        {order.customer.igHandle ? ` · @${order.customer.igHandle}` : ""}
                      </p>
                      <p className="mt-1 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-stone-600">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                        <span>{order.customer.address}</span>
                      </p>
                      {order.customer.note && (
                        <p className="mt-1.5 rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900">
                          หมายเหตุ: {order.customer.note}
                        </p>
                      )}
                    </div>

                    {/* Items Block */}
                    <div className="rounded-2xl bg-[#FAF8F4] p-3 text-xs">
                      <p className="font-extrabold text-[#181715]">
                        🛍️ สินค้าที่สั่ง ({order.items.length} ชิ้น)
                      </p>
                      <ul className="mt-1.5 space-y-1.5">
                        {order.items.map((it) => (
                          <li
                            key={it.id}
                            className="flex items-center justify-between gap-2 text-[11.5px]"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="font-bold text-[#233754]">[{it.code}]</span>{" "}
                              <span className="text-stone-700">{it.title}</span>
                              <span className="ml-1 text-stone-500">({it.size})</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="font-display font-bold text-[#181715]">
                                ฿{it.price.toLocaleString()}
                              </span>
                              <a
                                href={it.igPermalink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-pink-600 hover:underline"
                                title="เปิดโพสต์ IG"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Admin Order Actions */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(`lbl_${order.orderId}`, buildOrderPackingText(order))
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-2 text-xs font-bold text-[#181715] transition hover:border-[#181715]"
                    >
                      {copiedId === `lbl_${order.orderId}` ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span className="text-emerald-700">ก๊อปป้ายจ่าหน้าแล้ว!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>ก๊อปป้ายจ่าหน้า (แบบร้าน)</span>
                        </>
                      )}
                    </button>

                    {order.status !== "cancelled" ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {order.status !== "confirmed" && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleOrderAction(order.orderId, "confirm_sold")}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>ยืนยันรับเงินแล้ว · ล็อก SOLD</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOrderAction(order.orderId, "cancel_release")}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-600 hover:text-white disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          <span>ยกเลิก & คืนสต็อกว่าง</span>
                        </button>
                      </div>
                    ) : order.slip?.igBotComments &&
                      order.slip.igBotComments.length > 0 &&
                      !order.slip.igBotCommentsDeletedAt ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleOrderAction(order.orderId, "cancel_release")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        <span>ลบเม้นต์ 🤖 ค้างบน IG</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : filteredCustomers.length === 0 ? (
        <div className="rounded-3xl border border-[#E6E0D5] bg-white py-14 text-center">
          <p className="text-sm font-bold text-stone-700">ยังไม่มีข้อมูลลูกค้าที่บันทึกไว้</p>
          <p className="mt-1 text-xs text-stone-500">
            กดปุ่ม &quot;ดึงลูกค้าจากแชท IG&quot; ด้านบนเพื่อนำเข้าลูกค้าเก่าจากแชท หรือบันทึกอัตโนมัติเมื่อลูกค้าสั่งผ่านเว็บ
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredCustomers.map((c) => {
            const addrFull = `${c.address}${c.postalCode ? ` ${c.postalCode}.` : ""}`;
            const copyAddr = `${c.name}\n${addrFull}  ${c.phone}`;
            return (
              <div
                key={c.phone}
                className="rounded-2xl border border-[#E6E0D5] bg-white p-4 text-xs shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-extrabold text-[#181715]">{c.name}</p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          c.source === "ig_dm"
                            ? "bg-pink-50 text-pink-700"
                            : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {c.source === "ig_dm" ? "แชท IG" : "หน้าเว็บ"}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-xs font-bold text-emerald-700">
                      {c.phone}
                      {c.igHandle ? ` · @${c.igHandle}` : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="inline-block rounded-full bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-extrabold text-[#181715] ring-1 ring-[#E6E0D5]">
                      {c.orderCount} ครั้ง · {c.itemCount ?? c.orderCount} ตัว
                    </span>
                  </div>
                </div>
                <p className="mt-2 leading-relaxed text-stone-600">{addrFull}</p>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-stone-400">
                    อัปเดตล่าสุด {formatDateTime(c.updatedAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(`cust_${c.phone}`, copyAddr)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-bold text-stone-700 ring-1 ring-[#E6E0D5] hover:bg-stone-100"
                  >
                    {copiedId === `cust_${c.phone}` ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        <span className="text-emerald-700">คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>ก๊อปที่อยู่</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
