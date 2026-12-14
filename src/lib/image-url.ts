const IG_CDN_HOST_RE = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;

export function isInstagramCdnUrl(url: string): boolean {
  if (!url || !url.startsWith("https://")) return false;
  try {
    const parsed = new URL(url);
    return IG_CDN_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function getThumbUrl(url: string, width: 360 | 720 = 360): string {
  if (!isInstagramCdnUrl(url)) return url;
  return `/api/thumb?w=${width}&u=${encodeURIComponent(url)}`;
}
