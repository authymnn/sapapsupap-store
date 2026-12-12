"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Instagram,
  Lock,
  MessageCircle,
  Ruler,
  Shirt,
  ShoppingBag,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { GROUP_LABELS, STATUS_LABELS, STATUS_SOURCE_LABELS } from "@/lib/constants";
import type { ProductRecord } from "@/lib/types";

interface ProductModalProps {
  product: ProductRecord | null;
  onClose: () => void;
}

export function ProductModal({ product, onClose }: ProductModalProps) {
  const [copied, setCopied] = useState(false);
  const [showRawCaption, setShowRawCaption] = useState(false);

  if (!product) return null;

  const statusMeta = STATUS_LABELS[product.status];
  const dmUrl = `https://ig.me/m/${product.igUsername}`;
  const orderMessage = `สวัสดีครับ สนใจ [${product.code}] ${product.title} (${product.measurements}${
    product.price ? ` · ฿${product.price.toLocaleString()}` : ""
  }) ยังว่างอยู่ไหมครับ? ${product.igPermalink}`;

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(orderMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2600);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 2600);
    }
  };

  const handleOrderViaIg = async () => {
    await handleCopyMessage();
    window.open(dmUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs sm:p-6"
      onClick={onClose}
    >
      <div
        className="relative grid max-h-[92vh] w-full max-w-4xl grid-cols-1 overflow-y-auto rounded-3xl bg-[#FAF8F4] shadow-2xl md:grid-cols-12 md:overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="ปิดหน้าต่าง"
          className="absolute top-3.5 right-3.5 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-stone-700 shadow-sm backdrop-blur-xs transition hover:bg-[#181715] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Left: Product Image */}
        <div className="relative flex items-center justify-center bg-[#D9D9D9] md:col-span-6">
          <img
            src={product.imageUrl}
            alt={product.title}
            className={`aspect-[3/4] w-full object-cover md:h-full ${
              product.status === "sold" ? "opacity-75 grayscale-[25%]" : ""
            }`}
          />

          <div className="absolute top-4 left-4 flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold shadow-xs ${statusMeta.badgeClass}`}
            >
              <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
              {statusMeta.label}
            </span>
            <span className="rounded-full bg-white/95 px-2.5 py-1 font-display text-xs font-extrabold text-[#233754] shadow-xs backdrop-blur-xs">
              {product.code}
            </span>
          </div>

          {product.status === "sold" && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/25">
              <div className="rounded-2xl bg-[#181715]/90 px-6 py-3 text-center text-white shadow-xl backdrop-blur-xs">
                <p className="font-display text-lg font-extrabold tracking-widest">SOLD OUT</p>
                <p className="mt-0.5 text-xs text-stone-300">
                  {STATUS_SOURCE_LABELS[product.statusSource]}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Right: Structured Details & Order Box */}
        <div className="flex flex-col justify-between p-5 sm:p-7 md:col-span-6 md:max-h-[92vh] md:overflow-y-auto">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-stone-200/80 px-2.5 py-1 font-semibold text-stone-700">
                {product.group === "bag" ? (
                  <ShoppingBag className="h-3 w-3" />
                ) : (
                  <Shirt className="h-3 w-3" />
                )}
                {GROUP_LABELS[product.group]} · {product.category}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100/80 px-2.5 py-1 font-medium text-amber-900">
                <Sparkles className="h-3 w-3" />
                AI จัดหมวด ({product.aiConfidence}%)
              </span>
            </div>

            <h2 className="mt-3 text-xl font-bold leading-snug text-[#181715] sm:text-2xl">
              {product.title}
            </h2>

            <div className="mt-2 flex items-baseline gap-3">
              <span className="font-display text-2xl font-extrabold text-[#181715]">
                {product.status === "sold"
                  ? "SOLD OUT"
                  : product.price
                  ? `฿${product.price.toLocaleString()}`
                  : "สอบถามราคาทาง DM"}
              </span>
              <span className="text-xs text-stone-500">
                ค่าส่งเหมา 40฿ (ไม่จำกัดชิ้น)
              </span>
            </div>

            {/* Defect Note from IG caption */}
            {product.defectNote && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <div>
                  <span className="font-bold">แจ้งตำหนิจากร้าน:</span> {product.defectNote}
                </div>
              </div>
            )}

            {/* Status evidence banner if sold/reserved */}
            {product.statusEvidence && (
              <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-700">
                {product.lockStatusFromIgSync ? (
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                ) : (
                  <Instagram className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pink-600" />
                )}
                <div>
                  <span className="font-semibold">
                    {STATUS_SOURCE_LABELS[product.statusSource]}:
                  </span>{" "}
                  <span>{product.statusEvidence}</span>
                </div>
              </div>
            )}

            {/* Structured attributes grid */}
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3">
                <p className="text-[11px] font-medium text-stone-500">โทนสี</p>
                <div className="mt-1 flex items-center gap-2">
                  <span
                    className="h-4 w-4 rounded-full border border-stone-300 shadow-2xs"
                    style={{ backgroundColor: product.colorHex }}
                  />
                  <span className="text-sm font-semibold text-[#181715]">สี{product.color}</span>
                </div>
              </div>

              <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3">
                <p className="text-[11px] font-medium text-stone-500">
                  {product.group === "bag" ? "ขนาดกระเป๋า" : "ไซส์"}
                </p>
                <p className="mt-1 text-sm font-semibold text-[#181715]">{product.size}</p>
              </div>

              <div className="col-span-2 rounded-2xl border border-[#E6E0D5] bg-white p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500">
                  <Ruler className="h-3.5 w-3.5" />
                  <span>
                    {product.group === "bag"
                      ? "ขนาดกระเป๋า / ความยาวสาย"
                      : product.group === "pants"
                      ? "รอบเอว / ความยาว"
                      : "สัดส่วนและทรงเสื้อ"}
                  </span>
                </div>
                <p className="mt-1 text-sm font-semibold text-[#181715]">
                  {product.measurements}
                </p>
                <p className="mt-0.5 text-xs text-stone-600">{product.fitOrCapacity}</p>
              </div>
            </div>

            {product.styles.length > 0 && (
              <div className="mt-4">
                <div className="flex items-center gap-1.5 text-xs font-medium text-stone-500">
                  <Tag className="h-3.5 w-3.5" />
                  <span>สไตล์ / เหมาะสำหรับ</span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {product.styles.map((style) => (
                    <span
                      key={style}
                      className="rounded-full border border-[#E2DCD1] bg-white px-2.5 py-1 text-xs font-medium text-stone-700"
                    >
                      #{style}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Toggle raw IG caption */}
            <div className="mt-4">
              <button
                type="button"
                onClick={() => setShowRawCaption((v) => !v)}
                className="text-xs font-semibold text-stone-600 underline decoration-stone-300 underline-offset-4 hover:text-[#181715]"
              >
                {showRawCaption ? "ซ่อนแคปชันต้นฉบับจาก IG" : "ดูแคปชันต้นฉบับจาก IG"}
              </button>
              {showRawCaption && (
                <div className="mt-2 rounded-2xl border border-[#E6E0D5] bg-white p-3 text-xs leading-relaxed text-stone-700">
                  <p className="whitespace-pre-line">{product.rawCaption}</p>
                  {product.igComments.length > 0 && (
                    <div className="mt-2.5 border-t border-stone-100 pt-2">
                      <p className="font-semibold text-stone-500">คอมเมนต์บน IG:</p>
                      <ul className="mt-1 space-y-1">
                        {product.igComments.map((c) => (
                          <li key={c.id}>
                            <span className="font-semibold text-[#181715]">@{c.username}:</span>{" "}
                            {c.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Order Via Instagram Section */}
          <div className="mt-5 border-t border-[#E6E0D5] pt-4">
            <div className="rounded-2xl border border-stone-200/80 bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-stone-500">
                  ข้อความสั่งซื้อ (คัดลอกอัตโนมัติเมื่อกดทัก IG)
                </span>
                <button
                  type="button"
                  onClick={handleCopyMessage}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-700 hover:text-[#181715]"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span className="text-emerald-700">คัดลอกแล้ว</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>คัดลอก</span>
                    </>
                  )}
                </button>
              </div>
              <p className="mt-1.5 break-all text-xs leading-relaxed text-stone-700">
                {orderMessage}
              </p>
            </div>

            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={handleOrderViaIg}
                disabled={product.status === "sold"}
                className={`flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold text-white shadow-sm transition ${
                  product.status === "sold"
                    ? "cursor-not-allowed bg-stone-400"
                    : "bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] hover:brightness-105 active:scale-[0.99]"
                }`}
              >
                <MessageCircle className="h-4 w-4" />
                <span>
                  {product.status === "sold"
                    ? "สินค้านี้ขายแล้ว (SOLD)"
                    : copied
                    ? "คัดลอกแล้ว · เปิดแชท IG..."
                    : "คัดลอก + ทักแชท IG สั่งซื้อเลย"}
                </span>
              </button>

              <a
                href={product.igPermalink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-[#D8D0C3] bg-white px-4 py-3 text-sm font-semibold text-[#181715] transition hover:border-[#181715]"
              >
                <Instagram className="h-4 w-4" />
                <span>ดูโพสต์บน IG</span>
                <ExternalLink className="h-3.5 w-3.5 text-stone-400" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
