"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  MessageCircle,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import { getThumbUrl } from "@/lib/image-url";
import type { ProductRecord } from "@/lib/types";

interface CartDrawerProps {
  open: boolean;
  items: ProductRecord[];
  igUsername: string;
  onClose: () => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onOpenProduct: (product: ProductRecord) => void;
  onNotify: (message: string) => void;
}

const FLAT_SHIPPING_FEE = 40;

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

export function CartDrawer({
  open,
  items,
  igUsername,
  onClose,
  onRemoveItem,
  onClearCart,
  onOpenProduct,
  onNotify,
}: CartDrawerProps) {
  const [copied, setCopied] = useState(false);
  const [readyDmUrl, setReadyDmUrl] = useState<string | null>(null);
  const [readyRef, setReadyRef] = useState<string | null>(null);

  const itemsSignature = useMemo(
    () => items.map((i) => `${i.id}:${i.price ?? ""}`).join("|"),
    [items]
  );

  // Pre-create durable ?ref=cart_xxx order link the moment CartDrawer opens
  // so clicking "ทักแชท IG" opens synchronously (never blocked by iOS Safari popup blocker!)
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

  const summary = useMemo(() => {
    let subtotal = 0;
    let unpricedCount = 0;
    for (const item of items) {
      if (item.price) subtotal += item.price;
      else unpricedCount++;
    }
    return {
      subtotal,
      unpricedCount,
      grandTotal: subtotal > 0 ? subtotal + FLAT_SHIPPING_FEE : 0,
    };
  }, [items]);

  const orderMessage = useMemo(() => buildMultiItemOrderMessage(items), [items]);

  if (!open) return null;

  const dmUrl = readyDmUrl || `https://ig.me/m/${igUsername}`;

  const copyMessage = async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(orderMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2600);
      return true;
    } catch {
      // Fallback textarea copy for older mobile webviews (LINE / Messenger / IG)
      try {
        const ta = document.createElement("textarea");
        ta.value = orderMessage;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        setCopied(true);
        setTimeout(() => setCopied(false), 2600);
        return true;
      } catch {
        return false;
      }
    }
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
    // Open IG DM synchronously inside click gesture so iOS Safari / IG WebView never blocks it!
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-[#FAF8F4] shadow-2xl sm:rounded-3xl dark:border dark:border-[#2E2C28] dark:bg-[#171614]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-stone-300 dark:bg-stone-700" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E6E0D5] px-4 py-3 sm:px-5 dark:border-[#2B2926]">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]">
              <ShoppingBag className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                ตะกร้าสินค้า ({items.length} ชิ้น)
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                รวมลิงก์ส่งทักแชท @{igUsername} ทีเดียว · ส่งเหมา +40฿
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearCart}
                className="rounded-full px-2.5 py-1 text-[11px] font-bold text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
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

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5 sm:px-5">
          {items.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm font-bold text-stone-700 dark:text-stone-300">
                ยังไม่มีสินค้าในตะกร้า
              </p>
              <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                กดปุ่ม + ใส่ตะกร้าที่สินค้าที่ชอบ แล้วค่อยส่งทีเดียวได้เลย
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
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute top-0.5 left-0.5 rounded bg-black/70 px-1 text-[9px] font-bold text-white">
                        {idx + 1}
                      </span>
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-[#F4F1EB] px-1.5 py-0.5 font-display text-[10px] font-extrabold text-[#233754] dark:bg-[#2B2926] dark:text-[#D5C5B2]">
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
                        className="mt-0.5 block w-full truncate text-left text-xs font-bold text-[#181715] hover:underline dark:text-[#F5F2EB]"
                      >
                        {item.title}
                      </button>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] text-stone-500 dark:text-stone-400">
                          {item.size}
                        </span>
                        <span className="shrink-0 font-display text-xs font-extrabold text-[#181715] dark:text-[#F5F2EB]">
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
                  <span className="font-bold text-[#181715] dark:text-stone-100">
                    {summary.subtotal > 0 ? `฿${summary.subtotal.toLocaleString()}` : "สอบถามทาง DM"}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-stone-600 dark:text-stone-400">
                  <span>ค่าส่งเหมาเอกชน (ไม่จำกัดชิ้น)</span>
                  <span className="font-semibold text-[#181715] dark:text-stone-100">
                    +{FLAT_SHIPPING_FEE}฿
                  </span>
                </div>
                {summary.grandTotal > 0 && (
                  <div className="mt-2 flex items-center justify-between border-t border-[#EFECE5] pt-2 text-sm font-extrabold text-[#181715] dark:border-[#2E2C28] dark:text-[#F5F2EB]">
                    <span>ยอดรวมประมาณ</span>
                    <span className="font-display text-base">
                      ฿{summary.grandTotal.toLocaleString()}
                    </span>
                  </div>
                )}
              </div>

              {/* Message Preview */}
              <div className="rounded-2xl border border-stone-200/80 bg-white p-3 dark:border-[#2E2C28] dark:bg-[#1F1E1B]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-stone-500 dark:text-stone-400">
                    {readyRef
                      ? `พร้อมส่งเข้าแชท IG อัตโนมัติ (${readyRef}) + คัดลอกสำรอง`
                      : "ข้อความพร้อมลิงก์ทุกชิ้น (คัดลอกอัตโนมัติเมื่อกดไปแชท IG)"}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyOnly}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#181715] hover:underline dark:text-stone-200"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                        <span className="text-emerald-600 dark:text-emerald-400">คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>คัดลอก</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="mt-1.5 max-h-32 overflow-y-auto whitespace-pre-wrap break-all font-sans text-[11px] leading-relaxed text-stone-700 dark:text-stone-300">
                  {orderMessage}
                </pre>
              </div>
            </>
          )}
        </div>

        {/* Footer CTA */}
        {items.length > 0 && (
          <div className="flex shrink-0 items-center gap-2 border-t border-[#E6E0D5] bg-white px-4 py-3 dark:border-[#2B2926] dark:bg-[#171614]">
            <button
              type="button"
              onClick={handleCopyOnly}
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-[#D8D0C3] bg-[#FAF8F4] px-3.5 py-3 text-xs font-bold text-[#181715] transition hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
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
              className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-4 py-3 text-xs font-extrabold text-white shadow-sm transition hover:brightness-105 sm:text-sm"
            >
              <MessageCircle className="h-4 w-4" />
              <span>ส่งรายการเข้าแชท IG ({items.length} ชิ้น)</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
