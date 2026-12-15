import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { importCustomersFromIgDms } from "@/lib/ig-dm-importer";
import {
  bulkImportIgCustomers,
  normalizeThaiPhone,
  normalizeThaiPostalCode,
  type CustomerIgOrderSession,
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
  igItemCodes?: string[];
  ig_item_codes?: string[];
  igOrderHistory?: CustomerIgOrderSession[];
  ig_order_history?: CustomerIgOrderSession[];
  igTotalSpent?: number;
  ig_total_spent?: number;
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

    if (Array.isArray(body.records) && body.records.length > 0) {
      const cleaned = body.records
        .slice(0, 500)
        .map((r) => {
          const phone = normalizeThaiPhone(r.phone || "");
          const name = String(r.name || "").trim().slice(0, 80);
          const address = String(r.address || "").trim().slice(0, 420);
          if (!phone || name.length < 2 || address.length < 8) return null;

          const rawCodes = r.igItemCodes ?? r.ig_item_codes ?? [];
          const igItemCodes = Array.isArray(rawCodes)
            ? rawCodes
                .map((c) => String(c || "").trim().toUpperCase())
                .filter((c) => c.length >= 3 && c.length <= 24)
                .slice(0, 120)
            : [];

          const rawHist = r.igOrderHistory ?? r.ig_order_history ?? [];
          const igOrderHistory: CustomerIgOrderSession[] = Array.isArray(rawHist)
            ? rawHist
                .filter((h) => h && Array.isArray(h.codes) && h.codes.length > 0)
                .map((h) => ({
                  codes: h.codes.map((c) => String(c).trim().toUpperCase()).slice(0, 20),
                  confirmedAt: String(h.confirmedAt || ""),
                  snippet: String(h.snippet || "").slice(0, 120),
                  ...(typeof h.amount === "number" && h.amount > 0
                    ? { amount: Math.round(h.amount) }
                    : {}),
                }))
                .slice(0, 25)
            : [];

          const rawSpent = Number(r.igTotalSpent ?? r.ig_total_spent ?? 0);
          const igTotalSpent = Number.isFinite(rawSpent) && rawSpent > 0 ? Math.round(rawSpent) : 0;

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
            igItemCodes,
            igOrderHistory,
            igTotalSpent,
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
