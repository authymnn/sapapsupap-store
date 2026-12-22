import crypto from "node:crypto";

const PUBLIC_BASE_URL = "https://sapapsupap-store.vercel.app";

export interface IgQrCardParams {
  code: string; // Single code "L240.48" or comma-separated multi-item codes "L240.48, L240.50"
  price: number | null; // Subtotal of all items (before shipping)
  ship: number;
  q: number;
  count?: number; // Number of items in bundle (defaults to 1)
  title?: string;
  savedAddr?: string; // Returning customer's saved shipping preview (optional)
}

function getQrSigningSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.SUPABASE_BRIDGE_SECRET?.trim() ||
    process.env.IG_ACCESS_TOKEN?.trim()?.slice(0, 32) ||
    "sapapsupap-ig-qr-sign-2026"
  );
}

function normalizeQrSignPayload(p: {
  code: string;
  price: string;
  ship: string;
  q: string;
  count: string;
  title: string;
  addr?: string;
}): string {
  return p.addr
    ? `${p.code}|${p.price}|${p.ship}|${p.q}|${p.count}|${p.title}|${p.addr}`
    : `${p.code}|${p.price}|${p.ship}|${p.q}|${p.count}|${p.title}`;
}

export function signIgQrCardParams(p: {
  code: string;
  price: string;
  ship: string;
  q: string;
  count: string;
  title: string;
  addr?: string;
}): string {
  return crypto
    .createHmac("sha256", getQrSigningSecret())
    .update(normalizeQrSignPayload(p))
    .digest("hex")
    .slice(0, 24);
}

export function verifyIgQrCardSignature(
  p: {
    code: string;
    price: string;
    ship: string;
    q: string;
    count: string;
    title: string;
    addr?: string;
  },
  sig: string | null
): boolean {
  if (!sig || sig.length !== 24) return false;
  const expected = signIgQrCardParams(p);
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(sig, "utf8"));
  } catch {
    return false;
  }
}

/**
 * Builds a public, tamper-proof HTTPS URL to `/api/ig-qr` that returns a crisp PNG
 * Thai QR Payment Card (Krungthai Tung Ngern with exact pre-filled total amount)
 * for either a single item or a combined multi-item F-queue order bundle!
 */
export function buildSignedIgQrCardUrl(
  params: IgQrCardParams,
  options?: { relative?: boolean }
): string {
  const cleanCode = (params.code || "ITEM").trim().slice(0, 96);
  const cleanPrice =
    params.price !== null && Number.isFinite(params.price) && params.price > 0
      ? String(Math.round(params.price))
      : "0";
  const cleanShip = String(Math.max(0, Math.min(500, Math.round(params.ship || 0))));
  const cleanQ = String(Math.max(1, Math.min(99, Math.round(params.q || 1))));
  const cleanCount = String(Math.max(1, Math.min(50, Math.round(params.count || 1))));
  const cleanTitle = (params.title || "").trim().replace(/\s+/g, " ").slice(0, 52);
  const cleanAddr = (params.savedAddr || "").trim().replace(/\s+/g, " ").slice(0, 120);

  const sig = signIgQrCardParams({
    code: cleanCode,
    price: cleanPrice,
    ship: cleanShip,
    q: cleanQ,
    count: cleanCount,
    title: cleanTitle,
    ...(cleanAddr ? { addr: cleanAddr } : {}),
  });

  const sp = new URLSearchParams({
    code: cleanCode,
    price: cleanPrice,
    ship: cleanShip,
    q: cleanQ,
    count: cleanCount,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    ...(cleanAddr ? { addr: cleanAddr } : {}),
    sig,
  });

  return options?.relative
    ? `/api/ig-qr?${sp.toString()}`
    : `${PUBLIC_BASE_URL}/api/ig-qr?${sp.toString()}`;
}
