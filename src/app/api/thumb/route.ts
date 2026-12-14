import { NextResponse } from "next/server";
import sharp from "sharp";

export const runtime = "nodejs";

const ALLOWED_HOST_RE = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const rawUrl = searchParams.get("u")?.trim();
  const widthParam = Number(searchParams.get("w") || "360");
  const width = widthParam >= 600 ? 720 : 360;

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
    const upstream = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(8000),
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "image/avif,image/webp,image/jpeg,image/*,*/*;q=0.8",
      },
    });

    if (!upstream.ok) {
      return NextResponse.redirect(parsed.toString(), 302);
    }

    const inputBuffer = Buffer.from(await upstream.arrayBuffer());
    if (inputBuffer.length === 0) {
      return NextResponse.redirect(parsed.toString(), 302);
    }

    const webpBuffer = await sharp(inputBuffer)
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({
        quality: width <= 360 ? 74 : 82,
        effort: 2,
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
