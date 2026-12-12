import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSeedDatabase } from "./seed-data";
import type { StoreDatabase } from "./types";

// On Vercel / serverless platforms, process.cwd() is read-only; use os.tmpdir() cleanly
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const DATA_DIR = IS_SERVERLESS ? path.join(os.tmpdir(), "sapapsupap-store") : path.join(process.cwd(), "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");

// Keep an in-memory cache so warm serverless instances retain edits smoothly
let memoryCache: StoreDatabase | null = null;

export function readStore(): StoreDatabase {
  if (IS_SERVERLESS && memoryCache) {
    return memoryCache;
  }
  try {
    if (!fs.existsSync(STORE_PATH)) {
      const seed = buildSeedDatabase();
      writeStore(seed);
      return seed;
    }
    const raw = fs.readFileSync(STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as StoreDatabase;
    memoryCache = parsed;
    return parsed;
  } catch (err) {
    console.warn("[Store] Fallback to in-memory seed store:", err);
    if (!memoryCache) {
      memoryCache = buildSeedDatabase();
    }
    return memoryCache;
  }
}

export function writeStore(db: StoreDatabase): void {
  memoryCache = db;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STORE_PATH, JSON.stringify(db, null, 2), "utf-8");
  } catch (err) {
    console.warn("[Store] Could not write store.json to disk, keeping in-memory cache:", err);
  }
}

export function resetStore(): StoreDatabase {
  const seed = buildSeedDatabase();
  writeStore(seed);
  return seed;
}

export function getRuntimeIntegrationStatus() {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasMetaIg = Boolean(process.env.IG_ACCESS_TOKEN?.trim());
  const hasBehold = Boolean(process.env.BEHOLD_FEED_URL?.trim());
  const hasApify = Boolean(process.env.APIFY_API_TOKEN?.trim());
  const hasLiveIg = hasMetaIg || hasBehold || hasApify;

  const igMode = hasMetaIg
    ? "Meta Instagram API (Live)"
    : hasBehold
    ? "Behold.so JSON Feed (Live)"
    : hasApify
    ? "Apify Multi-LOT Scraper (Live)"
    : "Real Scan + Demo Simulator";

  return {
    hasGemini,
    hasLiveIg,
    hasMetaIg,
    hasBehold,
    hasApify,
    aiModel: hasGemini ? "gemini-4-hydrogen" : "Local Thai Fashion AI",
    igMode,
  };
}
