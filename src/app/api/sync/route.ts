import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { runInstagramSync } from "@/lib/ig-sync";
import { getRuntimeIntegrationStatus } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    try {
      revalidateTag("ig-catalog");
    } catch {
      // ignore
    }
    const { log, db } = await runInstagramSync({
      pullNextPendingDrop: Boolean(body.pullNextPendingDrop),
      beholdFeedUrl:
        typeof body.beholdFeedUrl === "string" ? body.beholdFeedUrl : undefined,
      apifyToken: typeof body.apifyToken === "string" ? body.apifyToken : undefined,
      apifyResultsLimit:
        typeof body.apifyResultsLimit === "number" ? body.apifyResultsLimit : undefined,
      replaceCatalog: Boolean(body.replaceCatalog),
    });

    return NextResponse.json({
      log,
      config: db.config,
      products: db.products,
      syncLogs: db.syncLogs,
      pendingIgDrops: db.pendingIgDrops,
      runtime: getRuntimeIntegrationStatus(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Sync failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET(req: Request) {
  const secret = process.env.SYNC_SECRET?.trim();
  const auth = req.headers.get("authorization");
  const hasSecretMatch = Boolean(secret && auth === `Bearer ${secret}`);
  if (!hasSecretMatch) {
    const denied = await requireAdminAuth();
    if (denied) return denied;
  }
  const { log } = await runInstagramSync();
  return NextResponse.json({ ok: true, log });
}
