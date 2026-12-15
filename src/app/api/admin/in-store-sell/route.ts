import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { syncAdminManualIgCommentForProduct } from "@/lib/ig-comment-bot";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";
import { sendTelegramInStoreSoldAlert } from "@/lib/telegram";
import { getProductOverridesLive, upsertProductOverride } from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => null)) as {
      productId?: string;
      note?: string;
      syncIgComment?: boolean;
    } | null;

    const productId = body?.productId?.trim();
    if (!productId) {
      return NextResponse.json(
        { ok: false, error: "ไม่พบรหัสสินค้า (productId)" },
        { status: 400 }
      );
    }

    const [db, existingOverrides] = await Promise.all([
      ensureLiveStoreFresh(),
      getProductOverridesLive().catch(() => ({} as Record<string, { igBotCommentId?: string | null }>)),
    ]);

    const product = db.products.find((p) => p.id === productId);
    if (!product) {
      return NextResponse.json(
        { ok: false, error: "ไม่พบสินค้านี้ในระบบแค็ตตาล็อก" },
        { status: 404 }
      );
    }

    const shouldSyncIg = body?.syncIgComment !== false;
    let igResult: Awaited<ReturnType<typeof syncAdminManualIgCommentForProduct>> | null = null;
    if (shouldSyncIg) {
      const knownCommentId = existingOverrides[productId]?.igBotCommentId ?? null;
      igResult = await syncAdminManualIgCommentForProduct(
        { id: product.id, code: product.code },
        "sold",
        knownCommentId
      );
    }

    // Persist SOLD permanently in Supabase product_overrides & lock against IG sync downgrade
    await upsertProductOverride(
      product.id,
      {
        code: product.code,
        status: "sold",
        lockStatusFromIgSync: true,
        ...(igResult?.ok
          ? {
              igBotCommentId: igResult.commentId,
              igBotCommentStatus: "sold",
              igBotCommentPostId: igResult.igPostId,
            }
          : {}),
      },
      true
    );

    try {
      revalidateTag("ig-catalog");
      revalidateTag("supabase-catalog");
      revalidateTag("product-overrides");
      revalidatePath("/");
      revalidatePath("/api/catalog");
    } catch {
      // safe
    }

    // Notify admin Telegram group so IG chat staff immediately know it was sold in-store
    const tgRes = await sendTelegramInStoreSoldAlert({
      code: product.code,
      title: product.title,
      size: product.size,
      price: product.price,
      igPermalink: product.igPermalink,
      igCommentPosted: Boolean(igResult?.ok && igResult.action === "posted_sold"),
      note: body?.note,
    });

    return NextResponse.json({
      ok: true,
      product: {
        ...product,
        status: "sold",
        statusSource: "admin_override",
        statusEvidence:
          igResult?.ok && igResult.action === "posted_sold"
            ? "🏪 ขายหน้าร้าน · 🤖 ❌SOLD❌ บน IG แล้ว"
            : "🏪 ขายหน้าร้าน (ปิดการขายบนเว็บแล้ว)",
        lockStatusFromIgSync: true,
      },
      igCommentResult: igResult,
      telegramSent: tgRes.ok,
    });
  } catch (err) {
    console.error("[In-Store Sell] Error:", err);
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "ปิดการขายหน้าร้านไม่สำเร็จ",
      },
      { status: 500 }
    );
  }
}
