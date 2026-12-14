import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { get as blobGet, put as blobPut } from "@vercel/blob";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const ADMIN_COOKIE_NAME = "sapap_admin_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const BLOB_AUTH_PATH = "admin/auth.json";

// Pre-computed salted scrypt hash of the initial admin password (never stored in plaintext!)
const DEFAULT_AUTH_SALT = "a37650c587cb9b602a8de0dada75f963";
const DEFAULT_AUTH_HASH =
  "8e2abbb6c2f0936e058ede38e382e47780f22e0af5d38bf74c3ec970757a61c48e8a245faf97d998f5a2e33c844aeb542fe0ef81522a7da44d5c602989bc98d7";

export interface StoredAdminAuth {
  salt: string;
  hash: string;
  version: number;
  updatedAt: string | null;
  isDefault: boolean;
}

export interface AdminAuthMeta {
  isDefault: boolean;
  updatedAt: string | null;
  storage: "vercel-blob" | "local-file";
}

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const LOCAL_AUTH_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), "sapapsupap-store")
  : path.join(process.cwd(), "data");
const LOCAL_AUTH_PATH = path.join(LOCAL_AUTH_DIR, "admin-auth.json");

let memoryAuthRecord: StoredAdminAuth | null = null;

function hasBlobStorage(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.BLOB_STORE_ID?.trim());
}

function getSigningSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.IG_ACCESS_TOKEN?.trim() ||
    `sapapsupap-local-secret-${DEFAULT_AUTH_SALT}`
  );
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

function defaultAuthRecord(): StoredAdminAuth {
  return {
    salt: DEFAULT_AUTH_SALT,
    hash: DEFAULT_AUTH_HASH,
    version: 1,
    updatedAt: null,
    isDefault: true,
  };
}

export async function readAdminAuthRecord(): Promise<StoredAdminAuth> {
  if (hasBlobStorage()) {
    try {
      const result = await blobGet(BLOB_AUTH_PATH, {
        access: "private",
        useCache: false,
      });
      if (result && result.statusCode === 200 && result.stream) {
        const raw = await new Response(result.stream).text();
        const parsed = JSON.parse(raw) as Partial<StoredAdminAuth>;
        if (parsed.salt && parsed.hash && typeof parsed.version === "number") {
          const record: StoredAdminAuth = {
            salt: parsed.salt,
            hash: parsed.hash,
            version: parsed.version,
            updatedAt: parsed.updatedAt ?? null,
            isDefault: Boolean(parsed.isDefault),
          };
          memoryAuthRecord = record;
          return record;
        }
      }
    } catch (err) {
      // Missing blob on first run is expected; fall back gracefully
      console.warn("[AdminAuth] Private blob read fallback:", err instanceof Error ? err.message : err);
    }
  }

  if (memoryAuthRecord) return memoryAuthRecord;

  try {
    if (fs.existsSync(LOCAL_AUTH_PATH)) {
      const raw = fs.readFileSync(LOCAL_AUTH_PATH, "utf-8");
      const parsed = JSON.parse(raw) as Partial<StoredAdminAuth>;
      if (parsed.salt && parsed.hash && typeof parsed.version === "number") {
        const record: StoredAdminAuth = {
          salt: parsed.salt,
          hash: parsed.hash,
          version: parsed.version,
          updatedAt: parsed.updatedAt ?? null,
          isDefault: Boolean(parsed.isDefault),
        };
        memoryAuthRecord = record;
        return record;
      }
    }
  } catch {
    // ignore local read error
  }

  return defaultAuthRecord();
}

async function writeAdminAuthRecord(
  record: StoredAdminAuth
): Promise<"vercel-blob" | "local-file"> {
  memoryAuthRecord = record;

  if (hasBlobStorage()) {
    await blobPut(BLOB_AUTH_PATH, JSON.stringify(record), {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: "application/json",
    });
    return "vercel-blob";
  }

  try {
    if (!fs.existsSync(LOCAL_AUTH_DIR)) {
      fs.mkdirSync(LOCAL_AUTH_DIR, { recursive: true });
    }
    fs.writeFileSync(LOCAL_AUTH_PATH, JSON.stringify(record, null, 2), "utf-8");
  } catch (err) {
    console.warn("[AdminAuth] Local write warning:", err);
  }
  return "local-file";
}

export async function getAdminAuthMeta(): Promise<AdminAuthMeta> {
  const rec = await readAdminAuthRecord();
  return {
    isDefault: rec.isDefault,
    updatedAt: rec.updatedAt,
    storage: hasBlobStorage() ? "vercel-blob" : "local-file",
  };
}

export async function verifyAdminPassword(candidate: string): Promise<{
  valid: boolean;
  record: StoredAdminAuth;
}> {
  const trimmed = candidate.trim();
  const record = await readAdminAuthRecord();
  if (!trimmed) return { valid: false, record };

  const computed = hashPassword(trimmed, record.salt);
  const valid = safeEqualHex(computed, record.hash);
  return { valid, record };
}

export async function changeAdminPassword(
  currentPassword: string,
  newPassword: string
): Promise<{
  ok: boolean;
  error?: string;
  record?: StoredAdminAuth;
  storage?: "vercel-blob" | "local-file";
}> {
  const trimmedNew = newPassword.trim();
  if (trimmedNew.length < 6) {
    return { ok: false, error: "รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร" };
  }
  if (trimmedNew.length > 72) {
    return { ok: false, error: "รหัสผ่านใหม่ยาวเกินไป (สูงสุด 72 ตัวอักษร)" };
  }

  const { valid, record } = await verifyAdminPassword(currentPassword);
  if (!valid) {
    return { ok: false, error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" };
  }

  const nextSalt = crypto.randomBytes(16).toString("hex");
  const nextHash = hashPassword(trimmedNew, nextSalt);
  const nextRecord: StoredAdminAuth = {
    salt: nextSalt,
    hash: nextHash,
    version: record.version + 1,
    updatedAt: new Date().toISOString(),
    isDefault: false,
  };

  const storage = await writeAdminAuthRecord(nextRecord);
  return { ok: true, record: nextRecord, storage };
}

function signPayload(payload: string): string {
  return crypto.createHmac("sha256", getSigningSecret()).update(payload).digest("hex");
}

export function createAdminSessionCookieValue(version: number): string {
  const expiresAt = Date.now() + SESSION_TTL_SECONDS * 1000;
  const payload = `v${version}.${expiresAt}`;
  const sig = signPayload(payload);
  return `${payload}.${sig}`;
}

export function getAdminCookieOptions(maxAge = SESSION_TTL_SECONDS) {
  return {
    name: ADMIN_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export async function verifyAdminSessionToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [verPart, expPart, sigHex] = parts;
  if (!verPart.startsWith("v")) return false;

  const version = Number(verPart.slice(1));
  const expiresAt = Number(expPart);
  if (!Number.isFinite(version) || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    return false;
  }

  const expectedSig = signPayload(`${verPart}.${expPart}`);
  if (!safeEqualHex(sigHex, expectedSig)) return false;

  const currentRecord = await readAdminAuthRecord();
  return currentRecord.version === version;
}

export async function isAdminAuthenticated(): Promise<boolean> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
    return await verifyAdminSessionToken(token);
  } catch {
    return false;
  }
}

export async function requireAdminAuth(): Promise<NextResponse | null> {
  const authed = await isAdminAuthenticated();
  if (!authed) {
    return NextResponse.json(
      { error: "กรุณาเข้าสู่ระบบแอดมินก่อนดำเนินการ" },
      { status: 401 }
    );
  }
  return null;
}
