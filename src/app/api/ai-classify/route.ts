import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { classifyIgPostWithAI } from "@/lib/ai-classifier";
import { simpleHash } from "@/lib/seed-data";
import { readStore, writeStore } from "@/lib/store";
import type { IgComment, ProductRecord, RawIgPost } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  const body = await req.json();
  const caption = String(body.caption || "").trim();
  if (!caption) {
    return NextResponse.json({ error: "กรุณาวางแคปชันโพสต์ IG ก่อนทดสอบ" }, { status: 400 });
  }

  const db = readStore();
  const imageUrl =
    typeof body.imageUrl === "string" && body.imageUrl.trim()
      ? body.imageUrl.trim()
      : "/products/vintage-black-tee.jpg";

  const comments: IgComment[] = [];
  if (typeof body.ownerComment === "string" && body.ownerComment.trim()) {
    comments.push({
      id: `c_custom_${Date.now()}`,
      username: db.config.igUsername,
      text: body.ownerComment.trim(),
      timestamp: new Date().toISOString(),
    });
  }

  const ai = await classifyIgPostWithAI({
    caption,
    imageUrl,
    comments,
    igUsername: db.config.igUsername,
    config: db.config,
  });

  if (!body.commitToStore) {
    return NextResponse.json({ classification: ai });
  }

  const nowIso = new Date().toISOString();
  const postId = `ig_custom_${Date.now()}`;
  const igPermalink =
    typeof body.igPermalink === "string" && body.igPermalink.trim()
      ? body.igPermalink.trim()
      : `https://www.instagram.com/${db.config.igUsername}/`;

  const rawPost: RawIgPost = {
    id: postId,
    shortcode: `CUSTOM${Date.now().toString().slice(-4)}`,
    permalink: igPermalink,
    mediaUrl: imageUrl,
    caption,
    timestamp: nowIso,
    comments,
    isSimulated: true,
  };
  db.simulatedIgFeed.unshift(rawPost);

  const numbers = db.products
    .map((p) => {
      const m = p.code.match(/^SP-(\d+)$/);
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => n > 0);
  const nextCode = ai.isProduct
    ? ai.codeHint ||
      `SP-${String((numbers.length ? Math.max(...numbers) : 0) + 1).padStart(3, "0")}`
    : "NON-PROD";

  const record: ProductRecord = {
    id: `prod_${postId}`,
    code: nextCode,
    igPostId: postId,
    igPermalink,
    igUsername: db.config.igUsername,
    imageUrl,
    images: [imageUrl],
    rawCaption: caption,
    igComments: comments,
    postedAt: nowIso,
    lastSyncedAt: nowIso,
    lastCaptionHash: simpleHash(caption + JSON.stringify(comments)),

    isProduct: ai.isProduct,
    aiConfidence: ai.confidence,
    aiReason: ai.reason,
    aiProvider: ai.provider,

    title: ai.title,
    group: ai.group,
    category: ai.category,
    color: ai.color,
    colorHex: ai.colorHex,
    size: ai.size,
    shortSize: ai.shortSize,
    measurements: ai.measurements,
    fitOrCapacity: ai.fitOrCapacity,
    defectNote: ai.defectNote,
    lotCode: ai.lotCode,
    standardSizes: ai.standardSizes,
    waistMin: ai.waistMin,
    waistMax: ai.waistMax,
    chest: ai.chest,
    garmentLength: ai.garmentLength,
    bagWidth: ai.bagWidth,
    bagHeight: ai.bagHeight,
    bagStrap: ai.bagStrap,
    styles: ai.styles,
    price: ai.price,

    status: ai.status,
    statusSource: ai.statusSource,
    statusEvidence: ai.statusEvidence,
    lockStatusFromIgSync: false,
    hiddenByAdmin: false,
    featured: false,
    adminEdited: false,
  };

  db.products.unshift(record);
  db.syncLogs.unshift({
    id: `log_custom_${Date.now()}`,
    timestamp: nowIso,
    mode: "manual-test",
    aiEngine: ai.provider,
    fetchedCount: 1,
    newProductsCount: ai.isProduct ? 1 : 0,
    filteredOutNonProductCount: ai.isProduct ? 0 : 1,
    statusUpdatedCount: 0,
    summary: ai.isProduct
      ? `นำเข้าโพสต์ทดสอบด้วย AI สำเร็จ: [${nextCode}] ${record.title}`
      : `AI คัดกรองโพสต์ทดสอบออก (ไม่ใช่สินค้า): "${record.title}"`,
    details: [ai.reason],
  });
  db.syncLogs = db.syncLogs.slice(0, 20);
  writeStore(db);

  return NextResponse.json({
    classification: ai,
    product: record,
  });
}
