import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { runInstagramSync } from "@/lib/ig-sync";
import { getRuntimeIntegrationStatus, readStore, writeStore } from "@/lib/store";

export const dynamic = "force-dynamic";

type SimAction =
  | "mark_sold_caption"
  | "mark_sold_comment"
  | "mark_reserved_comment"
  | "restore_available";

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  const body = await req.json();
  const igPostId = String(body.igPostId || "");
  const action = body.action as SimAction;

  const db = readStore();
  const post = db.simulatedIgFeed.find((p) => p.id === igPostId);
  if (!post) {
    return NextResponse.json(
      { error: "ไม่พบโพสต์ IG ในฟีดจำลอง" },
      { status: 404 }
    );
  }

  const nowIso = new Date().toISOString();
  const owner = db.config.igUsername;

  // Strip old simulated sold/reserved markers cleanly before applying new state
  const stripCaptionStatus = (caption: string) =>
    caption
      .replace(/^❌\s*SOLD OUT[^\n]*\n?/i, "")
      .replace(/^⏳\s*ติดจอง[^\n]*\n?/i, "")
      .trim();

  if (action === "mark_sold_caption") {
    post.caption = `❌ SOLD OUT ขายแล้วครับ ❌\n${stripCaptionStatus(post.caption)}`;
  } else if (action === "mark_sold_comment") {
    post.comments.push({
      id: `c_sim_${Date.now()}`,
      username: owner,
      text: "❌ ปิดการขายครับ ขอบคุณลูกค้ามากครับ 🙏",
      timestamp: nowIso,
    });
  } else if (action === "mark_reserved_comment") {
    post.comments.push({
      id: `c_sim_${Date.now()}`,
      username: owner,
      text: "⏳ ติดจองรอโอนครับ",
      timestamp: nowIso,
    });
  } else if (action === "restore_available") {
    post.caption = stripCaptionStatus(post.caption);
    post.comments = post.comments.filter(
      (c) =>
        !(
          c.username.toLowerCase() === owner.toLowerCase() &&
          /(sold|ขายแล้ว|ปิดการขาย|ติดจอง|รอโอน|❌|⏳)/i.test(c.text)
        )
    );
  } else {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  writeStore(db);

  // Immediately run the IG Sync engine so the storefront & admin reflect the IG update!
  const { log, db: updatedDb } = await runInstagramSync();

  return NextResponse.json({
    log,
    config: updatedDb.config,
    products: updatedDb.products,
    syncLogs: updatedDb.syncLogs,
    pendingIgDrops: updatedDb.pendingIgDrops,
    runtime: getRuntimeIntegrationStatus(),
  });
}
