import { NextResponse } from "next/server";
import { toLeanStorefrontProduct } from "@/lib/catalog-projection";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const db = await ensureLiveStoreFresh();
  const visibleLean = db.products
    .filter((p) => p.isProduct && !p.hiddenByAdmin)
    .sort((a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime())
    .map(toLeanStorefrontProduct);

  // Never serve long browser-cached JSON over fresh SSR web stock locks!
  // Server-side unstable_cache already caches the IG feed for 30 min (~25ms response).
  return NextResponse.json(
    {
      config: db.config,
      products: visibleLean,
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
