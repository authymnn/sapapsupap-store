import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { COLOR_PALETTE } from "@/lib/constants";
import {
  syncAdminManualIgCommentForProduct,
  type AdminManualIgCommentSyncResult,
} from "@/lib/ig-comment-bot";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";
import { readStore, writeStore } from "@/lib/store";
import type { ProductRecord, StockStatus } from "@/lib/types";
import {
  getProductOverridesLive,
  upsertProductOverride,
  type ProductOverrideRecord,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const liveDb = await ensureLiveStoreFresh();
  const baseProduct = liveDb.products.find((p) => p.id === id);
  if (!baseProduct) {
    return NextResponse.json({ error: "ไม่พบสินค้านี้" }, { status: 404 });
  }

  const existingOverrides = await getProductOverridesLive();
  const prevOv = existingOverrides[id];

  const product: ProductRecord = { ...baseProduct };
  const overridePatch: Partial<Omit<ProductOverrideRecord, "productId" | "updatedAt">> = {
    code: product.code,
  };

  if (typeof body.title === "string") {
    const clean = body.title.trim() || product.title;
    product.title = clean;
    overridePatch.title = clean;
  }
  if (
    body.group === "shirt" ||
    body.group === "pants" ||
    body.group === "bag" ||
    body.group === "hat" ||
    body.group === "other"
  ) {
    product.group = body.group;
    overridePatch.group = body.group;
  }
  if (typeof body.category === "string") {
    product.category = body.category;
    overridePatch.category = body.category;
  }
  if (typeof body.color === "string") {
    product.color = body.color;
    overridePatch.color = body.color;
    const found = COLOR_PALETTE.find((c) => c.name === body.color);
    if (found) {
      product.colorHex = found.hex;
      overridePatch.colorHex = found.hex;
    }
  }
  if (typeof body.size === "string") {
    product.size = body.size;
    product.shortSize = body.size.split(/[/|]/)[0]?.trim() || body.size;
    overridePatch.size = product.size;
    overridePatch.shortSize = product.shortSize;
  }
  if (typeof body.measurements === "string") {
    product.measurements = body.measurements;
    overridePatch.measurements = body.measurements;
  }
  if (typeof body.fitOrCapacity === "string") {
    product.fitOrCapacity = body.fitOrCapacity;
    overridePatch.fitOrCapacity = body.fitOrCapacity;
  }
  if (typeof body.defectNote === "string") {
    const cleanDefect = body.defectNote.trim();
    product.defectNote = cleanDefect || undefined;
    overridePatch.defectNote = cleanDefect;
  }
  if (Array.isArray(body.styles)) {
    const cleanStyles = body.styles.filter((s): s is string => typeof s === "string");
    product.styles = cleanStyles;
    overridePatch.styles = cleanStyles;
  }
  if (body.price === null || typeof body.price === "number") {
    product.price = body.price;
    overridePatch.price = body.price;
  }

  let statusChangedOrConfirmed: StockStatus | null = null;
  if (body.status === "available" || body.status === "reserved" || body.status === "sold") {
    statusChangedOrConfirmed = body.status;
    product.status = body.status;
    product.statusSource = "admin_override";
    product.statusEvidence = "แอดมินปรับสถานะถาวร (Supabase)";
    overridePatch.status = body.status;
  }

  if (typeof body.lockStatusFromIgSync === "boolean") {
    product.lockStatusFromIgSync = body.lockStatusFromIgSync;
    overridePatch.lockStatusFromIgSync = body.lockStatusFromIgSync;
  }
  if (typeof body.hiddenByAdmin === "boolean") {
    product.hiddenByAdmin = body.hiddenByAdmin;
    overridePatch.hiddenByAdmin = body.hiddenByAdmin;
  }
  if (typeof body.isProduct === "boolean") {
    product.isProduct = body.isProduct;
    overridePatch.isProduct = body.isProduct;
  }

  // Optional confirmed IG Comment Sync (ONLY runs when Admin explicitly confirmed syncIgComment: true!)
  let igCommentResult: AdminManualIgCommentSyncResult | null = null;
  const shouldSyncIg = body.syncIgComment === true;

  if (shouldSyncIg) {
    const targetStatus: StockStatus = statusChangedOrConfirmed ?? product.status;
    igCommentResult = await syncAdminManualIgCommentForProduct(
      { id: product.id, code: product.code },
      targetStatus,
      prevOv?.igBotCommentId
    );
    if (igCommentResult.ok) {
      overridePatch.igBotCommentId = igCommentResult.commentId;
      overridePatch.igBotCommentStatus =
        targetStatus === "available" ? null : targetStatus;
      overridePatch.igBotCommentPostId = igCommentResult.igPostId;
      product.statusEvidence =
        targetStatus === "sold"
          ? "🤖 ❌SOLD❌ (แอดมินยืนยัน + เม้นต์ IG แล้ว)"
          : targetStatus === "reserved"
          ? "🤖 ติดจองแล้ว (แอดมินปรับ + เม้นต์ IG แล้ว)"
          : igCommentResult.deletedCount > 0
          ? "แอดมินปรับเป็นพร้อมส่ง + ลบเม้นต์ 🤖 IG แล้ว"
          : "แอดมินปรับเป็นพร้อมส่ง";
    }
  }

  product.adminEdited = true;

  // Persist permanently in Supabase product_overrides (and revalidate storefront + catalog cache!)
  await upsertProductOverride(id, overridePatch, shouldSyncIg);

  // Also keep local demo store synced when running offline without IG_ACCESS_TOKEN
  if (!process.env.IG_ACCESS_TOKEN?.trim()) {
    try {
      const localDb = readStore();
      const idx = localDb.products.findIndex((p) => p.id === id);
      if (idx !== -1) {
        localDb.products[idx] = product;
        writeStore(localDb);
      }
    } catch {
      // ignore local fallback write errors
    }
  }

  return NextResponse.json({
    ok: true,
    product,
    igCommentResult,
  });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  const { id } = await context.params;

  // Permanently mark deleted in Supabase product_overrides so next IG sync won't resurrect it
  await upsertProductOverride(id, { deletedByAdmin: true }, false);

  if (!process.env.IG_ACCESS_TOKEN?.trim()) {
    try {
      const localDb = readStore();
      const idx = localDb.products.findIndex((p) => p.id === id);
      if (idx !== -1) {
        localDb.products.splice(idx, 1);
        writeStore(localDb);
      }
    } catch {
      // ignore
    }
  }

  return NextResponse.json({ ok: true });
}
