import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { runInstagramSync } from "@/lib/ig-sync";
import { getRuntimeIntegrationStatus } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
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
  if (secret) {
    const auth = req.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }
  const { log } = await runInstagramSync();
  return NextResponse.json({ ok: true, log });
}
