import { NextResponse } from "next/server";
import {
  createAdminSessionCookieValue,
  getAdminCookieOptions,
  verifyAdminPassword,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const password = typeof body.password === "string" ? body.password : "";

    const { valid, record } = await verifyAdminPassword(password);
    if (!valid) {
      return NextResponse.json(
        { ok: false, error: "รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง" },
        { status: 401 }
      );
    }

    const token = createAdminSessionCookieValue(record.version);
    const res = NextResponse.json({ ok: true });
    res.cookies.set({
      ...getAdminCookieOptions(),
      value: token,
    });
    return res;
  } catch (err) {
    console.error("[AdminLogin] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถเข้าสู่ระบบได้ในขณะนี้" },
      { status: 500 }
    );
  }
}
