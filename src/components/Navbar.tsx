"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Instagram,
  MessageCircle,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { trackAnalyticsEvent } from "@/lib/analytics-client";

interface NavbarProps {
  igUsername: string;
  lastSyncAt: string | null;
  pendingDropsCount?: number;
  isSyncing?: boolean;
  onQuickSync?: () => void;
  previewMode?: boolean;
  onLogoClick?: () => void;
}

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

export function Navbar({
  igUsername,
  lastSyncAt,
  pendingDropsCount = 0,
  isSyncing = false,
  onQuickSync,
  previewMode = false,
  onLogoClick,
}: NavbarProps) {
  const pathname = usePathname();
  const isAdmin = !previewMode && pathname?.startsWith("/admin");
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains("dark"));
  }, []);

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

  const brandInner = (
    <>
      <img
        src="/logo.jpg"
        alt="สภาพสุภาพ สโตร์"
        className="h-9 w-9 shrink-0 rounded-xl border border-[#D8C7B8] object-cover shadow-2xs transition-transform group-hover:scale-105 sm:h-11 sm:w-11 dark:border-[#3A3631]"
      />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-display text-sm font-bold tracking-tight text-[#181715] sm:text-lg dark:text-[#F5F2EB]">
            สภาพสุภาพ สโตร์
          </span>
          <span className="hidden rounded-full bg-[#EFE7DC] px-2 py-0.5 font-display text-[10px] font-medium tracking-wide text-[#233754] sm:inline-flex dark:bg-[#262421] dark:text-[#D5C5B2]">
            SAPAPSUPAP.STORE
          </span>
        </div>
        <p className="flex items-center gap-1 truncate text-[10px] text-stone-500 sm:text-[11px] dark:text-stone-400">
          <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
          <span className="truncate">
            @{igUsername} · อัปเดต {formatRelativeThai(lastSyncAt)}
          </span>
        </p>
      </div>
    </>
  );

  return (
    <header
      className={`${
        previewMode ? "relative z-20" : "sticky top-0 z-40"
      } border-b border-[#E6E0D5] bg-[#FAF8F4]/95 backdrop-blur-md dark:border-[#2B2926] dark:bg-[#111110]/95`}
    >
      <div className="mx-auto flex h-[54px] max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:px-6 lg:px-8">
        {/* Brand */}
        {previewMode ? (
          <button
            type="button"
            onClick={onLogoClick}
            className="group flex min-w-0 items-center gap-2.5 text-left"
          >
            {brandInner}
          </button>
        ) : (
          <Link href="/" className="group flex min-w-0 items-center gap-2.5">
            {brandInner}
          </Link>
        )}

        {/* Actions */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* Dark / Light Mode Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "เปลี่ยนเป็นโหมดสว่าง" : "เปลี่ยนเป็นโหมดมืด"}
            title={isDark ? "โหมดสว่าง" : "โหมดมืด"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#DFD8CC] bg-white text-[#181715] transition hover:border-[#181715] sm:h-9 sm:w-9 dark:border-[#33302C] dark:bg-[#1C1B19] dark:text-amber-300 dark:hover:border-stone-500"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {isAdmin ? (
            <>
              <nav className="flex items-center rounded-full border border-[#E2DCD1] bg-white p-0.5 shadow-2xs sm:p-1 dark:border-[#33302C] dark:bg-[#1C1B19]">
                <Link
                  href="/"
                  className="rounded-full px-3 py-1 text-xs font-semibold text-stone-600 transition-all hover:text-[#181715] sm:px-3.5 sm:py-1.5 sm:text-sm dark:text-stone-300 dark:hover:text-white"
                >
                  ดูหน้าร้าน
                </Link>
                <Link
                  href="/admin"
                  className="flex items-center gap-1 rounded-full bg-[#181715] px-3 py-1 text-xs font-semibold text-white shadow-xs sm:px-3.5 sm:py-1.5 sm:text-sm dark:bg-[#F3EFE8] dark:text-[#111110]"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>หลังบ้าน</span>
                  {pendingDropsCount > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-medium text-white">
                      {pendingDropsCount}
                    </span>
                  )}
                </Link>
              </nav>

              {onQuickSync && (
                <button
                  type="button"
                  onClick={onQuickSync}
                  disabled={isSyncing}
                  title="ซิงก์ข้อมูลล่าสุดจาก IG"
                  className="hidden items-center gap-1.5 rounded-full border border-[#E2DCD1] bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:border-[#181715] hover:text-[#181715] disabled:opacity-50 md:inline-flex dark:border-[#33302C] dark:bg-[#1C1B19] dark:text-stone-200"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
                  <span>{isSyncing ? "กำลังซิงก์..." : "ซิงก์ IG"}</span>
                </button>
              )}
            </>
          ) : (
            <>
              <a
                href={`https://www.instagram.com/${igUsername}/`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  if (!previewMode && !isAdmin) {
                    trackAnalyticsEvent("profile_click");
                  }
                }}
                aria-label="เปิด Instagram ร้าน"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#DFD8CC] bg-white text-[#181715] transition hover:border-[#181715] sm:h-auto sm:w-auto sm:gap-1.5 sm:px-3.5 sm:py-2 sm:text-xs sm:font-semibold dark:border-[#33302C] dark:bg-[#1C1B19] dark:text-stone-100 dark:hover:border-stone-500"
              >
                <Instagram className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                <span className="hidden sm:inline">@{igUsername}</span>
              </a>

              <a
                href={`https://ig.me/m/${igUsername}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  if (!previewMode && !isAdmin) {
                    trackAnalyticsEvent("profile_click");
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-3 py-1.5 text-[11px] font-medium text-white shadow-xs transition hover:brightness-105 sm:px-4 sm:py-2 sm:text-xs"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>สั่งทาง IG</span>
              </a>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
