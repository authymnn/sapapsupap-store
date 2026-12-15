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

export function getThumbUrl(
  url: string,
  width: 360 | 540 = 360,
  igPostId?: string
): string {
  if (!isInstagramCdnUrl(url)) return url;
  // Never route video files (.mp4) through the WebP image thumbnail proxy
  if (/\.mp4(\?|$)/i.test(url)) return url;
  const postPart = igPostId ? `&p=${encodeURIComponent(igPostId)}` : "";
  return `/api/thumb?w=${width}&u=${encodeURIComponent(url)}${postPart}`;
}
