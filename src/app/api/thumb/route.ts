import { NextResponse } from "next/server";
import sharp from "sharp";

export const runtime = "nodejs";

const ALLOWED_HOST_RE = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;

async function fetchImageWithRetry(url: string): Promise<Response | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(attempt === 0 ? 5500 : 7500),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
          Accept: "image/avif,image/webp,image/jpeg,image/*,*/*;q=0.8",
        },
      });
      if (res.ok) return res;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        return res; // Do not retry permanent 4xx errors
      }
    } catch {
      // retry once on timeout/network blip
    }
  }
  return null;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const rawUrl = searchParams.get("u")?.trim();
  const widthParam = Number(searchParams.get("w") || "360");
  // Restrict to 2 tight cacheable widths: 360 (grid cards ~11KB) and 540 (modal slides ~24KB)
  const width = widthParam >= 480 ? 540 : 360;

  if (!rawUrl || !rawUrl.startsWith("https://")) {
    return new NextResponse("Invalid image URL", { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return new NextResponse("Invalid image URL", { status: 400 });
  }

  if (parsed.protocol !== "https:" || !ALLOWED_HOST_RE.test(parsed.hostname)) {
    return new NextResponse("Host not allowed", { status: 403 });
  }

  try {
    const upstream = await fetchImageWithRetry(parsed.toString());
    if (!upstream || !upstream.ok) {
      return NextResponse.redirect(parsed.toString(), 302);
    }

    const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
    if (contentType && !contentType.startsWith("image/")) {
      return NextResponse.redirect(parsed.toString(), 302);
    }

    const inputBuffer = Buffer.from(await upstream.arrayBuffer());
    if (inputBuffer.length === 0) {
      return NextResponse.redirect(parsed.toString(), 302);
    }

    const webpBuffer = await sharp(inputBuffer, { failOn: "none", limitInputPixels: false })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({
        quality: width <= 360 ? 70 : 76,
        effort: 0, // Fastest WebP encode (~3x faster serverless response!)
      })
      .toBuffer();

    return new NextResponse(new Uint8Array(webpBuffer), {
      status: 200,
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control":
          "public, max-age=43200, s-maxage=86400, stale-while-revalidate=604800",
      },
    });
  } catch {
    return NextResponse.redirect(parsed.toString(), 302);
  }
}
