import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { importCustomersFromIgDms } from "@/lib/ig-dm-importer";
import {
  bulkImportIgCustomers,
  normalizeThaiPhone,
  normalizeThaiPostalCode,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface DirectImportRecord {
  phone?: string;
  name?: string;
  address?: string;
  postalCode?: string;
  postal_code?: string;
  igHandle?: string;
  ig_handle?: string;
  igScopedId?: string;
  ig_scoped_id?: string;
  orderCount?: number;
  order_count?: number;
  itemCount?: number;
  item_count?: number;
  lastOrderAt?: string;
  last_order_at?: string;
}

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      maxPages?: number;
      nextCursor?: string | null;
      records?: DirectImportRecord[];
    };

    // Optional direct bulk upsert of pre-parsed customer records (admin-authenticated)
    if (Array.isArray(body.records) && body.records.length > 0) {
      const cleaned = body.records
        .slice(0, 500)
        .map((r) => {
          const phone = normalizeThaiPhone(r.phone || "");
          const name = String(r.name || "").trim().slice(0, 80);
          const address = String(r.address || "").trim().slice(0, 420);
          if (!phone || name.length < 2 || address.length < 8) return null;
          return {
            phone,
            name,
            address,
            postalCode:
              normalizeThaiPostalCode(r.postalCode || r.postal_code || "") || undefined,
            igHandle: (r.igHandle || r.ig_handle || "").trim().replace(/^@/, "") || undefined,
            igScopedId: (r.igScopedId || r.ig_scoped_id || "").trim() || undefined,
            orderCount: Math.max(1, Number(r.orderCount ?? r.order_count ?? 1)),
            itemCount: Math.max(1, Number(r.itemCount ?? r.item_count ?? 1)),
            lastOrderAt: r.lastOrderAt || r.last_order_at || undefined,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const { imported } = await bulkImportIgCustomers(cleaned);
      return NextResponse.json({
        ok: true,
        imported,
      });
    }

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
