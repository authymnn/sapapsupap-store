import { NextResponse } from "next/server";
import {
  changeAdminPassword,
  createAdminSessionCookieValue,
  getAdminAuthMeta,
  getAdminCookieOptions,
  requireAdminAuth,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await requireAdminAuth();
  if (denied) return denied;
  const meta = await getAdminAuthMeta();
  return NextResponse.json(meta);
}

export async function POST(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = await req.json().catch(() => ({}));
    const currentPassword =
      typeof body.currentPassword === "string" ? body.currentPassword : "";
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

    const result = await changeAdminPassword(currentPassword, newPassword);
    if (!result.ok || !result.record) {
      return NextResponse.json(
        { ok: false, error: result.error || "ไม่สามารถเปลี่ยนรหัสผ่านได้" },
        { status: 400 }
      );
    }

    const token = createAdminSessionCookieValue(result.record.version);
    const res = NextResponse.json({
      ok: true,
      updatedAt: result.record.updatedAt,
      storage: result.storage,
    });
    res.cookies.set({
      ...getAdminCookieOptions(),
      value: token,
    });
    return res;
  } catch (err) {
    console.error("[AdminPassword] Change error:", err);
    return NextResponse.json(
      { ok: false, error: "เกิดข้อผิดพลาดระหว่างบันทึกรหัสผ่านใหม่" },
      { status: 500 }
    );
  }
}
