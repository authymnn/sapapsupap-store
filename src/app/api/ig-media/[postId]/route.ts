import { NextResponse } from "next/server";
import { detectStatusFromIg } from "@/lib/ai-classifier";

export const dynamic = "force-dynamic";

interface GraphChild {
  id: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
}

interface GraphMediaDetail {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  children?: { data?: GraphChild[] };
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ postId: string }> }
) {
  const { postId } = await context.params;
  const token = process.env.IG_ACCESS_TOKEN?.trim();

  if (!token || !postId || !/^\d+$/.test(postId)) {
    return NextResponse.json({ images: [], skipped: true });
  }

  try {
    const baseHost = token.startsWith("EAA")
      ? "https://graph.facebook.com/v22.0"
      : "https://graph.instagram.com/v22.0";
    const fields =
      "id,caption,media_type,media_url,thumbnail_url,children{id,media_type,media_url,thumbnail_url}";
    const url = `${baseHost}/${encodeURIComponent(postId)}?fields=${encodeURIComponent(
      fields
    )}&access_token=${encodeURIComponent(token)}`;

    const res = await fetch(url, {
      next: { revalidate: 180 },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return NextResponse.json({ images: [], error: `IG status ${res.status}` });
    }

    const data = (await res.json()) as GraphMediaDetail;
    const childImages = (data.children?.data ?? [])
      .map((ch) =>
        ch.media_type === "VIDEO"
          ? ch.thumbnail_url || ch.media_url
          : ch.media_url || ch.thumbnail_url
      )
      .filter((u): u is string => Boolean(u));

    const fallbackPrimary =
      data.media_type === "VIDEO"
        ? data.thumbnail_url || data.media_url
        : data.media_url || data.thumbnail_url;

    const images =
      childImages.length > 0
        ? childImages
        : fallbackPrimary
        ? [fallbackPrimary]
        : [];

    const liveStatus = data.caption
      ? detectStatusFromIg(data.caption, [], process.env.IG_USERNAME || "sapapsupap.store", {
          syncSoldFromCaption: true,
          syncSoldFromOwnerComment: false,
        })
      : null;

    return NextResponse.json(
      {
        images,
        caption: data.caption ?? null,
        liveStatus: liveStatus?.status ?? null,
        statusEvidence: liveStatus?.statusEvidence ?? null,
      },
      {
        headers: {
          "Cache-Control": "public, max-age=60, s-maxage=180, stale-while-revalidate=600",
        },
      }
    );
  } catch {
    return NextResponse.json({ images: [] });
  }
}
