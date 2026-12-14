import { NextResponse } from "next/server";
import { verifyBankSlipBuffer } from "@/lib/slip-verifier";
import { sendOrderToTelegram } from "@/lib/telegram";
import {
  getUsedSlip,
  getWebOrder,
  getWebStockLocksLive,
  makeSlipKey,
  markSlipUsed,
  saveWebOrder,
  setWebStockLocksForOrder,
  upsertCustomerProfile,
  type WebOrderRecord,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const orderId = String(formData.get("orderId") || "").trim();
    const file = formData.get("slip");

    if (!orderId) {
      return NextResponse.json(
        { ok: false, error: "ไม่พบรหัสออเดอร์ กรุณาสร้าง QR ใหม่อีกครั้งครับ" },
        { status: 400 }
      );
    }

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { ok: false, error: "กรุณาแนบรูปสลิปการโอนเงินก่อนกดยืนยันครับ" },
        { status: 400 }
      );
    }

    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json(
        { ok: false, error: "ขนาดรูปสลิปใหญ่เกิน 10 MB กรุณาเลือกรูปใหม่ครับ" },
        { status: 400 }
      );
    }

    const order = await getWebOrder(orderId);
    if (!order) {
      return NextResponse.json(
        { ok: false, error: "ไม่พบข้อมูลออเดอร์นี้ในระบบ กรุณาสั่งซื้อใหม่อีกครั้งครับ" },
        { status: 404 }
      );
    }

    // Idempotent return if this exact order was already paid & submitted
    if (
      order.status === "paid_verified" ||
      order.status === "paid_pending_review" ||
      order.status === "confirmed"
    ) {
      return NextResponse.json({
        ok: true,
        alreadySubmitted: true,
        order,
        lockedStatus: order.status === "paid_verified" || order.status === "confirmed" ? "sold" : "reserved",
      });
    }

    if (order.status === "cancelled") {
      return NextResponse.json(
        { ok: false, error: "ออเดอร์นี้ถูกยกเลิกไปแล้ว กรุณาสร้างรายการใหม่ครับ" },
        { status: 409 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const verification = await verifyBankSlipBuffer(buffer, order.grandTotal);
    if (!verification.ok || !verification.parsed?.transRef || !verification.parsed?.sendingBankCode) {
      return NextResponse.json(
        {
          ok: false,
          error:
            verification.error ||
            "ตรวจสอบสลิปไม่ผ่าน กรุณาแนบรูปสลิปการโอนจากแอปธนาคารที่มี QR ชัดเจนครับ",
        },
        { status: verification.statusCode ?? 422 }
      );
    }

    const bankCode = verification.parsed.sendingBankCode;
    const bankName = verification.parsed.sendingBankName || `ธนาคารรหัส ${bankCode}`;
    const transRef = verification.parsed.transRef;

    // Anti-duplicate / anti-replay check across all past orders
    const existingSlip = await getUsedSlip(bankCode, transRef);
    if (existingSlip && existingSlip.orderId !== order.orderId) {
      return NextResponse.json(
        {
          ok: false,
          error: `สลิปนี้ (Ref: ${transRef}) ถูกใช้ยืนยันออเดอร์อื่นไปแล้ว ไม่สามารถใช้ซ้ำได้ครับ`,
        },
        { status: 409 }
      );
    }

    // Check if another customer locked any of these 1-of-1 items while this user was paying
    const currentLocks = await getWebStockLocksLive();
    const conflictItems = order.items.filter(
      (it) => currentLocks[it.id] && currentLocks[it.id].orderId !== order.orderId
    );

    const nowIso = new Date().toISOString();
    const isBankApiVerified = verification.verificationTier === "bank_api";
    const lockTargetStatus: "sold" | "reserved" = isBankApiVerified ? "sold" : "reserved";

    const updatedOrder: WebOrderRecord = {
      ...order,
      updatedAt: nowIso,
      status: isBankApiVerified ? "paid_verified" : "paid_pending_review",
      customer: {
        ...order.customer,
        ...(conflictItems.length > 0
          ? {
              note: `[⚠️ โอนชนกันกับออเดอร์อื่น: ${conflictItems
                .map((i) => i.code)
                .join(", ")}] ${order.customer.note || ""}`.trim(),
            }
          : {}),
      },
      slip: {
        transRef,
        sendingBankCode: bankCode,
        sendingBankName: bankName,
        verificationTier: verification.verificationTier ?? "local_mini_qr",
        bankApiProvider: verification.bankApiProvider,
        verifiedAmount: verification.verifiedAmount ?? null,
        receiverName: verification.receiverName ?? null,
        slipDate: verification.slipDate ?? null,
        submittedAt: nowIso,
      },
    };

    // 1. Mark slip permanently used + lock non-conflicting items + increment customer order count
    const lockableItems = order.items.filter(
      (it) => !currentLocks[it.id] || currentLocks[it.id].orderId === order.orderId
    );

    await Promise.all([
      markSlipUsed({
        slipKey: makeSlipKey(bankCode, transRef),
        sendingBankCode: bankCode,
        transRef,
        orderId: order.orderId,
        amount: order.grandTotal,
        usedAt: nowIso,
      }),
      lockableItems.length > 0
        ? setWebStockLocksForOrder(
            lockableItems.map((it) => ({ id: it.id, code: it.code })),
            lockTargetStatus,
            order.orderId,
            isBankApiVerified
              ? `ขายแล้วผ่านเว็บ (#${order.orderId})`
              : `โอนผ่านเว็บแล้ว · รอแอดมินเช็กยอด (#${order.orderId})`
          )
        : Promise.resolve(),
      upsertCustomerProfile({
        phone: order.customer.phone,
        name: order.customer.name,
        address: order.customer.address,
        igHandle: order.customer.igHandle,
        incrementOrderCount: true,
      }),
    ]);

    // 2. Send Slip Photo + Full Order Details to Admin Telegram Group
    const tgResult = await sendOrderToTelegram(updatedOrder, buffer);
    if (tgResult.ok) {
      updatedOrder.telegramNotifiedAt = new Date().toISOString();
      updatedOrder.telegramError = undefined;
    } else {
      updatedOrder.telegramError = tgResult.error;
      console.error("[Web Checkout] Telegram notify error:", tgResult.error);
    }

    await saveWebOrder(updatedOrder);

    return NextResponse.json({
      ok: true,
      order: updatedOrder,
      lockedStatus: lockTargetStatus,
      lockedItemIds: lockableItems.map((i) => i.id),
      conflictCodes: conflictItems.map((i) => i.code),
      telegramSent: tgResult.ok,
    });
  } catch (err) {
    console.error("[Web Checkout Submit Slip] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถตรวจสอบสลิปได้ในขณะนี้ กรุณาลองกดส่งใหม่อีกครั้งครับ" },
      { status: 500 }
    );
  }
}
