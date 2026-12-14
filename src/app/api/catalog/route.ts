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

  return NextResponse.json(
    {
      config: db.config,
      products: visibleLean,
    },
    {
      headers: {
        "Cache-Control":
          "public, max-age=300, s-maxage=1800, stale-while-revalidate=7200",
      },
    }
  );
}
