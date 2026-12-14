import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { COLOR_PALETTE } from "@/lib/constants";
import { readStore, writeStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  const { id } = await context.params;
  const body = await req.json();
  const db = readStore();

  const product = db.products.find((p) => p.id === id);
  if (!product) {
    return NextResponse.json({ error: "ไม่พบสินค้านี้" }, { status: 404 });
  }

  if (typeof body.title === "string") product.title = body.title.trim() || product.title;
  if (
    body.group === "shirt" ||
    body.group === "pants" ||
    body.group === "bag" ||
    body.group === "hat" ||
    body.group === "other"
  ) {
    product.group = body.group;
  }
  if (typeof body.category === "string") product.category = body.category;
  if (typeof body.color === "string") {
    product.color = body.color;
    const found = COLOR_PALETTE.find((c) => c.name === body.color);
    if (found) product.colorHex = found.hex;
  }
  if (typeof body.size === "string") {
    product.size = body.size;
    product.shortSize = body.size.split(/[/|]/)[0]?.trim() || body.size;
  }
  if (typeof body.measurements === "string") product.measurements = body.measurements;
  if (typeof body.fitOrCapacity === "string") product.fitOrCapacity = body.fitOrCapacity;
  if (typeof body.defectNote === "string") {
    product.defectNote = body.defectNote.trim() || undefined;
  }
  if (Array.isArray(body.images)) {
    const clean = body.images
      .filter((u: unknown): u is string => typeof u === "string" && u.trim().length > 0)
      .map((u: string) => u.trim());
    if (clean.length > 0) {
      product.images = clean;
      product.imageUrl = clean[0];
    }
  }
  if (Array.isArray(body.styles)) {
    product.styles = body.styles.filter((s: unknown) => typeof s === "string");
  }
  if (body.price === null || typeof body.price === "number") {
    product.price = body.price;
  }
  if (body.status === "available" || body.status === "reserved" || body.status === "sold") {
    if (body.status !== product.status) {
      product.status = body.status;
      product.statusSource = "admin_override";
      product.statusEvidence = "แอดมินปรับสถานะจากหลังบ้าน";
    }
  }
  if (typeof body.lockStatusFromIgSync === "boolean") {
    product.lockStatusFromIgSync = body.lockStatusFromIgSync;
  }
  if (typeof body.hiddenByAdmin === "boolean") {
    product.hiddenByAdmin = body.hiddenByAdmin;
  }
  if (typeof body.isProduct === "boolean") {
    product.isProduct = body.isProduct;
  }
  if (typeof body.featured === "boolean") {
    product.featured = body.featured;
  }

  product.adminEdited = true;
  writeStore(db);

  return NextResponse.json({ product });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  const { id } = await context.params;
  const db = readStore();
  const idx = db.products.findIndex((p) => p.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: "ไม่พบสินค้านี้" }, { status: 404 });
  }
  db.products.splice(idx, 1);
  writeStore(db);
  return NextResponse.json({ ok: true });
}
