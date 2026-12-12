import { StorefrontClient } from "@/components/StorefrontClient";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function HomePage() {
  const db = await ensureLiveStoreFresh();
  return (
    <StorefrontClient
      initialProducts={db.products}
      initialConfig={db.config}
    />
  );
}
