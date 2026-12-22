import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  run24hFinalWarningAndAutoCancel,
  runIdleQueue1HourReminders,
} from "@/lib/ig-automation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Triggers both the 1-hour unconfirmed F-queue reminder AND the 24-hour final warning / 1-hour auto-cancel check.
 * Authorized by either Vercel Cron (`Authorization: Bearer $CRON_SECRET`) or Admin session cookie.
 */
async function handleReminderRequest(req: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get("authorization") || "";
  const isCronAuthed = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);
  const isAdmin = isCronAuthed ? true : await isAdminAuthenticated();

  if (!isAdmin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [reminder1h, warning24h] = await Promise.all([
    runIdleQueue1HourReminders(),
    run24hFinalWarningAndAutoCancel(),
  ]);
  return NextResponse.json({ ok: true, reminder1h, warning24h });
}

export async function GET(req: Request) {
  return handleReminderRequest(req);
}

export async function POST(req: Request) {
  return handleReminderRequest(req);
}
