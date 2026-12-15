import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { fetchCustomerIgDmHistory } from "@/lib/ig-dm-importer";
import {
  getCustomerByPhone,
  listWebOrders,
  normalizeThaiPhone,
  normalizeThaiPostalCode,
  upsertCustomerProfile,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const { searchParams } = new URL(req.url);
    const phone = normalizeThaiPhone(searchParams.get("phone") || "");
    const liveIg = searchParams.get("liveIg") === "1";
    if (!phone) {
      return NextResponse.json({ ok: false, error: "เบอร์โทรศัพท์ไม่ถูกต้อง" }, { status: 400 });
    }

    const [customer, allOrders] = await Promise.all([
      getCustomerByPhone(phone),
      listWebOrders(200),
    ]);

    if (!customer) {
      return NextResponse.json({ ok: false, error: "ไม่พบข้อมูลลูกค้ารายนี้" }, { status: 404 });
    }

    const webOrders = allOrders.filter((o) => o.customer.phone === phone);

    // Default: serve stored IG order history directly from Supabase (instant, zero IG API latency!)
    let igHistory = {
      itemCodes: customer.igItemCodes ?? [],
      sessions: customer.igOrderHistory ?? [],
      igTotalSpent: customer.igTotalSpent ?? 0,
      source: "supabase" as "supabase" | "live_ig",
    };

    // Only call live IG API when explicitly requested (?liveIg=1), then persist back to Supabase
    if (liveIg && customer.igScopedId) {
      const fresh = await fetchCustomerIgDmHistory(customer.igScopedId);
      const mergedCodes = Array.from(new Set([...igHistory.itemCodes, ...fresh.itemCodes]));
      const mergedSessions =
        fresh.sessions.length > 0 ? fresh.sessions : igHistory.sessions;
      const mergedSpent = Math.max(igHistory.igTotalSpent, fresh.igTotalSpent);
      igHistory = {
        itemCodes: mergedCodes,
        sessions: mergedSessions,
        igTotalSpent: mergedSpent,
        source: "live_ig",
      };
      if (mergedCodes.length > 0 || mergedSessions.length > 0 || mergedSpent > 0) {
        await upsertCustomerProfile({
          phone: customer.phone,
          name: customer.name,
          address: customer.address,
          postalCode: customer.postalCode,
          igHandle: customer.igHandle,
          igScopedId: customer.igScopedId,
          source: customer.source,
          igItemCodes: mergedCodes,
          igOrderHistory: mergedSessions,
          igTotalSpent: mergedSpent,
        }).catch(() => {});
      }
    }

    const webPaidTotal = webOrders
      .filter(
        (o) =>
          o.status === "confirmed" ||
          o.status === "paid_verified" ||
          o.status === "paid_pending_review"
      )
      .reduce((sum, o) => sum + (o.grandTotal || 0), 0);

    return NextResponse.json({
      ok: true,
      customer: {
        ...customer,
        igTotalSpent: igHistory.igTotalSpent,
        webTotalSpent: webPaidTotal,
      },
      webOrders,
      igHistory,
    });
  } catch (err) {
    console.error("[Admin Customers GET] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถโหลดประวัติลูกค้าได้" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      phone?: string;
      name?: string;
      address?: string;
      postalCode?: string;
      igHandle?: string;
      igTotalSpent?: number | string | null;
    };

    const phone = normalizeThaiPhone(body.phone || "");
    const name = String(body.name || "").trim();
    const address = String(body.address || "").trim();
    const rawPostal = String(body.postalCode || "").trim();
    const postalCode = rawPostal ? normalizeThaiPostalCode(rawPostal) : null;
    const igHandle = String(body.igHandle || "").trim().replace(/^@/, "");
    const hasManualSpent =
      body.igTotalSpent !== undefined &&
      body.igTotalSpent !== null &&
      String(body.igTotalSpent).trim() !== "";
    const parsedManualSpent = hasManualSpent ? Math.round(Number(body.igTotalSpent)) : undefined;

    if (!phone) {
      return NextResponse.json({ ok: false, error: "เบอร์โทรศัพท์ไม่ถูกต้อง" }, { status: 400 });
    }
    if (name.length < 2) {
      return NextResponse.json({ ok: false, error: "กรุณากรอกชื่อลูกค้า" }, { status: 400 });
    }
    if (address.length < 6) {
      return NextResponse.json({ ok: false, error: "กรุณากรอกที่อยู่จัดส่งให้ครบถ้วน" }, { status: 400 });
    }
    if (rawPostal && !postalCode) {
      return NextResponse.json({ ok: false, error: "รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก" }, { status: 400 });
    }
    if (
      hasManualSpent &&
      (parsedManualSpent === undefined || !Number.isFinite(parsedManualSpent) || parsedManualSpent < 0)
    ) {
      return NextResponse.json({ ok: false, error: "ยอดซื้อสะสมต้องเป็นตัวเลข 0 ขึ้นไป" }, { status: 400 });
    }

    const existing = await getCustomerByPhone(phone);
    const updated = await upsertCustomerProfile({
      phone,
      name,
      address,
      postalCode: postalCode || undefined,
      igHandle: igHandle || undefined,
      igScopedId: existing?.igScopedId,
      source: existing?.source || "web",
      incrementOrderCount: false,
      incrementItemCount: 0,
      ...(hasManualSpent && parsedManualSpent !== undefined
        ? { igTotalSpent: parsedManualSpent, igTotalSpentExact: true }
        : {}),
    });

    return NextResponse.json({
      ok: true,
      customer: updated,
    });
  } catch (err) {
    console.error("[Admin Customers PATCH] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถบันทึกข้อมูลลูกค้าได้" },
      { status: 500 }
    );
  }
}
