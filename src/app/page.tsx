import { StorefrontClient } from "@/components/StorefrontClient";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const db = readStore();
  return (
    <StorefrontClient
      initialProducts={db.products}
      initialConfig={db.config}
    />
  );
}
