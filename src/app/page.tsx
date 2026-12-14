import { StorefrontClient } from "@/components/StorefrontClient";
import { buildStorefrontBootstrap } from "@/lib/catalog-projection";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";

// True Vercel Edge CDN + ISR (30-min background stale-while-revalidate, ~50ms TTFB!)
export const revalidate = 1800;
export const maxDuration = 60;

export default async function HomePage() {
  const db = await ensureLiveStoreFresh();
  const { initialProducts, initialConfig, initialStats } = buildStorefrontBootstrap(db, 21);

  return (
    <StorefrontClient
      initialProducts={initialProducts}
      initialConfig={initialConfig}
      initialStats={initialStats}
    />
  );
}
