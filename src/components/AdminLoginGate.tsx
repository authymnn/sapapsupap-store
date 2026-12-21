"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from "lucide-react";

export function AdminLoginGate() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || "รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง");
        setSubmitting(false);
        return;
      }
      router.refresh();
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF8F4] px-4 py-10 text-[#181715] dark:bg-[#111110] dark:text-[#F3EFE8]">
      <div className="w-full max-w-md rounded-3xl border border-[#E6E0D5] bg-white p-6 shadow-xl sm:p-8 dark:border-[#2B2926] dark:bg-[#171614]">
        <div className="flex flex-col items-center text-center">
          <div className="relative">
            <img
              src="/logo.jpg"
              alt="สภาพสุภาพ สโตร์"
              className="h-16 w-16 rounded-2xl border-2 border-[#D8C7B8] object-cover shadow-xs dark:border-[#4A433B]"
            />
            <span className="absolute -right-1.5 -bottom-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-[#181715] text-white shadow-sm dark:bg-[#F3EFE8] dark:text-[#111110]">
              <Lock className="h-3.5 w-3.5" />
            </span>
          </div>

          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#F4F1EB] px-3 py-1 text-[11px] font-medium text-[#233754] dark:bg-[#24221F] dark:text-[#D5C5B2]">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>พื้นที่เฉพาะแอดมินร้าน</span>
          </div>

          <h1 className="mt-2.5 text-xl font-bold text-[#181715] sm:text-2xl dark:text-[#F5F2EB]">
            เข้าสู่ระบบหลังบ้าน
          </h1>
          <p className="mt-1 text-xs text-stone-500 sm:text-sm dark:text-stone-400">
            กรอกรหัสผ่านแอดมินเพื่อจัดการสินค้า ซิงก์ IG และตั้งค่าร้าน
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="admin-password"
              className="mb-1.5 block text-xs font-medium text-stone-700 dark:text-stone-300"
            >
              รหัสผ่านแอดมิน
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                id="admin-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus
                autoComplete="current-password"
                placeholder="กรอกรหัสผ่าน..."
                className="w-full rounded-2xl border border-[#DFD8CC] bg-[#FAF8F4] py-3 pr-11 pl-10 text-sm font-medium text-[#181715] transition focus:border-[#181715] focus:bg-white focus:outline-none dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100 dark:focus:border-[#F3EFE8]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
                className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1 text-stone-500 hover:text-[#181715] dark:text-stone-400 dark:hover:text-white"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !password.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#181715] px-4 py-3 text-sm font-medium text-white shadow-sm transition hover:bg-stone-800 disabled:opacity-50 dark:bg-[#F3EFE8] dark:text-[#111110] dark:hover:bg-white"
          >
            <Lock className="h-4 w-4" />
            <span>{submitting ? "กำลังตรวจสอบรหัสผ่าน..." : "เข้าสู่ระบบหลังบ้าน"}</span>
          </button>
        </form>

        <div className="mt-5 border-t border-[#EFECE5] pt-4 text-center dark:border-[#2B2926]">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 transition hover:text-[#181715] dark:text-stone-400 dark:hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>กลับไปหน้าแค็ตตาล็อกลูกค้า</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
