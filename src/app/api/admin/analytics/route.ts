import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { expireStalePendingOrders } from "@/lib/order-expiry";
import {
  getWebAnalyticsDashboard,
  listWebOrders,
  type WebOrderRecord,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

export interface IgFollowBreakdown {
  total: number;
  followers: number;
  nonFollowers: number;
  unknown: number;
}

export interface IgDailyReachPoint {
  date: string;
  reach: number;
}

export interface IgProfileInsightsResult {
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
  dailyReachSeries: IgDailyReachPoint[];
  missingPermission: boolean;
  note: string;
}

interface RawInsightMetric {
  name?: string;
  values?: Array<{ value?: number; end_time?: string }>;
  total_value?: {
    value?: number;
    breakdowns?: Array<{
      dimension_keys?: string[];
      results?: Array<{
        dimension_values?: string[];
        value?: number;
      }>;
    }>;
  };
}

const igInsightsCache = new Map<
  number,
  { fetchedAt: number; data: IgProfileInsightsResult }
>();
const IG_INSIGHTS_CACHE_MS = 10 * 60 * 1000; // 10 minutes

function parseTotalValue(metric?: RawInsightMetric): number | null {
  if (!metric) return null;
  if (typeof metric.total_value?.value === "number") {
    return metric.total_value.value;
  }
  if (Array.isArray(metric.values) && metric.values.length > 0) {
    return metric.values.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
  }
  return null;
}

function parseFollowBreakdown(metric?: RawInsightMetric): IgFollowBreakdown | null {
  if (!metric?.total_value) return null;
  let followers = 0;
  let nonFollowers = 0;
  let unknown = 0;
  let sawBreakdown = false;

  for (const bd of metric.total_value.breakdowns || []) {
    for (const row of bd.results || []) {
      const dim = String(row.dimension_values?.[0] || "").toUpperCase();
      const val = Number(row.value) || 0;
      sawBreakdown = true;
      if (dim === "FOLLOWER") {
        followers += val;
      } else if (dim === "NON_FOLLOWER") {
        nonFollowers += val;
      } else {
        unknown += val;
      }
    }
  }

  const rawTotal =
    typeof metric.total_value.value === "number"
      ? metric.total_value.value
      : followers + nonFollowers + unknown;

  if (!sawBreakdown && typeof metric.total_value.value !== "number") {
    return null;
  }

  return {
    total: rawTotal,
    followers,
    nonFollowers,
    unknown,
  };
}

function parseFollowsAndUnfollows(metric?: RawInsightMetric): {
  follows: number | null;
  unfollows: number | null;
} {
  if (!metric?.total_value) return { follows: null, unfollows: null };
  let follows = 0;
  let unfollows = 0;
  let found = false;

  for (const bd of metric.total_value.breakdowns || []) {
    for (const row of bd.results || []) {
      const dim = String(row.dimension_values?.[0] || "").toUpperCase();
      const val = Number(row.value) || 0;
      found = true;
      if (dim === "FOLLOWER" || dim === "FOLLOW") {
        follows += val;
      } else if (dim === "NON_FOLLOWER" || dim === "UNFOLLOW") {
        unfollows += val;
      }
    }
  }

  if (!found && typeof metric.total_value.value === "number") {
    return { follows: metric.total_value.value, unfollows: null };
  }
  return found ? { follows, unfollows } : { follows: null, unfollows: null };
}

async function callGraphInsights(
  url: string
): Promise<{ ok: boolean; status: number; data: RawInsightMetric[]; errorCode?: number; errorMsg?: string }> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(6500),
    });
    const json = (await res.json().catch(() => null)) as {
      data?: RawInsightMetric[];
      error?: { code?: number; message?: string };
    } | null;

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: [],
        errorCode: json?.error?.code,
        errorMsg: json?.error?.message,
      };
    }
    return {
      ok: true,
      status: res.status,
      data: Array.isArray(json?.data) ? json.data : [],
    };
  } catch {
    return { ok: false, status: 0, data: [] };
  }
}

function getStartOfTodayBkkSec(): number {
  const nowMs = Date.now();
  const bkkOffsetMs = 7 * 60 * 60 * 1000;
  const bkkDateStr = new Date(nowMs + bkkOffsetMs).toISOString().slice(0, 10);
  const startUtcMs = Date.parse(`${bkkDateStr}T00:00:00+07:00`);
  return Math.floor(startUtcMs / 1000);
}

async function fetchIgProfileInsights(days: number): Promise<IgProfileInsightsResult> {
  // Meta Insights API caps range queries at 30 days max
  const rangeDays = Math.min(Math.max(Math.round(days) || 14, 1), 29);
  const now = Date.now();
  const cached = igInsightsCache.get(rangeDays);
  if (cached && now - cached.fetchedAt < IG_INSIGHTS_CACHE_MS) {
    return cached.data;
  }

  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const userId = process.env.IG_USER_ID?.trim();
  const username = (process.env.IG_USERNAME || "sapapsupap.store").replace(/^@/, "");

  const emptyBase: IgProfileInsightsResult = {
    connected: Boolean(token && userId),
    username,
    followersCount: null,
    mediaCount: null,
    insightsAvailable: false,
    rangeDays,
    profileViewsToday: null,
    profileViewsRange: null,
    profileViewsSupported: false,
    profileLinksTapsRange: null,
    accountsEngagedRange: null,
    newFollowersRange: null,
    unfollowsRange: null,
    reachToday: null,
    reachRange: null,
    viewsToday: null,
    viewsRange: null,
    dailyReachSeries: [],
    missingPermission: false,
    note: "กำลังนับยอดคลิกเข้าดูโปรไฟล์ IG จากหน้าเว็บแบบเรียลไทม์",
  };

  if (!token || !userId) {
    return emptyBase;
  }

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  const nowSec = Math.floor(now / 1000);
  const todayStartSec = getStartOfTodayBkkSec();
  const todayUntilSec = Math.max(nowSec, todayStartSec + 60);
  const rangeSinceSec = nowSec - rangeDays * 24 * 60 * 60;
  const tok = encodeURIComponent(token);
  const uid = encodeURIComponent(userId);

  // Run all Graph API calls independently in parallel so deprecation or missing permission on one metric never breaks the others
  const [
    profileRes,
    rangeFollowRes,
    todayFollowRes,
    rangeExtrasRes,
    profileViewsRangeRes,
    profileViewsTodayRes,
    dailyReachRes,
  ] = await Promise.all([
    fetch(`${baseHost}/${uid}?fields=username,followers_count,media_count&access_token=${tok}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5500),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null) as Promise<{
      username?: string;
      followers_count?: number;
      media_count?: number;
    } | null>,
    // 1. Reach & Views with FOLLOWER vs NON_FOLLOWER breakdown (selected range)
    callGraphInsights(
      `${baseHost}/${uid}/insights?metric=reach,views&period=day&metric_type=total_value&breakdown=follow_type&since=${rangeSinceSec}&until=${nowSec}&access_token=${tok}`
    ),
    // 2. Reach & Views with FOLLOWER vs NON_FOLLOWER breakdown (Today)
    callGraphInsights(
      `${baseHost}/${uid}/insights?metric=reach,views&period=day&metric_type=total_value&breakdown=follow_type&since=${todayStartSec}&until=${todayUntilSec}&access_token=${tok}`
    ),
    // 3. Profile Link Taps + Accounts Engaged + Follows/Unfollows (selected range)
    callGraphInsights(
      `${baseHost}/${uid}/insights?metric=profile_links_taps,accounts_engaged,follows_and_unfollows&period=day&metric_type=total_value&since=${rangeSinceSec}&until=${nowSec}&access_token=${tok}`
    ),
    // 4. Direct Profile Views (selected range, total_value)
    callGraphInsights(
      `${baseHost}/${uid}/insights?metric=profile_views&period=day&metric_type=total_value&since=${rangeSinceSec}&until=${nowSec}&access_token=${tok}`
    ),
    // 5. Direct Profile Views (Today, total_value)
    callGraphInsights(
      `${baseHost}/${uid}/insights?metric=profile_views&period=day&metric_type=total_value&since=${todayStartSec}&until=${todayUntilSec}&access_token=${tok}`
    ),
    // 6. Daily Reach Time-Series for historical chart
    callGraphInsights(
      `${baseHost}/${uid}/insights?metric=reach&period=day&since=${rangeSinceSec}&until=${nowSec}&access_token=${tok}`
    ),
  ]);

  const resolvedUsername = profileRes?.username || username;
  const followersCount =
    typeof profileRes?.followers_count === "number" ? profileRes.followers_count : null;
  const mediaCount =
    typeof profileRes?.media_count === "number" ? profileRes.media_count : null;

  const findMetric = (list: RawInsightMetric[], name: string) =>
    list.find((m) => m.name === name);

  const reachRange = parseFollowBreakdown(findMetric(rangeFollowRes.data, "reach"));
  const viewsRange = parseFollowBreakdown(findMetric(rangeFollowRes.data, "views"));
  const reachToday = parseFollowBreakdown(findMetric(todayFollowRes.data, "reach"));
  const viewsToday = parseFollowBreakdown(findMetric(todayFollowRes.data, "views"));

  const profileLinksTapsRange = parseTotalValue(
    findMetric(rangeExtrasRes.data, "profile_links_taps")
  );
  const accountsEngagedRange = parseTotalValue(
    findMetric(rangeExtrasRes.data, "accounts_engaged")
  );
  const followDiff = parseFollowsAndUnfollows(
    findMetric(rangeExtrasRes.data, "follows_and_unfollows")
  );

  const profileViewsRange = parseTotalValue(
    findMetric(profileViewsRangeRes.data, "profile_views")
  );
  const profileViewsToday = parseTotalValue(
    findMetric(profileViewsTodayRes.data, "profile_views")
  );
  const profileViewsSupported =
    profileViewsRange !== null || profileViewsToday !== null;

  const dailyReachMetric = findMetric(dailyReachRes.data, "reach");
  const dailyReachSeries: IgDailyReachPoint[] = (dailyReachMetric?.values || [])
    .map((v) => {
      const dateStr = v.end_time ? toBkkDateString(v.end_time) : "";
      return {
        date: dateStr,
        reach: Number(v.value) || 0,
      };
    })
    .filter((pt) => Boolean(pt.date));

  const insightsAvailable = Boolean(
    reachRange ||
      viewsRange ||
      reachToday ||
      viewsToday ||
      profileViewsSupported ||
      accountsEngagedRange !== null ||
      dailyReachSeries.length > 0
  );

  const allErrors = [rangeFollowRes, rangeExtrasRes, profileViewsRangeRes]
    .map((r) => r.errorMsg || "")
    .join(" ");
  const missingPermission =
    !insightsAvailable &&
    (/permission|insights|(#10)|(#200)|not authorized/i.test(allErrors) ||
      rangeFollowRes.errorCode === 10 ||
      rangeFollowRes.errorCode === 200 ||
      !rangeFollowRes.ok);

  let note =
    "นับยอดคลิกเข้าดูโปรไฟล์ @sapapsupap.store จากหน้าเว็บเรียลไทม์แล้ว — หากเพิ่มสิทธิ์ instagram_manage_insights ใน Meta Token จะแสดงยอดจากแอป IG (ทั้งผู้ติดตามและไม่ติดตาม) อัตโนมัติทันที";
  if (insightsAvailable) {
    note = profileViewsSupported
      ? "เชื่อมต่อ Instagram Insights แล้ว — แสดงยอดจากแอป IG โดยตรง (นับทั้งคนค้นหาชื่อร้านในแอป ผู้ติดตาม และคนยังไม่ติดตาม)"
      : "เชื่อมต่อ Instagram Insights แล้ว — แสดงยอดเข้าถึง (Reach), ยอดรับชม (Views) แยกผู้ติดตาม/ไม่ติดตาม และยอดกดลิงก์หน้าโปรไฟล์จากแอป IG โดยตรง";
  }

  const result: IgProfileInsightsResult = {
    connected: true,
    username: resolvedUsername,
    followersCount,
    mediaCount,
    insightsAvailable,
    rangeDays,
    profileViewsToday,
    profileViewsRange,
    profileViewsSupported,
    profileLinksTapsRange,
    accountsEngagedRange,
    newFollowersRange: followDiff.follows,
    unfollowsRange: followDiff.unfollows,
    reachToday,
    reachRange,
    viewsToday,
    viewsRange,
    dailyReachSeries,
    missingPermission,
    note,
  };

  igInsightsCache.set(rangeDays, { fetchedAt: now, data: result });
  return result;
}

function toBkkDateString(iso: string): string {
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "";
  const bkk = new Date(ms + 7 * 60 * 60 * 1000);
  return bkk.toISOString().slice(0, 10);
}

function summarizeOrders(orders: WebOrderRecord[], todayDate: string, days: number) {
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;

  let pendingPaymentNow = 0;
  let pendingReviewNow = 0;
  let todayOrders = 0;
  let todayConfirmed = 0;
  let todayRevenue = 0;
  let rangeOrders = 0;
  let rangeConfirmed = 0;
  let rangeRevenue = 0;

  for (const o of orders) {
    if (o.status === "pending_payment") pendingPaymentNow += 1;
    if (o.status === "paid_pending_review" || o.status === "paid_verified") {
      pendingReviewNow += 1;
    }

    const bkkDate = toBkkDateString(o.createdAt);
    const createdMs = new Date(o.createdAt).getTime();

    if (bkkDate === todayDate) {
      if (o.status !== "cancelled") todayOrders += 1;
      if (o.status === "confirmed") {
        todayConfirmed += 1;
        todayRevenue += o.grandTotal || 0;
      }
    }

    if (Number.isFinite(createdMs) && createdMs >= cutoffMs) {
      if (o.status !== "cancelled") rangeOrders += 1;
      if (o.status === "confirmed") {
        rangeConfirmed += 1;
        rangeRevenue += o.grandTotal || 0;
      }
    }
  }

  return {
    pendingPaymentNow,
    pendingReviewNow,
    todayOrders,
    todayConfirmed,
    todayRevenue,
    rangeOrders,
    rangeConfirmed,
    rangeRevenue,
  };
}

export async function GET(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const { searchParams } = new URL(req.url);
    const rawDays = Number(searchParams.get("days") || "14");
    const days = Number.isFinite(rawDays)
      ? Math.min(Math.max(Math.round(rawDays), 1), 90)
      : 14;

    // Release expired 10-min pending locks so order counts stay accurate
    await expireStalePendingOrders().catch(() => {});

    const [analytics, orders, igInsights] = await Promise.all([
      getWebAnalyticsDashboard(days),
      listWebOrders(200),
      fetchIgProfileInsights(days),
    ]);

    const todayDate =
      analytics?.todayDate ||
      new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const orderStats = summarizeOrders(orders, todayDate, days);

    return NextResponse.json(
      {
        ok: true,
        analytics,
        orderStats,
        igInsights,
        fetchedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "โหลดข้อมูลสถิติเว็บไม่สำเร็จ",
      },
      { status: 500 }
    );
  }
}
