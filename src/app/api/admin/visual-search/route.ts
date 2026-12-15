import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";
import { visualSearchUnsoldProducts } from "@/lib/visual-search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45;

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const formData = await req.formData();
    const photo = formData.get("photo");
    if (!(photo instanceof File) || photo.size === 0) {
      return NextResponse.json(
        { ok: false, error: "กรุณาถ่ายรูปหรือเลือกรูปสินค้าก่อนค้นหาครับ" },
        { status: 400 }
      );
    }

    if (photo.size > 12 * 1024 * 1024) {
      return NextResponse.json(
        { ok: false, error: "ขนาดรูปใหญ่เกิน 12 MB กรุณาเลือกรูปที่เล็กลงครับ" },
        { status: 400 }
      );
    }

    const hintGroup = String(formData.get("group") || "").trim() || undefined;
    const hintColor = String(formData.get("color") || "").trim() || undefined;
    const hintQuery = String(formData.get("query") || "").trim() || undefined;
    const oidcToken = req.headers.get("x-vercel-oidc-token");

    const [photoBuffer, db] = await Promise.all([
      photo.arrayBuffer().then((ab) => Buffer.from(ab)),
      ensureLiveStoreFresh(),
    ]);

    const result = await visualSearchUnsoldProducts({
      photoBuffer,
      catalogProducts: db.products,
      hints: {
        group: hintGroup,
        color: hintColor,
        query: hintQuery,
      },
      oidcToken,
    });

    return NextResponse.json(
      {
        ok: true,
        ...result,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[Admin Visual Search] Error:", err);
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "ไม่สามารถวิเคราะห์รูปภาพได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง",
      },
      { status: 500 }
    );
  }
}
