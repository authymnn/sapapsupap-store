import type { ProductRecord } from "./types";

export interface CachedMediaSlide {
  type: "IMAGE" | "VIDEO";
  url: string;
  posterUrl?: string;
}

export interface IgMediaDetailResponse {
  images: string[];
  slides: CachedMediaSlide[];
  caption: string | null;
  liveStatus: ProductRecord["status"] | null;
  statusEvidence: string | null;
}

const CACHE_TTL_MS = 60 * 1000; // 60s client memory cache for instant re-opening!

const resolvedCache = new Map<string, { data: IgMediaDetailResponse; at: number }>();
const inflightRequests = new Map<string, Promise<IgMediaDetailResponse | null>>();

export function getCachedIgMedia(postId: string): IgMediaDetailResponse | null {
  const hit = resolvedCache.get(postId);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    resolvedCache.delete(postId);
    return null;
  }
  return hit.data;
}

export function fetchIgMediaCached(postId: string): Promise<IgMediaDetailResponse | null> {
  if (!postId || !/^\d+$/.test(postId)) {
    return Promise.resolve(null);
  }

  const cached = getCachedIgMedia(postId);
  if (cached) return Promise.resolve(cached);

  const existing = inflightRequests.get(postId);
  if (existing) return existing;

  const promise = fetch(`/api/ig-media/${encodeURIComponent(postId)}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((raw) => {
      if (!raw) return null;
      const slides: CachedMediaSlide[] = Array.isArray(raw.slides)
        ? raw.slides
        : Array.isArray(raw.images)
        ? raw.images.map((u: string) => ({ type: "IMAGE" as const, url: u }))
        : [];
      const data: IgMediaDetailResponse = {
        images: Array.isArray(raw.images) ? raw.images : [],
        slides,
        caption: typeof raw.caption === "string" ? raw.caption : null,
        liveStatus:
          raw.liveStatus === "available" ||
          raw.liveStatus === "reserved" ||
          raw.liveStatus === "sold"
            ? raw.liveStatus
            : null,
        statusEvidence: typeof raw.statusEvidence === "string" ? raw.statusEvidence : null,
      };
      resolvedCache.set(postId, { data, at: Date.now() });
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflightRequests.delete(postId);
    });

  inflightRequests.set(postId, promise);
  return promise;
}

export function prefetchIgMedia(postId: string): void {
  if (!postId || !/^\d+$/.test(postId)) return;
  if (getCachedIgMedia(postId) || inflightRequests.has(postId)) return;
  void fetchIgMediaCached(postId);
}
