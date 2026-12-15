import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { detectStatusFromIg } from "@/lib/ai-classifier";
import { ensureLiveStoreFresh } from "@/lib/ig-sync";
import { expireStalePendingOrders } from "@/lib/order-expiry";
import { sendTelegramPendingOrderAlert } from "@/lib/telegram";
import { buildThaiQrWithAmount, verifyThaiQrCrc } from "@/lib/thai-qr";
import type { IgComment } from "@/lib/types";
import {
  extractPostalCodeFromAddress,
  generateWebOrderId,
  getWebStockLocksLive,
  normalizeThaiPhone,
  normalizeThaiPostalCode,
  PENDING_ORDER_TTL_MS,
  saveWebOrder,
  setWebStockLocksForOrder,
  upsertCustomerProfile,
  type WebOrderItem,
  type WebOrderRecord,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FLAT_SHIPPING_FEE = 40;

async function checkLiveIgPostStatus(
  igPostId: string
): Promise<{ status: "available" | "reserved" | "sold"; evidence?: string } | null> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!token || !/^\d+$/.test(igPostId)) return null;

  try {
    const baseHost = token.startsWith("EAA")
      ? "https://graph.facebook.com/v22.0"
      : "https://graph.instagram.com/v22.0";
    const fields = "id,caption,comments.limit(10){id,text,username,timestamp}";
    const url = `${baseHost}/${encodeURIComponent(igPostId)}?fields=${encodeURIComponent(
      fields
    )}&access_token=${encodeURIComponent(token)}`;
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      caption?: string;
      comments?: { data?: Array<{ id: string; text?: string; username?: string; timestamp?: string }> };
    };
    const igUsername = process.env.IG_USERNAME || "sapapsupap.store";
    const comments: IgComment[] = (data.comments?.data ?? [])
      .filter((c) => Boolean(c.text && c.username))
      .map((c) => ({
        id: c.id,
        username: c.username || "",
        text: c.text || "",
        timestamp: c.timestamp || new Date().toISOString(),
      }));
    const det = detectStatusFromIg(data.caption || "", comments, igUsername, {
      syncSoldFromCaption: true,
      syncSoldFromOwnerComment: true,
    });
    return { status: det.status, evidence: det.statusEvidence };
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  try {
    const basePayload = process.env.TUNGNGERN_QR_PAYLOAD?.trim();
    if (!basePayload || !verifyThaiQrCrc(basePayload)) {
      return NextResponse.json(
        { ok: false, error: "ระบบรับชำระ QR ยังไม่พร้อมใช้งาน กรุณาเลือกสั่งผ่านแชท IG แทนครับ" },
        { status: 503 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      itemIds?: string[];
      customer?: {
        phone?: string;
        name?: string;
        address?: string;
        postalCode?: string;
        igHandle?: string;
        note?: string;
      };
    };

    const rawItemIds = Array.isArray(body.itemIds)
      ? Array.from(new Set(body.itemIds.map((id) => String(id || "").trim()).filter(Boolean)))
      : [];
    if (rawItemIds.length === 0 || rawItemIds.length > 20) {
      return NextResponse.json(
        { ok: false, error: "กรุณาเลือกสินค้าอย่างน้อย 1 ชิ้น (สูงสุด 20 ชิ้นต่อออเดอร์)" },
        { status: 400 }
      );
    }

    const phone = normalizeThaiPhone(body.customer?.phone || "");
    const name = String(body.customer?.name || "").trim();
    const rawAddress = String(body.customer?.address || "").trim();
    const postalCode = normalizeThaiPostalCode(body.customer?.postalCode || "");
    const igHandle = String(body.customer?.igHandle || "")
      .trim()
      .replace(/^@/, "")
      .slice(0, 60);
    const note = String(body.customer?.note || "").trim().slice(0, 280);

    if (!phone) {
      return NextResponse.json(
        { ok: false, error: "กรุณากรอกเบอร์โทรศัพท์ 10 หลักให้ถูกต้อง (เช่น 0812345678)" },
        { status: 400 }
      );
    }
    if (name.length < 2) {
      return NextResponse.json(
        { ok: false, error: "กรุณากรอกชื่อ-นามสกุลผู้รับครับ" },
        { status: 400 }
      );
    }
    if (rawAddress.length < 8) {
      return NextResponse.json(
        { ok: false, error: "กรุณากรอกที่อยู่จัดส่งให้ครบถ้วน (บ้านเลขที่/ตำบล/อำเภอ/จังหวัด)" },
        { status: 400 }
      );
    }
    if (!postalCode) {
      return NextResponse.json(
        { ok: false, error: "กรุณากรอกรหัสไปรษณีย์ 5 หลักให้ถูกต้อง (เช่น 10310, 45130)" },
        { status: 400 }
      );
    }
    const address = extractPostalCodeFromAddress(rawAddress).cleanAddress;

    // Release any stale pending_payment orders older than 10 minutes BEFORE checking stock availability!
    await expireStalePendingOrders({ force: true }).catch(() => {});

    // Authenticate real prices & stock strictly from server catalog + live locks (NEVER trust client prices!)
    const [db, liveLocks] = await Promise.all([
      ensureLiveStoreFresh(),
      getWebStockLocksLive(),
    ]);

    const productById = new Map(db.products.map((p) => [p.id, p]));
    const resolvedProducts = [];
    const unavailableCodes: string[] = [];
    const unpricedCodes: string[] = [];

    for (const id of rawItemIds) {
      const prod = productById.get(id);
      if (!prod || !prod.isProduct || prod.hiddenByAdmin) {
        return NextResponse.json(
          { ok: false, error: "ไม่พบสินค้าบางรายการในระบบ กรุณารีเฟรชหน้าเว็บแล้วลองใหม่ครับ" },
          { status: 404 }
        );
      }
      const lock = liveLocks[prod.id];
      if (lock || prod.status !== "available") {
        unavailableCodes.push(`[${prod.code}]`);
        continue;
      }
      if (!prod.price || prod.price <= 0) {
        unpricedCodes.push(`[${prod.code}]`);
        continue;
      }
      resolvedProducts.push(prod);
    }

    if (unavailableCodes.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          error: `ขออภัย สินค้า ${unavailableCodes.join(", ")} ติดจองหรือขายแล้ว ไม่สามารถชำระผ่านเว็บได้ กรุณานำออกจากตะกร้าครับ`,
          unavailableCodes,
        },
        { status: 409 }
      );
    }

    if (unpricedCodes.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          error: `สินค้า ${unpricedCodes.join(", ")} ไม่มีราคาระบุในโพสต์ กรุณาเลือกสั่งผ่านแอดมิน IG แทนครับ`,
        },
        { status: 400 }
      );
    }

    // Real-time IG post check for single-item posts so nobody pays for an item just sold/queued on IG!
    const liveChecks = await Promise.all(
      resolvedProducts.map(async (prod) => {
        if (prod.id.includes("_hat_")) return { prod, live: null };
        const live = await checkLiveIgPostStatus(prod.igPostId);
        return { prod, live };
      })
    );

    const justTakenOnIg = liveChecks.filter(
      (c) => c.live && c.live.status !== "available"
    );
    if (justTakenOnIg.length > 0) {
      const codes = justTakenOnIg.map((c) => `[${c.prod.code}]`).join(", ");
      return NextResponse.json(
        {
          ok: false,
          error: `ขออภัย สินค้า ${codes} เพิ่งติดจองหรือขายแล้วบน IG สักครู่นี้ กรุณานำออกจากตะกร้าก่อนชำระเงินครับ`,
        },
        { status: 409 }
      );
    }

    const orderItems: WebOrderItem[] = resolvedProducts.map((p) => ({
      id: p.id,
      code: p.code,
      title: p.title,
      size: p.size,
      color: p.color,
      price: p.price!,
      imageUrl: p.imageUrl,
      igPermalink: p.igPermalink,
    }));

    const subtotal = orderItems.reduce((sum, it) => sum + it.price, 0);
    const shippingFee = FLAT_SHIPPING_FEE;
    const grandTotal = subtotal + shippingFee;
    const orderId = generateWebOrderId();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + PENDING_ORDER_TTL_MS).toISOString();

    const order: WebOrderRecord = {
      orderId,
      createdAt: nowIso,
      updatedAt: nowIso,
      status: "pending_payment",
      paymentMethod: "web_qr",
      customer: {
        phone,
        name: name.slice(0, 120),
        address: address.slice(0, 500),
        postalCode,
        ...(igHandle ? { igHandle } : {}),
        ...(note ? { note } : {}),
      },
      items: orderItems,
      subtotal,
      shippingFee,
      grandTotal,
      qrMode: "dynamic",
    };

    // 1. Save customer profile (without incrementing orderCount yet), persist pending order,
    //    LOCK items on web for 10 min (NO IG comment yet!), and alert Admin on Telegram to avoid IG collision!
    await Promise.all([
      upsertCustomerProfile({
        phone,
        name,
        address,
        postalCode,
        igHandle: igHandle || undefined,
        source: "web",
        incrementOrderCount: false,
      }),
      saveWebOrder(order),
      setWebStockLocksForOrder(
        orderItems.map((it) => ({ id: it.id, code: it.code })),
        "reserved",
        order.orderId,
        `⏳ รอโอนหน้าเว็บ (#${order.orderId}) · ล็อก 10 นาที`
      ),
      sendTelegramPendingOrderAlert(order, expiresAtIso).catch((err) => {
        console.warn("[Web Checkout Create] Pending Telegram alert error:", err);
      }),
    ]);

    // Generate exact-amount Dynamic Tung Ngern QR + Original fallback QR
    const dynamicQr = buildThaiQrWithAmount(basePayload, grandTotal, "dynamic");
    const originalQr = buildThaiQrWithAmount(basePayload, null, "original");

    const [dynamicQrDataUrl, originalQrDataUrl] = await Promise.all([
      QRCode.toDataURL(dynamicQr.payload, {
        errorCorrectionLevel: "M",
        margin: 2,
        width: 520,
        color: { dark: "#111110", light: "#FFFFFF" },
      }),
      QRCode.toDataURL(originalQr.payload, {
        errorCorrectionLevel: "M",
        margin: 2,
        width: 520,
        color: { dark: "#111110", light: "#FFFFFF" },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      order: {
        orderId: order.orderId,
        createdAt: order.createdAt,
        expiresAt: expiresAtIso,
        holdSeconds: Math.round(PENDING_ORDER_TTL_MS / 1000),
        subtotal: order.subtotal,
        shippingFee: order.shippingFee,
        grandTotal: order.grandTotal,
        items: order.items,
        customer: order.customer,
      },
      payment: {
        merchantName: "สภาพสุภาพ.สโตร์",
        accountHolder: "น.ส. ญาณิศา เนื่องโนราช",
        dynamicQrDataUrl,
        originalQrDataUrl,
        crcValid: verifyThaiQrCrc(dynamicQr.payload),
      },
    });
  } catch (err) {
    console.error("[Web Checkout Create] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถสร้างรายการชำระเงินได้ในขณะนี้ กรุณาลองใหม่ครับ" },
      { status: 500 }
    );
  }
}
