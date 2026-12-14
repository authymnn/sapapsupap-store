import { AdminClient } from "@/components/AdminClient";
import { AdminLoginGate } from "@/components/AdminLoginGate";
import { getAdminAuthMeta, isAdminAuthenticated } from "@/lib/admin-auth";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";
import { getRuntimeIntegrationStatus } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function AdminPage() {
  const authed = await isAdminAuthenticated();
  if (!authed) {
    return <AdminLoginGate />;
  }

  const [db, authMeta] = await Promise.all([
    ensureLiveStoreFresh(),
    getAdminAuthMeta(),
  ]);
  const runtime = getRuntimeIntegrationStatus();

  return (
    <AdminClient
      initialProducts={db.products}
      initialConfig={db.config}
      initialSyncLogs={db.syncLogs}
      initialPendingDrops={db.pendingIgDrops}
      initialRuntime={runtime}
      initialAuthMeta={authMeta}
    />
  );
}
