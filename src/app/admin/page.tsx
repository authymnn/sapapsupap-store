import { AdminClient } from "@/components/AdminClient";
import { getRuntimeIntegrationStatus, readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  const db = readStore();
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
