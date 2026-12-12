"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Instagram,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

interface NavbarProps {
  igUsername: string;
  lastSyncAt: string | null;
  pendingDropsCount?: number;
  isSyncing?: boolean;
  onQuickSync?: () => void;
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
}: NavbarProps) {
  const pathname = usePathname();
  const isAdmin = pathname?.startsWith("/admin");

  return (
    <header className="sticky top-0 z-40 border-b border-[#E6E0D5] bg-[#FAF8F4]/92 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
        {/* Brand */}
        <Link href="/" className="group flex items-center gap-3">
          <img
            src="/logo.jpg"
            alt="สภาพสุภาพ สโตร์"
            className="h-11 w-11 rounded-xl border border-[#D8C7B8] object-cover shadow-xs transition-transform group-hover:scale-105"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-base font-extrabold tracking-tight text-[#181715] sm:text-lg">
                สภาพสุภาพ สโตร์
              </span>
              <span className="hidden rounded-full bg-[#EFE7DC] px-2 py-0.5 font-display text-[10px] font-bold tracking-wide text-[#233754] sm:inline-flex">
                SAPAPSUPAP.STORE
              </span>
            </div>
            <p className="flex items-center gap-1.5 text-[11px] text-stone-500">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
              อัปเดตสินค้าจาก @{igUsername} · {formatRelativeThai(lastSyncAt)}
            </p>
          </div>
        </Link>

        {/* Actions: Customer-clean on Storefront, Admin tools only on /admin */}
        {isAdmin ? (
          <div className="flex items-center gap-2">
            <nav className="flex items-center rounded-full border border-[#E2DCD1] bg-white p-1 shadow-2xs">
              <Link
                href="/"
                className="rounded-full px-3.5 py-1.5 text-xs font-semibold text-stone-600 transition-all hover:text-[#181715] sm:text-sm"
              >
                ดูหน้าร้าน
              </Link>
              <Link
                href="/admin"
                className="flex items-center gap-1.5 rounded-full bg-[#181715] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs sm:text-sm"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>หลังบ้าน</span>
                {pendingDropsCount > 0 && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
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
                className="hidden items-center gap-1.5 rounded-full border border-[#E2DCD1] bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:border-[#181715] hover:text-[#181715] disabled:opacity-50 md:inline-flex"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
                <span>{isSyncing ? "กำลังซิงก์..." : "ซิงก์ IG"}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <a
              href={`https://www.instagram.com/${igUsername}/`}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden items-center gap-1.5 rounded-full border border-[#DFD8CC] bg-white px-3.5 py-2 text-xs font-semibold text-[#181715] transition hover:border-[#181715] sm:inline-flex"
            >
              <Instagram className="h-3.5 w-3.5" />
              <span>@{igUsername}</span>
            </a>

            <a
              href={`https://ig.me/m/${igUsername}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:brightness-105 sm:text-sm"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>ทักแชทสั่งซื้อทาง IG</span>
            </a>
          </div>
        )}
      </div>
    </header>
  );
}
