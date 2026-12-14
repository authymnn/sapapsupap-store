import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";
import {
  getRuntimeIntegrationStatus,
  readStore,
  resetStore,
  writeStore,
} from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const db = await ensureLiveStoreFresh();
  const runtime = getRuntimeIntegrationStatus();
  return NextResponse.json({
    config: db.config,
    products: db.products,
    syncLogs: db.syncLogs,
    pendingIgDrops: db.pendingIgDrops,
    runtime,
  });
}

export async function PATCH(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  const body = await req.json();
  const db = readStore();

  if (typeof body.hideSoldByDefault === "boolean") {
    db.config.hideSoldByDefault = body.hideSoldByDefault;
  }
  if (typeof body.syncSoldFromCaption === "boolean") {
    db.config.syncSoldFromCaption = body.syncSoldFromCaption;
  }
  if (typeof body.syncSoldFromOwnerComment === "boolean") {
    db.config.syncSoldFromOwnerComment = body.syncSoldFromOwnerComment;
  }
  if (typeof body.autoSyncIntervalMinutes === "number") {
    db.config.autoSyncIntervalMinutes = Math.max(1, Math.min(60, body.autoSyncIntervalMinutes));
  }
  if (typeof body.igUsername === "string" && body.igUsername.trim()) {
    db.config.igUsername = body.igUsername.trim().replace(/^@/, "");
  }

  writeStore(db);
  return NextResponse.json({ config: db.config });
}

export async function DELETE() {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  const db = resetStore();
  const runtime = getRuntimeIntegrationStatus();
  return NextResponse.json({
    config: db.config,
    products: db.products,
    syncLogs: db.syncLogs,
    pendingIgDrops: db.pendingIgDrops,
    runtime,
  });
}
