import { NextResponse } from "next/server";
import { getCustomerByPhone, normalizeThaiPhone } from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Lightweight per-IP sliding window rate limiter (15 lookups / 60s) to prevent phone enumeration
const ipHits = new Map<string, number[]>();
const WINDOW_MS = 60_000;
const MAX_HITS_PER_WINDOW = 15;

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const list = (ipHits.get(ip) ?? []).filter((ts) => now - ts < WINDOW_MS);
  if (list.length >= MAX_HITS_PER_WINDOW) {
    ipHits.set(ip, list);
    return true;
  }
  list.push(now);
  ipHits.set(ip, list);
  if (ipHits.size > 2000) {
    ipHits.clear();
  }
  return false;
}

export async function POST(req: Request) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";
    if (isRateLimited(ip)) {
      return NextResponse.json(
        { ok: false, error: "ค้นหาบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่ครับ" },
        { status: 429 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as { phone?: string };
    const normalized = normalizeThaiPhone(body.phone || "");
    if (!normalized) {
      return NextResponse.json(
        { ok: false, found: false, error: "กรุณากรอกเบอร์โทรศัพท์ 10 หลัก (ขึ้นต้นด้วย 0)" },
        { status: 400 }
      );
    }

    const profile = await getCustomerByPhone(normalized);
    if (!profile) {
      return NextResponse.json({
        ok: true,
        found: false,
        phone: normalized,
      });
    }

    return NextResponse.json({
      ok: true,
      found: true,
      customer: {
        phone: profile.phone,
        name: profile.name,
        address: profile.address,
        postalCode: profile.postalCode ?? "",
        igHandle: profile.igHandle ?? "",
        hasIgChat: Boolean(profile.igScopedId),
        orderCount: profile.orderCount,
      },
    });
  } catch (err) {
    console.error("[Customer Lookup] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถค้นหาข้อมูลลูกค้าได้ในขณะนี้" },
      { status: 500 }
    );
  }
}
