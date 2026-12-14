import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { importCustomersFromIgDms } from "@/lib/ig-dm-importer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      maxPages?: number;
      nextCursor?: string | null;
    };

    const result = await importCustomersFromIgDms({
      maxPages: Math.min(Math.max(Number(body.maxPages) || 12, 1), 30),
      timeBudgetMs: 42_000,
      startUrl:
        typeof body.nextCursor === "string" &&
        body.nextCursor.startsWith("https://graph.facebook.com/")
          ? body.nextCursor
          : null,
    });

    return NextResponse.json({
      ok: true,
      result,
    });
  } catch (err) {
    console.error("[Admin Import IG Customers] Error:", err);
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "ไม่สามารถดึงข้อมูลลูกค้าจากแชท IG ได้ในขณะนี้",
      },
      { status: 500 }
    );
  }
}
