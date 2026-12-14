import { NextResponse } from "next/server";
import { detectStatusFromIg } from "@/lib/ai-classifier";
import type { IgComment } from "@/lib/types";

export const dynamic = "force-dynamic";

interface GraphChild {
  id: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
}

interface GraphCommentNode {
  id: string;
  text?: string;
  username?: string;
  timestamp?: string;
}

interface GraphMediaDetail {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  children?: { data?: GraphChild[] };
  comments?: { data?: GraphCommentNode[] };
}

export interface IgMediaSlide {
  type: "IMAGE" | "VIDEO";
  url: string;
  posterUrl?: string;
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ postId: string }> }
) {
  const { postId } = await context.params;
  const token = process.env.IG_ACCESS_TOKEN?.trim();

  if (!token || !postId || !/^\d+$/.test(postId)) {
    return NextResponse.json({ images: [], slides: [], skipped: true });
  }

  try {
    const baseHost = token.startsWith("EAA")
      ? "https://graph.facebook.com/v22.0"
      : "https://graph.instagram.com/v22.0";
    const fields =
      "id,caption,media_type,media_url,thumbnail_url,children{id,media_type,media_url,thumbnail_url},comments.limit(10){id,text,username,timestamp}";
    const url = `${baseHost}/${encodeURIComponent(postId)}?fields=${encodeURIComponent(
      fields
    )}&access_token=${encodeURIComponent(token)}`;

    const res = await fetch(url, {
      next: { revalidate: 30 },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) {
      return NextResponse.json({ images: [], slides: [], error: `IG status ${res.status}` });
    }

    const data = (await res.json()) as GraphMediaDetail;
    const rawChildren = data.children?.data ?? [];

    const slides: IgMediaSlide[] = [];
    for (const ch of rawChildren) {
      if (ch.media_type === "VIDEO") {
        const videoUrl = ch.media_url;
        const posterUrl = ch.thumbnail_url;
        if (videoUrl || posterUrl) {
          slides.push({
            type: "VIDEO",
            url: videoUrl || posterUrl!,
            posterUrl: posterUrl || undefined,
          });
        }
      } else {
        const imgUrl = ch.media_url || ch.thumbnail_url;
        if (imgUrl && !/\.mp4(\?|$)/i.test(imgUrl)) {
          slides.push({ type: "IMAGE", url: imgUrl });
        }
      }
    }

    if (slides.length === 0) {
      if (data.media_type === "VIDEO") {
        if (data.media_url || data.thumbnail_url) {
          slides.push({
            type: "VIDEO",
            url: data.media_url || data.thumbnail_url!,
            posterUrl: data.thumbnail_url || undefined,
          });
        }
      } else {
        const fallbackImg = data.media_url || data.thumbnail_url;
        if (fallbackImg && !/\.mp4(\?|$)/i.test(fallbackImg)) {
          slides.push({ type: "IMAGE", url: fallbackImg });
        }
      }
    }

    // Backward-compatible image-only list (strictly never includes raw .mp4 URLs!)
    const images = slides
      .map((s) => (s.type === "VIDEO" ? s.posterUrl : s.url))
      .filter((u): u is string => Boolean(u && !/\.mp4(\?|$)/i.test(u)));

    const igUsername = process.env.IG_USERNAME || "sapapsupap.store";
    const parsedComments: IgComment[] = (data.comments?.data ?? [])
      .filter((c) => Boolean(c.text && c.username))
      .map((c) => ({
        id: c.id,
        username: c.username || "",
        text: c.text || "",
        timestamp: c.timestamp || new Date().toISOString(),
      }));

    const liveStatus =
      data.caption || parsedComments.length > 0
        ? detectStatusFromIg(data.caption || "", parsedComments, igUsername, {
            syncSoldFromCaption: true,
            syncSoldFromOwnerComment: true,
          })
        : null;

    return NextResponse.json(
      {
        images,
        slides,
        caption: data.caption ?? null,
        liveStatus: liveStatus?.status ?? null,
        statusEvidence: liveStatus?.statusEvidence ?? null,
      },
      {
        headers: {
          "Cache-Control": "public, max-age=15, s-maxage=30, stale-while-revalidate=120",
        },
      }
    );
  } catch {
    return NextResponse.json({ images: [], slides: [] });
  }
}
