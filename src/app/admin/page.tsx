import { AdminClient } from "@/components/AdminClient";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";
import { getRuntimeIntegrationStatus } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function AdminPage() {
  const db = await ensureLiveStoreFresh();
  const runtime = getRuntimeIntegrationStatus();

  return (
    <AdminClient
      initialProducts={db.products}
      initialConfig={db.config}
      initialSyncLogs={db.syncLogs}
      initialPendingDrops={db.pendingIgDrops}
      initialRuntime={runtime}
    />
  );
}
