"use client";

import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  ImageOff,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Receipt,
  Send,
  ShieldCheck,
  X,
  XCircle,
  ZoomIn,
} from "lucide-react";
import { getThumbUrl } from "@/lib/image-url";
import type { WebOrderRecord } from "@/lib/web-orders";

interface OrderDetailSlipModalProps {
  order: WebOrderRecord;
  statusLabel: string;
  statusClassName: string;
  packingText: string;
  isBusy: boolean;
  isSendingTg: boolean;
  onClose: () => void;
  onCopyLabel: () => void;
  copiedLabel: boolean;
  onSendTg: () => void;
  onAction: (action: "confirm_sold" | "cancel_release" | "resend_ig_dm") => void;
}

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

export function OrderDetailSlipModal({
  order,
  statusLabel,
  statusClassName,
  packingText,
  isBusy,
  isSendingTg,
  onClose,
  onCopyLabel,
  copiedLabel,
  onSendTg,
  onAction,
}: OrderDetailSlipModalProps) {
  const [imgState, setImgState] = useState<"loading" | "loaded" | "missing">(
    order.status === "pending_payment" && !order.slip ? "missing" : "loading"
  );
  const [zoomed, setZoomed] = useState(false);
  const [remainingSec, setRemainingSec] = useState<number>(0);

  const slipImgSrc = `/api/admin/orders/slip?orderId=${encodeURIComponent(order.orderId)}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (zoomed) setZoomed(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomed, onClose]);

  useEffect(() => {
    if (order.status !== "pending_payment") {
      setRemainingSec(0);
      return;
    }
    const expiresMs = new Date(order.createdAt).getTime() + 10 * 60 * 1000;
    const tick = () => {
      setRemainingSec(Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [order.status, order.createdAt]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl dark:border dark:border-[#2C2A26] dark:bg-[#191816]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[#ECE6DC] px-4 py-3.5 sm:px-5 dark:border-[#2C2A26]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Receipt className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-display text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                ออเดอร์ #{order.orderId}
              </h3>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${statusClassName}`}
              >
                {statusLabel}
              </span>
              {order.status === "pending_payment" && remainingSec > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-sky-900 dark:bg-sky-950/60 dark:text-sky-200">
                  <Clock className="h-3 w-3" />
                  {String(Math.floor(remainingSec / 60)).padStart(2, "0")}:
                  {String(remainingSec % 60).padStart(2, "0")}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
              สั่งเมื่อ {formatDateTime(order.createdAt)} · ยอดโอนสุทธิ{" "}
              <strong className="font-display text-emerald-700 dark:text-emerald-400">
                ฿{order.grandTotal.toLocaleString()}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="rounded-xl p-1.5 text-stone-500 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-[#24221F]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body: Responsive 2-column (Slip Left + Order Details Right) */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            {/* Left: Slip Image + Verification Breakdown */}
            <div className="space-y-3 md:col-span-5">
              <div className="overflow-hidden rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] dark:border-[#2C2A26] dark:bg-[#141311]">
                <div className="flex items-center justify-between border-b border-[#ECE6DC] px-3 py-2 text-[11px] font-semibold text-[#181715] dark:border-[#282623] dark:text-stone-200">
                  <span>รูปสลิปการโอนเงิน</span>
                  {imgState === "loaded" && (
                    <button
                      type="button"
                      onClick={() => setZoomed(true)}
                      className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-0.5 text-[10.5px] font-medium text-stone-700 ring-1 ring-[#DFD8CC] hover:text-[#181715] dark:bg-[#22201D] dark:text-stone-200 dark:ring-[#34312D]"
                    >
                      <ZoomIn className="h-3 w-3" />
                      <span>ขยายเต็มจอ</span>
                    </button>
                  )}
                </div>

                <div className="relative flex min-h-[220px] items-center justify-center p-2.5">
                  {order.status === "pending_payment" && !order.slip ? (
                    <div className="py-8 text-center text-xs text-stone-500 dark:text-stone-400">
                      <Clock className="mx-auto mb-2 h-8 w-8 text-sky-500" />
                      <p className="font-medium text-[#181715] dark:text-stone-200">
                        ลูกค้ากำลังอยู่ในขั้นตอนรอโอน
                      </p>
                      <p className="mt-1 text-[11px]">
                        ยังไม่ได้แนบสลิป (ล็อกสินค้าบนเว็บไว้ 10 นาที)
                      </p>
                    </div>
                  ) : imgState === "missing" ? (
                    <div className="py-8 text-center text-xs text-stone-500 dark:text-stone-400">
                      <ImageOff className="mx-auto mb-2 h-7 w-7 opacity-60" />
                      <p className="font-medium text-stone-700 dark:text-stone-300">
                        ไม่พบรูปสลิปในฐานข้อมูล
                      </p>
                      <p className="mt-1 px-2 text-[11px]">
                        (ออเดอร์เก่าก่อนเปิดเก็บรูปสลิป สามารถดูรูปสลิปเดิมในกลุ่ม Telegram ได้ครับ)
                      </p>
                    </div>
                  ) : (
                    <>
                      {imgState === "loading" && (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <Loader2 className="h-5 w-5 animate-spin text-stone-400" />
                        </div>
                      )}
                      <img
                        src={slipImgSrc}
                        alt={`สลิปออเดอร์ ${order.orderId}`}
                        onLoad={() => setImgState("loaded")}
                        onError={() => setImgState("missing")}
                        onClick={() => imgState === "loaded" && setZoomed(true)}
                        className={`max-h-[360px] w-full cursor-zoom-in rounded-xl object-contain transition-opacity ${
                          imgState === "loaded" ? "opacity-100" : "opacity-0"
                        }`}
                      />
                    </>
                  )}
                </div>
              </div>

              {/* Slip Metadata */}
              {order.slip && (
                <div className="space-y-1.5 rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-3 text-[11.5px] dark:border-emerald-800/60 dark:bg-emerald-950/30">
                  <p className="flex items-center gap-1.5 font-semibold text-emerald-900 dark:text-emerald-200">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>ข้อมูลการตรวจสลิป</span>
                  </p>
                  <div className="space-y-1 text-stone-700 dark:text-stone-300">
                    <p>
                      ธนาคาร: <strong>{order.slip.sendingBankName}</strong>
                    </p>
                    {order.slip.verifiedAmount != null && (
                      <p>
                        ยอดบนสลิป:{" "}
                        <strong className="font-display text-emerald-700 dark:text-emerald-400">
                          ฿{order.slip.verifiedAmount.toLocaleString()}
                        </strong>
                      </p>
                    )}
                    {order.slip.slipDate && (
                      <p>
                        เวลาโอน: <strong>{order.slip.slipDate}</strong>
                      </p>
                    )}
                    {order.slip.aiSenderName && (
                      <p>
                        ผู้โอน: <strong>{order.slip.aiSenderName}</strong>
                      </p>
                    )}
                    {order.slip.receiverName && (
                      <p>
                        บัญชีรับ: <strong>{order.slip.receiverName}</strong>
                      </p>
                    )}
                    <p className="break-all font-mono text-[10.5px] text-stone-500 dark:text-stone-400">
                      Ref: {order.slip.transRef}
                    </p>
                    {order.slip.aiSummaryTh && (
                      <p className="rounded-lg bg-white/80 px-2 py-1 text-[10.5px] text-stone-600 dark:bg-[#191816]/80 dark:text-stone-300">
                        {order.slip.aiSummaryTh}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Customer, Items, Totals */}
            <div className="space-y-3 md:col-span-7">
              {/* Customer Info */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3.5 text-xs dark:border-[#2C2A26] dark:bg-[#22201D]">
                <p className="text-[10.5px] font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400">
                  ข้อมูลผู้รับ / จัดส่ง
                </p>
                <p className="mt-1 text-sm font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  {order.customer.name}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3 w-3" />
                    {order.customer.phone}
                  </span>
                  {order.customer.igHandle && (
                    <a
                      href={`https://www.instagram.com/${order.customer.igHandle.replace(/^@/, "")}/`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 font-sans text-pink-600 hover:underline dark:text-pink-400"
                    >
                      @{order.customer.igHandle.replace(/^@/, "")}
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                </div>
                <p className="mt-1.5 flex items-start gap-1.5 leading-relaxed text-stone-700 dark:text-stone-300">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                  <span>
                    {order.customer.address}
                    {order.customer.postalCode &&
                    !order.customer.address.includes(order.customer.postalCode)
                      ? ` ${order.customer.postalCode}`
                      : ""}
                  </span>
                </p>
                {order.customer.note && (
                  <p className="mt-2 rounded-xl bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                    หมายเหตุ: {order.customer.note}
                  </p>
                )}
              </div>

              {/* Ordered Items */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 text-xs dark:border-[#2C2A26] dark:bg-[#22201D]">
                <p className="font-semibold text-[#181715] dark:text-[#F5F2EB]">
                  รายการสินค้า ({order.items.length} ชิ้น)
                </p>
                <ul className="mt-2 space-y-2">
                  {order.items.map((it) => (
                    <li
                      key={it.id}
                      className="flex items-center gap-2.5 rounded-xl bg-[#FAF8F4] p-2 dark:bg-[#191816]"
                    >
                      {it.imageUrl && (
                        <img
                          src={getThumbUrl(it.imageUrl, 360)}
                          alt={it.code}
                          className="h-12 w-10 shrink-0 rounded-lg object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-[#181715] dark:text-stone-100">
                          <span className="text-[#233754] dark:text-[#D5C5B2]">[{it.code}]</span>{" "}
                          {it.title}
                        </p>
                        <p className="text-[11px] text-stone-500 dark:text-stone-400">
                          {it.color ? `สี${it.color} · ` : ""}
                          {it.size}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="font-display font-semibold text-[#181715] dark:text-[#F5F2EB]">
                          ฿{it.price.toLocaleString()}
                        </span>
                        <a
                          href={it.igPermalink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-pink-600 hover:underline dark:text-pink-400"
                        >
                          <span>โพสต์ IG</span>
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="mt-3 space-y-1 border-t border-[#ECE6DC] pt-2.5 text-xs dark:border-[#2C2A26]">
                  <div className="flex justify-between text-stone-600 dark:text-stone-400">
                    <span>ค่าสินค้า</span>
                    <span className="font-display font-medium">฿{order.subtotal.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-stone-600 dark:text-stone-400">
                    <span>ค่าส่งเหมา</span>
                    <span className="font-display font-medium">+฿{order.shippingFee.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-sm font-semibold text-[#181715] dark:text-[#F5F2EB]">
                    <span>ยอดโอนสุทธิ</span>
                    <span className="font-display text-emerald-700 dark:text-emerald-400">
                      ฿{order.grandTotal.toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>

              {/* Packing Preview */}
              <div className="rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-3 text-[11px] dark:border-[#2C2A26] dark:bg-[#22201D]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-stone-500 dark:text-stone-400">ป้ายจ่าหน้า</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onCopyLabel}
                      className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[10.5px] font-medium text-[#181715] ring-1 ring-[#DFD8CC] dark:bg-[#191816] dark:text-stone-200 dark:ring-[#34312D]"
                    >
                      {copiedLabel ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" />
                          <span>ก๊อปแล้ว</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>ก๊อปจ่าหน้า</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isSendingTg}
                      onClick={onSendTg}
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2 py-1 text-[10.5px] font-medium text-white disabled:opacity-50"
                    >
                      {isSendingTg ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Send className="h-3 w-3" />
                      )}
                      <span>ส่ง TG</span>
                    </button>
                  </div>
                </div>
                <pre className="mt-1.5 whitespace-pre-wrap font-sans text-[11.5px] leading-snug text-[#181715] dark:text-stone-200">
                  {packingText}
                </pre>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Action Bar */}
        {order.status !== "cancelled" && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#ECE6DC] bg-[#FAF8F4] px-4 py-3 sm:px-5 dark:border-[#2C2A26] dark:bg-[#141311]">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onAction("cancel_release")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700 transition hover:bg-rose-600 hover:text-white disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300"
            >
              {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
              <span>ยกเลิก & คืนสต็อก</span>
            </button>

            {order.status === "confirmed" && !order.slip?.igDmConfirmedAt && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onAction("resend_ig_dm")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageCircle className="h-3.5 w-3.5" />}
                <span>ส่งแชทยืนยัน IG</span>
              </button>
            )}

            {order.status !== "confirmed" && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onAction("confirm_sold")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
              >
                {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span>ยืนยัน SOLD</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Fullscreen Zoom Overlay for Slip Image */}
      {zoomed && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-3"
          onClick={(e) => {
            e.stopPropagation();
            setZoomed(false);
          }}
        >
          <button
            type="button"
            onClick={() => setZoomed(false)}
            aria-label="ปิดภาพขยาย"
            className="fixed top-4 right-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
          >
            <X className="h-6 w-6" />
          </button>
          <img
            src={slipImgSrc}
            alt={`สลิปขยาย ${order.orderId}`}
            className="max-h-[94dvh] max-w-[96vw] rounded-xl object-contain"
          />
        </div>
      )}
    </div>
  );
}
