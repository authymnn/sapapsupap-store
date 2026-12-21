"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Calendar,
  Clock,
  Eye,
  Instagram,
  Monitor,
  PackageCheck,
  RefreshCw,
  ShoppingBag,
  Smartphone,
  Sparkles,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import type {
  AnalyticsDashboardData,
  AnalyticsDayPoint,
  AnalyticsHourPoint,
} from "@/lib/web-orders";

interface OrderStatsSummary {
  pendingPaymentNow: number;
  pendingReviewNow: number;
  todayOrders: number;
  todayConfirmed: number;
  todayRevenue: number;
  rangeOrders: number;
  rangeConfirmed: number;
  rangeRevenue: number;
}

interface IgFollowBreakdown {
  total: number;
  followers: number;
  nonFollowers: number;
  unknown: number;
}

interface IgProfileInsights {
  connected: boolean;
  username: string;
  followersCount: number | null;
  mediaCount: number | null;
  insightsAvailable: boolean;
  rangeDays: number;
  profileViewsToday: number | null;
  profileViewsRange: number | null;
  profileViewsSupported: boolean;
  profileLinksTapsRange: number | null;
  accountsEngagedRange: number | null;
  newFollowersRange: number | null;
  unfollowsRange: number | null;
  reachToday: IgFollowBreakdown | null;
  reachRange: IgFollowBreakdown | null;
  viewsToday: IgFollowBreakdown | null;
  viewsRange: IgFollowBreakdown | null;
  dailyReachSeries: Array<{ date: string; reach: number }>;
  missingPermission: boolean;
  note: string;
}

interface AnalyticsApiResponse {
  ok: boolean;
  analytics: AnalyticsDashboardData | null;
  orderStats: OrderStatsSummary;
  igInsights: IgProfileInsights;
  fetchedAt: string;
  error?: string;
}

type RangeMode = "today" | "7" | "14" | "30";
type ChartMetric = "visitors" | "cart" | "profile" | "ig_reach";

interface ChartBarItem {
  key: string;
  label: string;
  shortLabel: string;
  primaryValue: number;
  secondaryValue: number;
  isCurrent?: boolean;
  detailLines: Array<{ label: string; value: string }>;
}

const THAI_MONTHS_SHORT = [
  "ม.ค.",
  "ก.พ.",
  "มี.ค.",
  "เม.ย.",
  "พ.ค.",
  "มิ.ย.",
  "ก.ค.",
  "ส.ค.",
  "ก.ย.",
  "ต.ค.",
  "พ.ย.",
  "ธ.ค.",
];

function formatThaiShortDate(yyyyMmDd: string): string {
  const parts = yyyyMmDd.split("-");
  if (parts.length !== 3) return yyyyMmDd;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) return yyyyMmDd;
  return `${day} ${THAI_MONTHS_SHORT[monthIdx]}`;
}

function getCurrentBkkHour(): number {
  const bkk = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return bkk.getUTCHours();
}

function FollowSplitBar({
  label,
  data,
  unit,
}: {
  label: string;
  data: IgFollowBreakdown;
  unit: string;
}) {
  const knownSum = data.followers + data.nonFollowers;
  const followerPct =
    knownSum > 0 ? Math.round((data.followers / knownSum) * 100) : 0;
  const nonFollowerPct = knownSum > 0 ? 100 - followerPct : 0;

  return (
    <div className="rounded-xl border border-[#ECE6DC] bg-[#FAF8F4] p-3 dark:border-[#2E2B27] dark:bg-[#22201D]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium text-stone-600 dark:text-stone-300">
          {label}
        </span>
        <span className="font-display text-base font-semibold text-[#181715] dark:text-[#F5F2EB]">
          {data.total.toLocaleString()}{" "}
          <span className="text-[10.5px] font-semibold text-stone-500">{unit}</span>
        </span>
      </div>

      {knownSum > 0 && (
        <>
          <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-stone-200 dark:bg-[#322F2B]">
            <div
              style={{ width: `${followerPct}%` }}
              className="h-full bg-gradient-to-r from-violet-500 to-indigo-500"
              title={`ผู้ติดตาม ${followerPct}%`}
            />
            <div
              style={{ width: `${nonFollowerPct}%` }}
              className="h-full bg-gradient-to-r from-pink-500 to-rose-400"
              title={`ไม่ติดตาม ${nonFollowerPct}%`}
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-medium">
            <span className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300">
              <UserCheck className="h-3 w-3" />
              ผู้ติดตาม: {data.followers.toLocaleString()} ({followerPct}%)
            </span>
            <span className="inline-flex items-center gap-1 text-pink-700 dark:text-pink-300">
              <UserPlus className="h-3 w-3" />
              ไม่ติดตาม: {data.nonFollowers.toLocaleString()} ({nonFollowerPct}%)
            </span>
          </div>
        </>
      )}
    </div>
  );
}

export function AdminAnalyticsPanel({
  onOnlineCountChange,
}: {
  onOnlineCountChange?: (count: number) => void;
}) {
  const [rangeMode, setRangeMode] = useState<RangeMode>("14");
  const [metric, setMetric] = useState<ChartMetric>("visitors");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AnalyticsApiResponse | null>(null);
  const [selectedBarKey, setSelectedBarKey] = useState<string | null>(null);

  const queryDays = rangeMode === "today" ? 14 : Number(rangeMode);

  const loadAnalytics = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await fetch(`/api/admin/analytics?days=${queryDays}`, {
          cache: "no-store",
        });
        const json = (await res.json().catch(() => null)) as AnalyticsApiResponse | null;
        if (!res.ok || !json?.ok) {
          setError(json?.error || "โหลดข้อมูลสถิติเว็บไม่สำเร็จ");
          return;
        }
        setData(json);
        if (json.analytics && onOnlineCountChange) {
          onOnlineCountChange(json.analytics.onlineNow);
        }
      } catch {
        setError("เชื่อมต่อระบบสถิติเว็บไม่สำเร็จ");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [queryDays, onOnlineCountChange]
  );

  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  // Auto-refresh live stats every 30s while viewing the dashboard
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void loadAnalytics(true);
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadAnalytics]);

  const analytics = data?.analytics;
  const orderStats = data?.orderStats;
  const igInsights = data?.igInsights;

  const igReachByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const pt of igInsights?.dailyReachSeries || []) {
      map.set(pt.date, pt.reach);
    }
    return map;
  }, [igInsights]);

  const chartBars: ChartBarItem[] = useMemo(() => {
    if (!analytics) return [];
    const currentHour = getCurrentBkkHour();

    if (rangeMode === "today" && metric !== "ig_reach") {
      const hourMap = new Map<number, AnalyticsHourPoint>();
      for (const h of analytics.todayHourly || []) {
        hourMap.set(h.hour, h);
      }
      return Array.from({ length: 24 }, (_, hr) => {
        const row = hourMap.get(hr) ?? {
          hour: hr,
          uniqueVisitors: 0,
          pageViews: 0,
          profileClicks: 0,
          productViews: 0,
          cartItemsAdded: 0,
          cartUsers: 0,
        };
        const hh = `${String(hr).padStart(2, "0")}:00`;
        const primaryValue =
          metric === "visitors"
            ? row.uniqueVisitors
            : metric === "cart"
            ? row.cartItemsAdded
            : row.profileClicks + row.productViews;
        const secondaryValue =
          metric === "visitors"
            ? row.pageViews
            : metric === "cart"
            ? row.cartUsers
            : row.profileClicks;

        return {
          key: `hr-${hr}`,
          label: `วันนี้เวลา ${hh} – ${String(hr).padStart(2, "0")}:59`,
          shortLabel: hr % 3 === 0 || hr === 23 ? `${String(hr).padStart(2, "0")}` : "",
          primaryValue,
          secondaryValue,
          isCurrent: hr === currentHour,
          detailLines: [
            { label: "คนเข้าเว็บ", value: `${row.uniqueVisitors} คน (${row.pageViews} ครั้ง)` },
            { label: "หยิบใส่ตะกร้า", value: `${row.cartItemsAdded} ตัว (${row.cartUsers} คน)` },
            { label: "คลิกโปรไฟล์ IG", value: `${row.profileClicks} ครั้ง` },
            { label: "เปิดดูสินค้า", value: `${row.productViews} ครั้ง` },
          ],
        };
      });
    }

    const series: AnalyticsDayPoint[] = analytics.dailySeries || [];
    const totalLen = series.length;
    return series.map((day, idx) => {
      const shortDate = formatThaiShortDate(day.date);
      const isToday = day.date === analytics.todayDate;
      const showLabel =
        totalLen <= 7 ||
        idx === 0 ||
        idx === totalLen - 1 ||
        idx % (totalLen <= 14 ? 2 : 5) === 0;
      const igReachVal = igReachByDate.get(day.date) ?? 0;

      const primaryValue =
        metric === "visitors"
          ? day.uniqueVisitors
          : metric === "cart"
          ? day.cartItemsAdded
          : metric === "ig_reach"
          ? igReachVal
          : day.profileClicks + day.productViews;
      const secondaryValue =
        metric === "visitors"
          ? day.pageViews
          : metric === "cart"
          ? day.cartUsers
          : day.profileClicks;

      return {
        key: day.date,
        label: isToday ? `วันนี้ (${shortDate})` : shortDate,
        shortLabel: showLabel ? shortDate : "",
        primaryValue,
        secondaryValue,
        isCurrent: isToday,
        detailLines: [
          { label: "คนเข้าเว็บ", value: `${day.uniqueVisitors} คน (${day.pageViews} ครั้ง)` },
          { label: "หยิบใส่ตะกร้า", value: `${day.cartItemsAdded} ตัว (${day.cartUsers} คน)` },
          { label: "ดูโปรไฟล์ IG (เว็บ)", value: `${day.profileVisitors} คน (${day.profileClicks} คลิก)` },
          ...(igInsights?.insightsAvailable
            ? [{ label: "IG Reach (แอป)", value: `${igReachVal.toLocaleString()} บัญชี` }]
            : []),
          { label: "เปิดดูสินค้า", value: `${day.productViews} ครั้ง` },
        ],
      };
    });
  }, [analytics, rangeMode, metric, igReachByDate, igInsights?.insightsAvailable]);

  // Reset selected bar when switching range
  useEffect(() => {
    setSelectedBarKey(null);
  }, [rangeMode, metric]);

  const maxBarValue = useMemo(() => {
    const max = chartBars.reduce((acc, b) => Math.max(acc, b.primaryValue), 0);
    return Math.max(max, 4);
  }, [chartBars]);

  const activeBar = useMemo(() => {
    if (chartBars.length === 0) return null;
    if (selectedBarKey) {
      const found = chartBars.find((b) => b.key === selectedBarKey);
      if (found) return found;
    }
    return chartBars.find((b) => b.isCurrent) ?? chartBars[chartBars.length - 1] ?? null;
  }, [chartBars, selectedBarKey]);

  const reversedDailyHistory = useMemo(
    () => [...(analytics?.dailySeries || [])].reverse(),
    [analytics]
  );

  const metricMeta = useMemo(() => {
    if (metric === "visitors") {
      return {
        title: "จำนวนคนเข้าเว็บ (Unique Visitors)",
        unit: "คน",
        barClass: "from-emerald-500 to-teal-400",
        barActiveClass: "from-emerald-600 to-teal-500",
        badgeClass:
          "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70",
      };
    }
    if (metric === "cart") {
      return {
        title: "จำนวนสินค้าที่ถูกหยิบใส่ตะกร้า (ตัว)",
        unit: "ตัว",
        barClass: "from-amber-500 to-orange-400",
        barActiveClass: "from-amber-600 to-orange-500",
        badgeClass:
          "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70",
      };
    }
    if (metric === "ig_reach") {
      return {
        title: "ยอดเข้าถึงบัญชี IG ในแอป (Reach รายวัน — ผู้ติดตาม & ไม่ติดตาม)",
        unit: "บัญชี",
        barClass: "from-fuchsia-500 to-pink-500",
        barActiveClass: "from-fuchsia-600 to-pink-600",
        badgeClass:
          "bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950/50 dark:text-fuchsia-300 dark:border-fuchsia-800/70",
      };
    }
    return {
      title: "ยอดคลิกดูโปรไฟล์ IG + เปิดดูสินค้าบนเว็บ (ครั้ง)",
      unit: "ครั้ง",
      barClass: "from-pink-500 to-violet-500",
      barActiveClass: "from-pink-600 to-violet-600",
      badgeClass:
        "bg-pink-50 text-pink-800 border-pink-200 dark:bg-pink-950/50 dark:text-pink-300 dark:border-pink-800/70",
    };
  }, [metric]);

  if (loading && !data) {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-2xl border border-[#E6E0D5] bg-white dark:border-[#2C2A26] dark:bg-[#191816]"
            />
          ))}
        </div>
        <div className="h-72 animate-pulse rounded-2xl border border-[#E6E0D5] bg-white dark:border-[#2C2A26] dark:bg-[#191816]" />
      </div>
    );
  }

  return (
    <section className="space-y-4">
      {/* ==================== LIVE REALTIME HEADER BAR ==================== */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs sm:flex-row sm:items-center sm:justify-between sm:p-4 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
            </span>
            <span>
              ออนไลน์ตอนนี้ {(analytics?.onlineNow ?? 0).toLocaleString()} คน
            </span>
          </span>

          <div className="flex items-center gap-2 text-[11px] font-semibold text-stone-500 dark:text-stone-400">
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] px-2 py-1 dark:bg-[#22201D]">
              <Smartphone className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
              มือถือ {analytics?.onlineMobile ?? 0}
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] px-2 py-1 dark:bg-[#22201D]">
              <Monitor className="h-3 w-3 text-sky-600 dark:text-sky-400" />
              คอม {analytics?.onlineDesktop ?? 0}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 sm:justify-end">
          <span className="inline-flex items-center gap-1 text-[11px] text-stone-500 dark:text-stone-400">
            <Clock className="h-3 w-3" />
            {data?.fetchedAt
              ? `อัปเดต ${new Date(data.fetchedAt).toLocaleTimeString("th-TH", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}`
              : "อัปเดตอัตโนมัติทุก 30 วิ"}
          </span>

          <button
            type="button"
            onClick={() => void loadAnalytics(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#181715] transition hover:border-[#181715] disabled:opacity-50 dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span>รีเฟรช</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* ==================== TODAY HERO KPI CARDS ==================== */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {/* Card 1: Visitors Today */}
        <div className="rounded-2xl border border-emerald-200/80 bg-white p-3.5 shadow-2xs dark:border-emerald-900/50 dark:bg-[#191816]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
              คนเข้าเว็บวันนี้
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <Users className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-1.5 font-display text-2xl font-semibold text-[#181715] sm:text-3xl dark:text-[#F5F2EB]">
            {(analytics?.today.uniqueVisitors ?? 0).toLocaleString()}
            <span className="ml-1 text-xs font-medium text-stone-500 dark:text-stone-400">คน</span>
          </p>
          <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
            เปิดดูหน้าเว็บ {(analytics?.today.pageViews ?? 0).toLocaleString()} ครั้ง · รวม{" "}
            {queryDays} วัน {(analytics?.rangeTotals.uniqueVisitors ?? 0).toLocaleString()} คน
          </p>
        </div>

        {/* Card 2: Profile & IG App Today */}
        <div className="rounded-2xl border border-pink-200/80 bg-white p-3.5 shadow-2xs dark:border-pink-900/50 dark:bg-[#191816]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
              {igInsights?.insightsAvailable && igInsights.profileViewsSupported
                ? "ดูโปรไฟล์แอป IG วันนี้"
                : igInsights?.insightsAvailable && igInsights.reachToday
                ? "เข้าถึงแอป IG วันนี้"
                : "ดูโปรไฟล์ IG วันนี้"}
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-pink-50 text-pink-600 dark:bg-pink-950/60 dark:text-pink-300">
              <Instagram className="h-3.5 w-3.5" />
            </span>
          </div>
          {igInsights?.insightsAvailable && igInsights.profileViewsSupported ? (
            <>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#181715] sm:text-3xl dark:text-[#F5F2EB]">
                {(igInsights.profileViewsToday ?? 0).toLocaleString()}
                <span className="ml-1 text-xs font-medium text-stone-500 dark:text-stone-400">ครั้ง</span>
              </p>
              <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
                คลิกจากเว็บ {(analytics?.today.profileClicks ?? 0).toLocaleString()} · ดูสินค้า{" "}
                {(analytics?.today.productViews ?? 0).toLocaleString()}
              </p>
            </>
          ) : igInsights?.insightsAvailable && igInsights.reachToday ? (
            <>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#181715] sm:text-3xl dark:text-[#F5F2EB]">
                {igInsights.reachToday.total.toLocaleString()}
                <span className="ml-1 text-xs font-medium text-stone-500 dark:text-stone-400">บัญชี</span>
              </p>
              <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
                ติดตาม {igInsights.reachToday.followers.toLocaleString()} · ไม่ติดตาม{" "}
                {igInsights.reachToday.nonFollowers.toLocaleString()}
              </p>
            </>
          ) : (
            <>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#181715] sm:text-3xl dark:text-[#F5F2EB]">
                {(analytics?.today.profileVisitors ?? 0).toLocaleString()}
                <span className="ml-1 text-xs font-medium text-stone-500 dark:text-stone-400">คน</span>
              </p>
              <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
                คลิกโปรไฟล์ {(analytics?.today.profileClicks ?? 0).toLocaleString()} ครั้ง · ดูสินค้า{" "}
                {(analytics?.today.productViews ?? 0).toLocaleString()} ครั้ง
              </p>
            </>
          )}
        </div>

        {/* Card 3: Cart Metrics Today (Items + Users) */}
        <div className="rounded-2xl border border-amber-200/80 bg-white p-3.5 shadow-2xs dark:border-amber-900/50 dark:bg-[#191816]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
              หยิบใส่ตะกร้าวันนี้
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
              <ShoppingBag className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-1.5 font-display text-2xl font-semibold text-[#181715] sm:text-3xl dark:text-[#F5F2EB]">
            {(analytics?.today.cartItemsAdded ?? 0).toLocaleString()}
            <span className="ml-1 text-xs font-medium text-stone-500 dark:text-stone-400">ตัว</span>
            <span className="mx-1.5 text-sm font-normal text-stone-300 dark:text-stone-600">·</span>
            <span className="text-lg sm:text-xl">
              {(analytics?.today.cartUsers ?? 0).toLocaleString()}
            </span>
            <span className="ml-1 text-xs font-medium text-stone-500 dark:text-stone-400">คน</span>
          </p>
          <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
            รวม {queryDays} วัน {(analytics?.rangeTotals.cartItemsAdded ?? 0).toLocaleString()} ตัว
            ({(analytics?.rangeTotals.cartUsers ?? 0).toLocaleString()} คน)
          </p>
        </div>

        {/* Card 4: Checkout & Live Orders Today */}
        <div className="rounded-2xl border border-sky-200/80 bg-white p-3.5 shadow-2xs dark:border-sky-900/50 dark:bg-[#191816]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
              สั่งซื้อ & ออเดอร์วันนี้
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
              <PackageCheck className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-1.5 font-display text-2xl font-semibold text-[#181715] sm:text-3xl dark:text-[#F5F2EB]">
            {(orderStats?.todayOrders ?? 0).toLocaleString()}
            <span className="ml-1 text-xs font-medium text-stone-500 dark:text-stone-400">
              ออเดอร์
            </span>
          </p>
          <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
            รอโอน {orderStats?.pendingPaymentNow ?? 0} · รอยืนยัน{" "}
            {orderStats?.pendingReviewNow ?? 0} · กดจ่าย{" "}
            {(analytics?.today.checkoutStarts ?? 0).toLocaleString()}
          </p>
        </div>
      </div>

      {/* ==================== INTERACTIVE ANALYTICS CHART ==================== */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-3.5 shadow-2xs sm:p-5 dark:border-[#2C2A26] dark:bg-[#191816]">
        {/* Chart Controls Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
                กราฟติดตามผู้เข้าชม & การหยิบใส่ตะกร้า
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
              {metricMeta.title} · แตะที่แท่งกราฟเพื่อดูรายละเอียดแต่ละช่วงเวลา
            </p>
          </div>

          {/* Range Switcher */}
          <div className="inline-flex rounded-xl border border-[#E6E0D5] bg-[#FAF8F4] p-1 text-[11px] font-medium dark:border-[#302D29] dark:bg-[#22201D]">
            {(
              [
                { id: "today", label: "วันนี้ (รายชม.)" },
                { id: "7", label: "7 วัน" },
                { id: "14", label: "14 วัน" },
                { id: "30", label: "30 วัน" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRangeMode(opt.id)}
                className={`rounded-lg px-2.5 py-1.5 transition ${
                  rangeMode === opt.id
                    ? "bg-[#181715] text-white shadow-2xs dark:bg-[#F3EFE8] dark:text-[#111110]"
                    : "text-stone-600 hover:text-[#181715] dark:text-stone-400 dark:hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Metric Switcher Pills */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "visitors", label: "คนเข้าเว็บ", icon: Users },
              { id: "cart", label: "หยิบใส่ตะกร้า", icon: ShoppingBag },
              { id: "profile", label: "ดูโปรไฟล์ & สินค้า (เว็บ)", icon: Eye },
              ...(igInsights?.insightsAvailable && igInsights.dailyReachSeries.length > 0
                ? [{ id: "ig_reach" as const, label: "IG Reach (แอป)", icon: Instagram }]
                : []),
            ] as const
          ).map((m) => {
            const Icon = m.icon;
            const active = metric === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMetric(m.id);
                  if (m.id === "ig_reach" && rangeMode === "today") {
                    setRangeMode("14");
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-[#181715] bg-[#181715] text-white dark:border-[#F3EFE8] dark:bg-[#F3EFE8] dark:text-[#111110]"
                    : "border-[#DFD8CC] bg-white text-stone-700 hover:border-[#181715] dark:border-[#34312D] dark:bg-[#22201D] dark:text-stone-300"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>

        {/* Selected Bar Interactive Callout */}
        {activeBar && (
          <div className="mt-3.5 flex flex-col gap-2 rounded-xl border border-[#ECE6DC] bg-[#FAF8F4] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-[#2E2B27] dark:bg-[#22201D]">
            <div className="flex items-center gap-2">
              <span
                className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${metricMeta.badgeClass}`}
              >
                {activeBar.label}
              </span>
              <span className="font-display text-sm font-semibold text-[#181715] dark:text-[#F5F2EB]">
                {activeBar.primaryValue.toLocaleString()} {metricMeta.unit}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-600 dark:text-stone-300">
              {activeBar.detailLines.map((d) => (
                <span key={d.label}>
                  <span className="text-stone-400 dark:text-stone-500">{d.label}:</span>{" "}
                  <strong className="font-medium text-[#181715] dark:text-stone-100">
                    {d.value}
                  </strong>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Responsive Bar Chart Canvas */}
        <div className="mt-4 overflow-x-auto pb-1">
          <div className="relative min-w-[320px]">
            {/* Horizontal Guide Lines */}
            <div className="pointer-events-none absolute inset-x-0 top-0 bottom-7 flex flex-col justify-between">
              {[1, 0.75, 0.5, 0.25, 0].map((ratio) => {
                const tickVal = Math.round(maxBarValue * ratio);
                return (
                  <div key={ratio} className="flex items-center gap-2">
                    <span className="w-8 shrink-0 text-right font-display text-[10px] font-semibold text-stone-400 dark:text-stone-500">
                      {tickVal.toLocaleString()}
                    </span>
                    <div className="h-px flex-1 border-b border-dashed border-[#ECE6DC] dark:border-[#2C2A26]" />
                  </div>
                );
              })}
            </div>

            {/* Bars Row */}
            <div className="relative z-10 flex h-48 items-end gap-1 pt-2 pb-7 pl-10 sm:h-56 sm:gap-1.5">
              {chartBars.map((bar) => {
                const heightPct =
                  bar.primaryValue > 0
                    ? Math.max(6, Math.round((bar.primaryValue / maxBarValue) * 100))
                    : 2;
                const isSelected = activeBar?.key === bar.key;

                return (
                  <button
                    key={bar.key}
                    type="button"
                    onClick={() => setSelectedBarKey(bar.key)}
                    onMouseEnter={() => setSelectedBarKey(bar.key)}
                    aria-label={`${bar.label}: ${bar.primaryValue} ${metricMeta.unit}`}
                    className="group relative flex h-full flex-1 flex-col items-center justify-end focus:outline-none"
                  >
                    {(isSelected || (chartBars.length <= 14 && bar.primaryValue > 0)) && (
                      <span
                        className={`mb-1 font-display text-[9.5px] font-semibold transition ${
                          isSelected
                            ? "text-[#181715] dark:text-white"
                            : "text-stone-400 dark:text-stone-500"
                        }`}
                      >
                        {bar.primaryValue >= 1000
                          ? `${(bar.primaryValue / 1000).toFixed(1)}k`
                          : bar.primaryValue}
                      </span>
                    )}

                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full max-w-[34px] rounded-t-md bg-gradient-to-t transition-all duration-200 ${
                        bar.primaryValue === 0
                          ? "from-stone-200 to-stone-200 opacity-50 dark:from-[#2C2A26] dark:to-[#2C2A26]"
                          : isSelected
                          ? `${metricMeta.barActiveClass} ring-2 ring-[#181715]/25 dark:ring-white/30`
                          : `${metricMeta.barClass} opacity-80 group-hover:opacity-100`
                      }`}
                    />

                    <span
                      className={`absolute -bottom-6 whitespace-nowrap text-[9.5px] font-semibold ${
                        bar.isCurrent
                          ? "font-semibold text-emerald-700 dark:text-emerald-400"
                          : "text-stone-400 dark:text-stone-500"
                      }`}
                    >
                      {bar.shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ==================== INSTAGRAM APP INSIGHTS + TOP CART PRODUCTS ==================== */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* IG App & Profile Views Card */}
        <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs lg:col-span-6 dark:border-[#2C2A26] dark:bg-[#191816]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#833AB4] via-[#E1306C] to-[#F77737] text-white">
                <Instagram className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#181715] dark:text-[#F5F2EB]">
                  โปรไฟล์ @{igInsights?.username || "sapapsupap.store"} (แอป IG + เว็บ)
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  นับทั้งคนค้นหาในแอป IG (ผู้ติดตาม & ไม่ติดตาม) และคลิกจากเว็บ
                </p>
              </div>
            </div>
            {igInsights?.followersCount !== null && igInsights?.followersCount !== undefined && (
              <span className="rounded-full bg-pink-50 px-2.5 py-1 text-[11px] font-semibold text-pink-700 dark:bg-pink-950/50 dark:text-pink-300">
                {igInsights.followersCount.toLocaleString()} ผู้ติดตาม
              </span>
            )}
          </div>

          {/* Live IG App Insights when permission is granted */}
          {igInsights?.insightsAvailable ? (
            <div className="mt-3.5 space-y-2.5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {igInsights.profileViewsSupported && (
                  <div className="rounded-xl border border-pink-200/80 bg-pink-50/70 p-2.5 dark:border-pink-900/50 dark:bg-pink-950/30">
                    <p className="text-[10px] font-medium text-pink-700 dark:text-pink-300">
                      ดูโปรไฟล์ในแอป ({igInsights.rangeDays} วัน)
                    </p>
                    <p className="mt-0.5 font-display text-lg font-semibold text-[#181715] dark:text-[#F5F2EB]">
                      {(igInsights.profileViewsRange ?? 0).toLocaleString()}
                    </p>
                    <p className="text-[10px] text-stone-500 dark:text-stone-400">
                      วันนี้ {(igInsights.profileViewsToday ?? 0).toLocaleString()} ครั้ง
                    </p>
                  </div>
                )}

                <div className="rounded-xl border border-[#ECE6DC] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
                  <p className="text-[10px] font-medium text-stone-500 dark:text-stone-400">
                    ผู้ติดตามใหม่ ({igInsights.rangeDays} วัน)
                  </p>
                  <p className="mt-0.5 font-display text-lg font-semibold text-emerald-700 dark:text-emerald-300">
                    {igInsights.newFollowersRange !== null
                      ? `+${igInsights.newFollowersRange.toLocaleString()}`
                      : (igInsights.profileLinksTapsRange ?? 0).toLocaleString()}
                  </p>
                  <p className="text-[10px] text-stone-500 dark:text-stone-400">
                    {igInsights.unfollowsRange !== null
                      ? `เลิกติดตาม -${igInsights.unfollowsRange.toLocaleString()}`
                      : "Bio Link Taps"}
                  </p>
                </div>

                <div className="rounded-xl border border-[#ECE6DC] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
                  <p className="text-[10px] font-medium text-stone-500 dark:text-stone-400">
                    บัญชีที่มีส่วนร่วม ({igInsights.rangeDays} วัน)
                  </p>
                  <p className="mt-0.5 font-display text-lg font-semibold text-[#181715] dark:text-[#F5F2EB]">
                    {(igInsights.accountsEngagedRange ?? 0).toLocaleString()}
                  </p>
                  <p className="text-[10px] text-stone-500 dark:text-stone-400">
                    ไลก์ / เม้นต์ / แชร์ / เซฟ
                  </p>
                </div>
              </div>

              {/* Today + Range Follower vs Non-Follower Split Bars */}
              {igInsights.reachToday && (
                <FollowSplitBar
                  label="เข้าถึงบัญชี IG วันนี้ (Reach วันนี้)"
                  data={igInsights.reachToday}
                  unit="บัญชี"
                />
              )}
              {igInsights.reachRange && (
                <FollowSplitBar
                  label={`คนเข้าถึงบัญชี IG (Reach · ${igInsights.rangeDays} วันล่าสุด)`}
                  data={igInsights.reachRange}
                  unit="บัญชี"
                />
              )}
              {igInsights.viewsRange && (
                <FollowSplitBar
                  label={`ยอดรับชมรวมบนแอป IG (Views · ${igInsights.rangeDays} วันล่าสุด)`}
                  data={igInsights.viewsRange}
                  unit="ครั้ง"
                />
              )}
            </div>
          ) : (
            <div className="mt-3.5 rounded-xl border border-dashed border-pink-200 bg-pink-50/40 p-3 dark:border-pink-900/50 dark:bg-pink-950/20">
              <div className="flex items-start gap-2">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-pink-600 dark:text-pink-400" />
                <div className="text-[11px] leading-relaxed text-stone-700 dark:text-stone-300">
                  <p className="font-medium text-[#181715] dark:text-white">
                    พร้อมดึงสถิติจากแอป IG (แยกผู้ติดตาม & ไม่ติดตาม) ทันทีเมื่อเพิ่มสิทธิ์
                  </p>
                  <p className="mt-0.5 text-stone-500 dark:text-stone-400">
                    เพิ่มสิทธิ์{" "}
                    <code className="rounded bg-white px-1.5 py-0.5 font-medium text-pink-700 dark:bg-[#191816] dark:text-pink-300">
                      instagram_manage_insights
                    </code>{" "}
                    ใน Meta Token แล้วอัปเดต{" "}
                    <code className="rounded bg-white px-1 py-0.5 font-semibold dark:bg-[#191816]">
                      IG_ACCESS_TOKEN
                    </code>{" "}
                    — หน้านี้จะแสดงยอดค้นหา/เข้าชมในแอป IG แยกผู้ติดตามกับไม่ติดตามอัตโนมัติทันที
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Web -> IG Click & Product View Counters (Always Live) */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-[#ECE6DC] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
              <p className="text-[10px] font-semibold text-stone-500 dark:text-stone-400">
                เว็บ → โปรไฟล์ (วันนี้)
              </p>
              <p className="mt-0.5 font-display text-lg font-semibold text-[#181715] dark:text-[#F5F2EB]">
                {(analytics?.today.profileVisitors ?? 0).toLocaleString()}{" "}
                <span className="text-[10px] font-semibold text-stone-500">คน</span>
              </p>
              <p className="text-[10px] text-stone-500 dark:text-stone-400">
                {(analytics?.today.profileClicks ?? 0).toLocaleString()} คลิก
              </p>
            </div>

            <div className="rounded-xl border border-[#ECE6DC] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
              <p className="text-[10px] font-semibold text-stone-500 dark:text-stone-400">
                เว็บ → โปรไฟล์ ({queryDays} วัน)
              </p>
              <p className="mt-0.5 font-display text-lg font-semibold text-[#181715] dark:text-[#F5F2EB]">
                {(analytics?.rangeTotals.profileVisitors ?? 0).toLocaleString()}{" "}
                <span className="text-[10px] font-semibold text-stone-500">คน</span>
              </p>
              <p className="text-[10px] text-stone-500 dark:text-stone-400">
                {(analytics?.rangeTotals.profileClicks ?? 0).toLocaleString()} คลิก
              </p>
            </div>

            <div className="rounded-xl border border-[#ECE6DC] bg-[#FAF8F4] p-2.5 dark:border-[#2E2B27] dark:bg-[#22201D]">
              <p className="text-[10px] font-semibold text-stone-500 dark:text-stone-400">
                เปิดดูสินค้า (วันนี้)
              </p>
              <p className="mt-0.5 font-display text-lg font-semibold text-[#181715] dark:text-[#F5F2EB]">
                {(analytics?.today.productViews ?? 0).toLocaleString()}{" "}
                <span className="text-[10px] font-semibold text-stone-500">ครั้ง</span>
              </p>
              <p className="text-[10px] text-stone-500 dark:text-stone-400">
                {(analytics?.today.productViewers ?? 0).toLocaleString()} คน
              </p>
            </div>
          </div>
        </div>

        {/* Top Cart Products Card */}
        <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs lg:col-span-6 dark:border-[#2C2A26] dark:bg-[#191816]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                <TrendingUp className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#181715] dark:text-[#F5F2EB]">
                  สินค้าที่ถูกหยิบใส่ตะกร้ามากที่สุด ({queryDays} วันล่าสุด)
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  ช่วยดูว่าตัวไหนคนสนใจเยอะ แต่ยังไม่กดโอน
                </p>
              </div>
            </div>
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
              รวม {(analytics?.rangeTotals.cartItemsAdded ?? 0).toLocaleString()} ตัว
            </span>
          </div>

          {!analytics?.topCartProducts || analytics.topCartProducts.length === 0 ? (
            <div className="mt-4 flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#DFD8CC] bg-[#FAF8F4] px-4 py-8 text-center dark:border-[#302D29] dark:bg-[#22201D]">
              <ShoppingBag className="h-7 w-7 text-stone-300 dark:text-stone-600" />
              <p className="mt-2 text-xs font-medium text-stone-600 dark:text-stone-300">
                ยังไม่มีประวัติการหยิบสินค้าใส่ตะกร้าในช่วงนี้
              </p>
              <p className="mt-0.5 text-[11px] text-stone-400 dark:text-stone-500">
                เมื่อลูกค้ากดเพิ่มสินค้าลงตะกร้าบนหน้าเว็บ สถิติจะขึ้นที่นี่ทันที
              </p>
            </div>
          ) : (
            <div className="mt-3.5 space-y-2">
              {(() => {
                const topMax = Math.max(
                  ...analytics.topCartProducts.map((p) => p.addCount),
                  1
                );
                return analytics.topCartProducts.map((item, idx) => {
                  const pct = Math.max(10, Math.round((item.addCount / topMax) * 100));
                  return (
                    <div
                      key={item.productCode}
                      className="rounded-xl border border-[#EFEAE0] bg-[#FAF8F4] px-3 py-2 dark:border-[#2C2A26] dark:bg-[#22201D]"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-full font-display text-[10px] font-semibold ${
                              idx === 0
                                ? "bg-amber-500 text-white"
                                : idx === 1
                                ? "bg-stone-700 text-white dark:bg-stone-300 dark:text-[#111110]"
                                : "bg-stone-200 text-stone-700 dark:bg-[#302D29] dark:text-stone-300"
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <span className="font-display font-semibold text-[#181715] dark:text-[#F5F2EB]">
                            {item.productCode}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-medium">
                          <span className="text-amber-700 dark:text-amber-300">
                            หยิบ {item.addCount} ครั้ง
                          </span>
                          <span className="text-stone-400">·</span>
                          <span className="text-stone-600 dark:text-stone-300">
                            {item.uniqueUsers} คน
                          </span>
                        </div>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone-200/80 dark:bg-[#302D29]">
                        <div
                          style={{ width: `${pct}%` }}
                          className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-400"
                        />
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>
      </div>

      {/* ==================== HISTORICAL DAILY STATS TABLE ==================== */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-[#181715] dark:text-stone-200" />
            <h3 className="text-sm font-bold text-[#181715] dark:text-[#F5F2EB]">
              สถิติย้อนหลังรายวัน ({queryDays} วันล่าสุด)
            </h3>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 dark:text-stone-400">
            <Activity className="h-3.5 w-3.5 text-emerald-500" />
            <span>บันทึกอัตโนมัติในฐานข้อมูล Supabase</span>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#ECE6DC] text-[11px] font-medium text-stone-500 dark:border-[#2C2A26] dark:text-stone-400">
                <th className="py-2 pr-3">วันที่</th>
                <th className="px-2 py-2 text-right">คนเข้าเว็บ</th>
                <th className="px-2 py-2 text-right">เปิดหน้าเว็บ</th>
                <th className="px-2 py-2 text-right">ดูโปรไฟล์ (เว็บ)</th>
                {igInsights?.insightsAvailable && (
                  <th className="px-2 py-2 text-right">IG Reach (แอป)</th>
                )}
                <th className="px-2 py-2 text-right">ดูสินค้า</th>
                <th className="px-2 py-2 text-right">ใส่ตะกร้า (ตัว/คน)</th>
                <th className="py-2 pl-2 text-right">กดชำระเงิน</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2EDE4] dark:divide-[#262421]">
              {reversedDailyHistory.map((row) => {
                const isToday = row.date === analytics?.todayDate;
                const reachDay = igReachByDate.get(row.date);
                return (
                  <tr
                    key={row.date}
                    className={
                      isToday
                        ? "bg-emerald-50/60 font-medium dark:bg-emerald-950/25"
                        : "hover:bg-[#FAF8F4] dark:hover:bg-[#22201D]/60"
                    }
                  >
                    <td className="py-2 pr-3 whitespace-nowrap text-[#181715] dark:text-[#F5F2EB]">
                      {formatThaiShortDate(row.date)}
                      {isToday && (
                        <span className="ml-1.5 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9.5px] font-semibold text-white">
                          วันนี้
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right font-display font-medium text-[#181715] dark:text-stone-100">
                      {row.uniqueVisitors.toLocaleString()}
                    </td>
                    <td className="px-2 py-2 text-right font-display text-stone-600 dark:text-stone-300">
                      {row.pageViews.toLocaleString()}
                    </td>
                    <td className="px-2 py-2 text-right font-display text-pink-700 dark:text-pink-300">
                      {row.profileVisitors.toLocaleString()}{" "}
                      <span className="text-[10px] text-stone-400">({row.profileClicks})</span>
                    </td>
                    {igInsights?.insightsAvailable && (
                      <td className="px-2 py-2 text-right font-display font-medium text-fuchsia-700 dark:text-fuchsia-300">
                        {reachDay !== undefined ? reachDay.toLocaleString() : "-"}
                      </td>
                    )}
                    <td className="px-2 py-2 text-right font-display text-stone-600 dark:text-stone-300">
                      {row.productViews.toLocaleString()}
                    </td>
                    <td className="px-2 py-2 text-right font-display font-medium text-amber-700 dark:text-amber-300">
                      {row.cartItemsAdded.toLocaleString()} ตัว{" "}
                      <span className="font-normal text-stone-400">({row.cartUsers} คน)</span>
                    </td>
                    <td className="py-2 pl-2 text-right font-display text-sky-700 dark:text-sky-300">
                      {row.checkoutStarts.toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
