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

interface IgProfileInsightsResult {
  connected: boolean;
  username: string;
  followersCount: number | null;
  mediaCount: number | null;
  insightsAvailable: boolean;
  igProfileViewsToday: number | null;
  igProfileViews7d: number | null;
  note: string;
}

let cachedIgInsights: { fetchedAt: number; data: IgProfileInsightsResult } | null = null;
const IG_INSIGHTS_CACHE_MS = 10 * 60 * 1000; // 10 minutes

async function fetchIgProfileInsights(): Promise<IgProfileInsightsResult> {
  const now = Date.now();
  if (cachedIgInsights && now - cachedIgInsights.fetchedAt < IG_INSIGHTS_CACHE_MS) {
    return cachedIgInsights.data;
  }

  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const userId = process.env.IG_USER_ID?.trim();
  const username = (process.env.IG_USERNAME || "sapapsupap.store").replace(/^@/, "");

  const fallback: IgProfileInsightsResult = {
    connected: Boolean(token && userId),
    username,
    followersCount: null,
    mediaCount: null,
    insightsAvailable: false,
    igProfileViewsToday: null,
    igProfileViews7d: null,
    note: "กำลังนับยอดคลิกเข้าดูโปรไฟล์ IG จากหน้าเว็บแบบเรียลไทม์",
  };

  if (!token || !userId) {
    return fallback;
  }

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  let followersCount: number | null = null;
  let mediaCount: number | null = null;
  let resolvedUsername = username;

  try {
    const profileUrl = `${baseHost}/${encodeURIComponent(userId)}?fields=username,followers_count,media_count&access_token=${encodeURIComponent(token)}`;
    const profileRes = await fetch(profileUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (profileRes.ok) {
      const pJson = (await profileRes.json().catch(() => null)) as {
        username?: string;
        followers_count?: number;
        media_count?: number;
      } | null;
      if (pJson?.username) resolvedUsername = pJson.username;
      if (typeof pJson?.followers_count === "number") followersCount = pJson.followers_count;
      if (typeof pJson?.media_count === "number") mediaCount = pJson.media_count;
    }
  } catch {
    // non-fatal
  }

  let insightsAvailable = false;
  let igProfileViewsToday: number | null = null;
  let igProfileViews7d: number | null = null;
  let note =
    "นับยอดคลิกเข้าดูโปรไฟล์ @sapapsupap.store จากหน้าเว็บเรียลไทม์แล้ว (ยอดเข้าชมบนแอป IG ต้องเพิ่มสิทธิ์ instagram_manage_insights ใน Meta Token)";

  try {
    const sinceSec = Math.floor((Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000);
    const untilSec = Math.floor(Date.now() / 1000);
    const insightsUrl = `${baseHost}/${encodeURIComponent(userId)}/insights?metric=profile_views&period=day&since=${sinceSec}&until=${untilSec}&access_token=${encodeURIComponent(token)}`;
    const insRes = await fetch(insightsUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (insRes.ok) {
      const insJson = (await insRes.json().catch(() => null)) as {
        data?: Array<{
          name?: string;
          values?: Array<{ value?: number; end_time?: string }>;
          total_value?: { value?: number };
        }>;
      } | null;
      const metric = insJson?.data?.[0];
      if (metric) {
        const vals = Array.isArray(metric.values)
          ? metric.values
              .map((v) => Number(v.value ?? 0))
              .filter((n) => Number.isFinite(n))
          : [];
        if (vals.length > 0) {
          insightsAvailable = true;
          igProfileViewsToday = vals[vals.length - 1] ?? 0;
          igProfileViews7d = vals.reduce((acc, v) => acc + v, 0);
          note = "เชื่อมต่อ Instagram Insights สำเร็จ — แสดงยอดเข้าดูโปรไฟล์ทั้งจากหน้าเว็บและบนแอป IG";
        } else if (typeof metric.total_value?.value === "number") {
          insightsAvailable = true;
          igProfileViews7d = metric.total_value.value;
          note = "เชื่อมต่อ Instagram Insights สำเร็จ";
        }
      }
    }
  } catch {
    // non-fatal
  }

  const result: IgProfileInsightsResult = {
    connected: true,
    username: resolvedUsername,
    followersCount,
    mediaCount,
    insightsAvailable,
    igProfileViewsToday,
    igProfileViews7d,
    note,
  };
  cachedIgInsights = { fetchedAt: now, data: result };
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
      fetchIgProfileInsights(),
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
