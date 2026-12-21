import { after, NextResponse } from "next/server";
import { maybeRunOpportunistic1hReminders } from "@/lib/ig-automation";
import {
  trackWebAnalyticsEvent,
  type WebAnalyticsEventType,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_EVENTS = new Set<WebAnalyticsEventType>([
  "page_view",
  "profile_click",
  "product_view",
  "add_to_cart",
  "checkout_start",
]);

const BOT_UA_PATTERN =
  /bot|crawler|spider|slurp|headlesschrome|lighthouse|pingdom|uptime|vercel-screenshot|facebookexternalhit|telegrambot|whatsapp|curl\/|wget\/|python-requests|go-http-client/i;

export async function POST(req: Request) {
  try {
    const ua = req.headers.get("user-agent") || "";
    // Allow Instagram & LINE in-app mobile browsers, ignore bots/crawlers
    if (BOT_UA_PATTERN.test(ua) && !/Instagram|Line\//i.test(ua)) {
      return NextResponse.json({ ok: true, ignored: "bot" }, { headers: { "Cache-Control": "no-store" } });
    }

    const body = (await req.json().catch(() => null)) as {
      visitorId?: unknown;
      eventType?: unknown;
      currentPath?: unknown;
      deviceType?: unknown;
      productId?: unknown;
      productCode?: unknown;
      heartbeatOnly?: unknown;
    } | null;

    if (!body || typeof body.visitorId !== "string") {
      return NextResponse.json({ ok: false, error: "invalid visitorId" }, { status: 400 });
    }

    const visitorId = body.visitorId.trim().slice(0, 80);
    if (visitorId.length < 4) {
      return NextResponse.json({ ok: false, error: "invalid visitorId" }, { status: 400 });
    }

    const currentPath =
      typeof body.currentPath === "string" && body.currentPath.trim()
        ? body.currentPath.trim().slice(0, 120)
        : "/";

    // Never track admin sessions
    if (currentPath.startsWith("/admin")) {
      return NextResponse.json({ ok: true, ignored: "admin" }, { headers: { "Cache-Control": "no-store" } });
    }

    const heartbeatOnly = Boolean(body.heartbeatOnly);
    let eventType: WebAnalyticsEventType | undefined;

    if (!heartbeatOnly) {
      if (
        typeof body.eventType !== "string" ||
        !ALLOWED_EVENTS.has(body.eventType as WebAnalyticsEventType)
      ) {
        return NextResponse.json({ ok: false, error: "invalid eventType" }, { status: 400 });
      }
      eventType = body.eventType as WebAnalyticsEventType;
    }

    const deviceType: "mobile" | "desktop" =
      body.deviceType === "desktop" ? "desktop" : "mobile";

    const productId =
      typeof body.productId === "string" && body.productId.trim()
        ? body.productId.trim().slice(0, 80)
        : undefined;
    const productCode =
      typeof body.productCode === "string" && body.productCode.trim()
        ? body.productCode.trim().slice(0, 40)
        : undefined;

    await trackWebAnalyticsEvent({
      visitorId,
      eventType,
      currentPath,
      deviceType,
      productId,
      productCode,
      heartbeatOnly,
    });

    if (eventType === "page_view") {
      after(async () => {
        await maybeRunOpportunistic1hReminders().catch(() => {});
      });
    }

    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { ok: false },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
