"use client";

import { useState } from "react";
import {
  ArrowLeft,
  ExternalLink,
  Monitor,
  RefreshCw,
  Smartphone,
} from "lucide-react";
import type { ProductRecord, StoreConfig } from "@/lib/types";
import { StorefrontClient } from "./StorefrontClient";

interface AdminStorePreviewProps {
  products: ProductRecord[];
  config: StoreConfig;
  onExit: () => void;
  onRefreshData?: () => void;
  isSyncing?: boolean;
}

/**
 * In-app Storefront Preview Mode rendered directly inside /admin so admin
 * never gets redirected away from the admin panel and can switch back in 1 tap.
 * - On Mobile: native full-width interactive preview right under the sticky return bar
 * - On Desktop: supports switching between Mobile Phone Frame (390px) and Full View
 */
export function AdminStorePreview({
  products,
  config,
  onExit,
  onRefreshData,
  isSyncing = false,
}: AdminStorePreviewProps) {
  const [desktopFrame, setDesktopFrame] = useState<"mobile" | "full">("mobile");
  const [iframeKey, setIframeKey] = useState(0);

  return (
    <div className="min-h-screen bg-[#ECE8E0] text-[#181715] dark:bg-[#0D0D0C] dark:text-[#F3EFE8]">
      {/* Sticky Admin Return & Preview Control Bar */}
      <div className="sticky top-0 z-50 flex h-12 items-center justify-between gap-2 border-b border-stone-700/60 bg-[#181715] px-3 text-white shadow-md sm:px-5 dark:border-[#2E2B27] dark:bg-[#1B1A18]">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#181715] shadow-xs transition hover:bg-stone-100 active:scale-[0.98]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>กลับหลังบ้าน</span>
        </button>

        <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-stone-200 sm:text-xs">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" />
          <span className="truncate">โหมดจำลองหน้าร้าน</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Desktop Viewport Switcher */}
          <div className="hidden items-center rounded-full bg-white/10 p-0.5 md:flex">
            <button
              type="button"
              onClick={() => setDesktopFrame("mobile")}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                desktopFrame === "mobile"
                  ? "bg-white text-[#181715]"
                  : "text-stone-300 hover:text-white"
              }`}
            >
              <Smartphone className="h-3 w-3" />
              <span>มือถือ</span>
            </button>
            <button
              type="button"
              onClick={() => setDesktopFrame("full")}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                desktopFrame === "full"
                  ? "bg-white text-[#181715]"
                  : "text-stone-300 hover:text-white"
              }`}
            >
              <Monitor className="h-3 w-3" />
              <span>เต็มจอ</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setIframeKey((k) => k + 1);
              onRefreshData?.();
            }}
            disabled={isSyncing}
            title="รีเฟรชข้อมูลหน้าร้าน"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-stone-200 transition hover:bg-white/20 disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
          </button>

          <a
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            title="เปิดลิงก์เว็บจริงในแท็บใหม่"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-stone-200 transition hover:bg-white/20"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Mobile Viewport: Always native inline StorefrontClient (silky smooth scroll, 0ms instant) */}
      <div className="md:hidden">
        <StorefrontClient
          initialProducts={products}
          initialConfig={config}
          previewMode
        />
      </div>

      {/* Desktop Viewport: Realistic Phone Frame (390px) OR Full-Width Live Preview */}
      <div className="hidden md:block">
        {desktopFrame === "mobile" ? (
          <div className="flex flex-col items-center px-4 py-6">
            <div className="w-[398px] overflow-hidden rounded-[44px] border-[6px] border-[#262523] bg-[#111110] shadow-2xl ring-1 ring-black/20 dark:border-[#3A3733]">
              {/* Top Phone Status Speaker Notch */}
              <div className="flex items-center justify-between bg-[#181715] px-6 py-2 text-[10px] font-medium text-stone-300">
                <span>sapapsupap-store.vercel.app</span>
                <span className="h-2.5 w-16 rounded-full bg-black/70" />
                <span>390px</span>
              </div>
              <iframe
                key={iframeKey}
                src="/"
                title="จำลองหน้าร้านบนมือถือ"
                className="h-[calc(100vh-140px)] min-h-[640px] max-h-[820px] w-full bg-[#FAF8F4] dark:bg-[#111110]"
              />
            </div>
            <p className="mt-3 text-xs text-stone-500 dark:text-stone-400">
              แสดงมุมมองมือถือจริงของลูกค้า · กดปุ่ม &ldquo;กลับหลังบ้าน&rdquo; ด้านซ้ายบนเพื่อทำงานต่อได้ทันที
            </p>
          </div>
        ) : (
          <StorefrontClient
            initialProducts={products}
            initialConfig={config}
            previewMode
          />
        )}
      </div>
    </div>
  );
}
