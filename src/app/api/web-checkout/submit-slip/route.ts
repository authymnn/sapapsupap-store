import { NextResponse } from "next/server";
import { postIgBotReservedComments } from "@/lib/ig-comment-bot";
import { sendWebOrderSummaryToCustomerIgDm } from "@/lib/ig-customer-dm";
import {
  auditSlipWithAiVision,
  sha256Buffer,
  verifyInspectToken,
} from "@/lib/slip-ai";
import { verifyBankSlipBuffer } from "@/lib/slip-verifier";
import { sendOrderToTelegram } from "@/lib/telegram";
import {
  getUsedSlip,
  getWebOrder,
  getWebStockLocksLive,
  makeSlipKey,
  markSlipUsed,
  saveOrderSlipImage,
  saveWebOrder,
  setWebStockLocksForOrder,
  upsertCustomerProfile,
  type WebOrderRecord,
} from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const orderId = String(formData.get("orderId") || "").trim();
    const inspectTokenRaw = String(formData.get("inspectToken") || "").trim();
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

    // Idempotent return if this exact order was already submitted
    if (
      order.status === "paid_verified" ||
      order.status === "paid_pending_review" ||
      order.status === "confirmed"
    ) {
      return NextResponse.json({
        ok: true,
        alreadySubmitted: true,
        order,
        lockedStatus: order.status === "confirmed" ? "sold" : "reserved",
      });
    }

    if (order.status === "cancelled") {
      return NextResponse.json(
        {
          ok: false,
          expired: true,
          error:
            "ออเดอร์นี้หมดเวลาโอน 10 นาทีหรือถูกยกเลิกไปแล้ว สินค้าถูกคืนเข้าตะกร้าแล้ว กรุณากดสั่งซื้อใหม่อีกครั้งครับ",
        },
        { status: 409 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const slipHash = sha256Buffer(buffer);

    // Reuse tamper-proof inspectToken ONLY if it strictly matches (orderId + exact image sha256 + grandTotal)
    const trustedInspect = verifyInspectToken(
      inspectTokenRaw,
      order.orderId,
      slipHash,
      order.grandTotal
    );

    let bankCode: string;
    let bankName: string;
    let transRef: string;
    let verificationTier: "bank_api" | "ai_vision" | "local_mini_qr" = "ai_vision";
    let bankApiProvider: "easyslip" | "slipok" | undefined;
    let verifiedAmount: number | null = null;
    let receiverName: string | null = null;
    let slipDate: string | null = null;
    let aiProvider: string | undefined;
    let aiModel: string | undefined;
    let aiSenderName: string | null = null;
    let aiSummaryTh: string | null = null;

    if (trustedInspect) {
      bankCode = trustedInspect.sendingBankCode;
      bankName = trustedInspect.sendingBankName;
      transRef = trustedInspect.transRef;
      verificationTier = trustedInspect.aiRan ? "ai_vision" : "bank_api";
      verifiedAmount = trustedInspect.aiAmount ?? order.grandTotal;
      receiverName = trustedInspect.aiRecipient ?? null;
      slipDate = trustedInspect.aiDateRaw ?? trustedInspect.aiDateIso ?? null;
      aiProvider = trustedInspect.aiProvider;
      aiModel = trustedInspect.aiModel;
      aiSenderName = trustedInspect.aiSenderName ?? null;
      aiSummaryTh = trustedInspect.aiSummaryTh ?? null;
    } else {
      // Full server-side Mini-QR + AI Vision verification (never bypassable!)
      const qrCheck = await verifyBankSlipBuffer(buffer, order.grandTotal);
      if (!qrCheck.ok || !qrCheck.parsed?.transRef || !qrCheck.parsed?.sendingBankCode) {
        return NextResponse.json(
          {
            ok: false,
            error:
              qrCheck.error ||
              "ตรวจสอบสลิปไม่ผ่าน กรุณาแนบรูปสลิปการโอนจากแอปธนาคารที่มี QR ชัดเจนครับ",
          },
          { status: qrCheck.statusCode ?? 422 }
        );
      }

      bankCode = qrCheck.parsed.sendingBankCode;
      bankName = qrCheck.parsed.sendingBankName || `ธนาคารรหัส ${bankCode}`;
      transRef = qrCheck.parsed.transRef;
      bankApiProvider = qrCheck.bankApiProvider;

      const oidcToken = req.headers.get("x-vercel-oidc-token");
      const aiAudit = await auditSlipWithAiVision(
        buffer,
        order.grandTotal,
        order.createdAt,
        oidcToken
      );

      if (aiAudit.ran && !aiAudit.passed) {
        return NextResponse.json(
          {
            ok: false,
            error:
              aiAudit.rejectReason ||
              "ตรวจสอบสลิปไม่ผ่าน (ยอดเงินหรือวันเวลาไม่ตรง) กรุณาแนบสลิปใหม่ครับ",
          },
          { status: 422 }
        );
      }

      if (!aiAudit.ran && qrCheck.verificationTier !== "bank_api") {
        return NextResponse.json(
          {
            ok: false,
            error:
              "ระบบตรวจสอบสลิปไม่พร้อมใช้งานชั่วคราว กรุณาลองแนบใหม่อีกครั้ง หรือเลือกสั่งผ่านแอดมิน IG แทนครับ",
          },
          { status: 503 }
        );
      }

      verificationTier =
        qrCheck.verificationTier === "bank_api" ? "bank_api" : "ai_vision";
      verifiedAmount =
        aiAudit.extraction?.amountBaht ?? qrCheck.verifiedAmount ?? order.grandTotal;
      receiverName = aiAudit.extraction?.recipientName ?? qrCheck.receiverName ?? null;
      slipDate =
        aiAudit.extraction?.transferDateRaw ??
        aiAudit.extraction?.transferDateIso ??
        qrCheck.slipDate ??
        null;
      aiProvider = aiAudit.ran ? aiAudit.provider : undefined;
      aiModel = aiAudit.model;
      aiSenderName = aiAudit.extraction?.senderName ?? null;
      aiSummaryTh = aiAudit.extraction?.summaryTh ?? null;
    }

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
    const lockableItems = order.items.filter(
      (it) => !currentLocks[it.id] || currentLocks[it.id].orderId === order.orderId
    );

    const nowIso = new Date().toISOString();
    // Keep status as "reserved" on web & IG bot comment until human admin confirms ("ยืนยัน" / "SOLD")!
    const lockTargetStatus: "reserved" = "reserved";

    // Post 🤖 [บอทเว็บ] ติดจองแล้ว comment on each lockable item's IG post!
    const igBotOutcome =
      lockableItems.length > 0
        ? await postIgBotReservedComments(lockableItems, order.orderId)
        : { posted: [], errors: [] };

    const updatedOrder: WebOrderRecord = {
      ...order,
      updatedAt: nowIso,
      status: "paid_pending_review",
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
        verificationTier,
        bankApiProvider,
        verifiedAmount,
        receiverName,
        slipDate,
        submittedAt: nowIso,
        aiProvider,
        aiModel,
        aiSenderName,
        aiSummaryTh,
        igBotComments: igBotOutcome.posted,
        igBotCommentErrors:
          igBotOutcome.errors.length > 0 ? igBotOutcome.errors : undefined,
        hasSlipImage: true,
      },
    };

    // 1. Save slip image privately in Supabase + mark slip used + upgrade lock to รอยืนยัน + increment customer order count
    await Promise.all([
      saveOrderSlipImage(order.orderId, buffer).catch((err) => {
        console.warn("[Web Checkout] Failed saving slip image:", err);
      }),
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
            `🤖 รอยืนยันยอด (#${order.orderId}) · รอแอดมินเช็กยอด`
          )
        : Promise.resolve(),
      upsertCustomerProfile({
        phone: order.customer.phone,
        name: order.customer.name,
        address: order.customer.address,
        postalCode: order.customer.postalCode,
        igHandle: order.customer.igHandle,
        source: "web",
        incrementOrderCount: true,
        incrementItemCount: order.items.length,
      }),
    ]);

    // 2. Send Slip Photo + Full Order Details to Admin Telegram Group & Auto-DM customer IG if within 24h window
    const [tgResult, igDmResult] = await Promise.all([
      sendOrderToTelegram(updatedOrder, buffer),
      sendWebOrderSummaryToCustomerIgDm(updatedOrder, "pending_review"),
    ]);
    if (tgResult.ok) {
      updatedOrder.telegramNotifiedAt = new Date().toISOString();
      updatedOrder.telegramError = undefined;
    } else {
      updatedOrder.telegramError = tgResult.error;
      console.error("[Web Checkout] Telegram notify error:", tgResult.error);
    }

    await saveWebOrder(updatedOrder);

    const igUsername = (process.env.IG_USERNAME || "sapapsupap.store").replace(/^@/, "");
    return NextResponse.json({
      ok: true,
      order: updatedOrder,
      lockedStatus: lockTargetStatus,
      lockedItemIds: lockableItems.map((i) => i.id),
      conflictCodes: conflictItems.map((i) => i.code),
      igBotPostedCodes: igBotOutcome.posted.map((p) => p.code),
      igDmSent: igDmResult.sent,
      igDmReason: igDmResult.reason,
      igReceiptUrl: `https://ig.me/m/${igUsername}?ref=order_${updatedOrder.orderId}`,
      telegramSent: tgResult.ok,
    });
  } catch (err) {
    console.error("[Web Checkout Submit Slip] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถยืนยันคำสั่งซื้อได้ในขณะนี้ กรุณาลองกดส่งอีกครั้งครับ" },
      { status: 500 }
    );
  }
}
