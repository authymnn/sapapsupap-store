"use client";

const VISITOR_STORAGE_KEY = "sapap_vid_v1";

let cachedVisitorId: string | null = null;

export type ClientAnalyticsEventType =
  | "page_view"
  | "profile_click"
  | "product_view"
  | "add_to_cart"
  | "checkout_start";

function generateVisitorId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : `${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
  return `v_${Date.now().toString(36)}_${rand}`;
}

export function getAnalyticsVisitorId(): string | null {
  if (typeof window === "undefined") return null;
  if (cachedVisitorId) return cachedVisitorId;

  try {
    const existing = window.localStorage.getItem(VISITOR_STORAGE_KEY);
    if (existing && existing.length >= 6 && existing.length <= 80) {
      cachedVisitorId = existing;
      return existing;
    }
    const created = generateVisitorId();
    window.localStorage.setItem(VISITOR_STORAGE_KEY, created);
    cachedVisitorId = created;
    return created;
  } catch {
    try {
      const existing = window.sessionStorage.getItem(VISITOR_STORAGE_KEY);
      if (existing && existing.length >= 6 && existing.length <= 80) {
        cachedVisitorId = existing;
        return existing;
      }
      const created = generateVisitorId();
      window.sessionStorage.setItem(VISITOR_STORAGE_KEY, created);
      cachedVisitorId = created;
      return created;
    } catch {
      cachedVisitorId = generateVisitorId();
      return cachedVisitorId;
    }
  }
}

function detectDeviceType(): "mobile" | "desktop" {
  if (typeof window === "undefined") return "mobile";
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (window.innerWidth < 768 || /Mobi|Android|iPhone|iPad|iPod|Instagram|Line/i.test(ua)) {
    return "mobile";
  }
  return "desktop";
}

function shouldSkipTracking(): boolean {
  if (typeof window === "undefined") return true;
  if (window.location.pathname.startsWith("/admin")) return true;
  return false;
}

function sendPayload(payload: Record<string, unknown>): void {
  if (shouldSkipTracking()) return;
  try {
    void fetch("/api/analytics/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {
      // swallow analytics network errors silently
    });
  } catch {
    // ignore
  }
}

export function trackAnalyticsEvent(
  eventType: ClientAnalyticsEventType,
  extra?: {
    productId?: string;
    productCode?: string;
    path?: string;
  }
): void {
  if (shouldSkipTracking()) return;
  const visitorId = getAnalyticsVisitorId();
  if (!visitorId) return;

  sendPayload({
    visitorId,
    eventType,
    currentPath: extra?.path || window.location.pathname || "/",
    deviceType: detectDeviceType(),
    ...(extra?.productId ? { productId: extra.productId } : {}),
    ...(extra?.productCode ? { productCode: extra.productCode } : {}),
  });
}

export function sendAnalyticsHeartbeat(path?: string): void {
  if (shouldSkipTracking()) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  const visitorId = getAnalyticsVisitorId();
  if (!visitorId) return;

  sendPayload({
    visitorId,
    heartbeatOnly: true,
    currentPath: path || window.location.pathname || "/",
    deviceType: detectDeviceType(),
  });
}
