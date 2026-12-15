import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import type { ProductRecord } from "@/lib/types";
import {
  invalidateSupabaseCatalogMemoryCache,
  updateCatalogSyncMeta,
  upsertCatalogProductsToDb,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => null)) as {
      items?: ProductRecord[];
      meta?: {
        igTotalMediaCount?: number;
        igHistoricalSoldCount?: number;
        fullBackfillAt?: string;
        lastSyncAt?: string;
      };
      revalidate?: boolean;
    } | null;

    if (!body) {
      return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
    }

    let upserted = 0;
    if (Array.isArray(body.items) && body.items.length > 0) {
      if (body.items.length > 500) {
        return NextResponse.json(
          { ok: false, error: "ส่งได้ไม่เกิน 500 ชิ้นต่อครั้ง" },
          { status: 400 }
        );
      }
      const res = await upsertCatalogProductsToDb(body.items);
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: "บันทึกสินค้าเข้า Supabase ไม่สำเร็จ" },
          { status: 500 }
        );
      }
      upserted = res.upserted;
    }

    let metaUpdated = false;
    if (body.meta) {
      metaUpdated = await updateCatalogSyncMeta(body.meta);
    }

    if (body.revalidate || metaUpdated) {
      invalidateSupabaseCatalogMemoryCache();
      try {
        revalidateTag("ig-catalog");
        revalidatePath("/");
        revalidatePath("/admin");
      } catch {
        // ignore revalidation issues
      }
    }

    return NextResponse.json({ ok: true, upserted, metaUpdated });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Catalog import failed" },
      { status: 500 }
    );
  }
}
