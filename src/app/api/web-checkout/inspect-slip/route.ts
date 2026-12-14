import { NextResponse } from "next/server";
import {
  auditSlipWithAiVision,
  sha256Buffer,
  signInspectToken,
} from "@/lib/slip-ai";
import { verifyBankSlipBuffer } from "@/lib/slip-verifier";
import { getUsedSlip, getWebOrder } from "@/lib/web-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Instant AI Slip Pre-Check API — called the moment the customer attaches a slip image!
 * Checks:
 *  1) Valid Bank of Thailand Mini-QR + CRC
 *  2) Anti-duplicate slip check (used_slips in Supabase)
 *  3) Vision AI audit: genuine bank transfer slip, exact Baht amount match,
 *     valid recent transfer timestamp, store recipient match, no edit tampering
 *  4) Optional EasySlip / SlipOK bank API check (if configured)
 * Returns a short-lived HMAC `inspectToken` bound to (orderId + slipSha256 + grandTotal)
 * so final submission is instant without billing/running Vision AI twice.
 */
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
        { ok: false, error: "กรุณาเลือกรูปสลิปการโอนเงินก่อนครับ" },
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
        { ok: false, error: "ไม่พบข้อมูลออเดอร์นี้ในระบบ กรุณากดสร้าง QR ใหม่อีกครั้งครับ" },
        { status: 404 }
      );
    }

    if (order.status !== "pending_payment") {
      return NextResponse.json(
        { ok: false, error: "ออเดอร์นี้ถูกดำเนินการไปแล้วครับ" },
        { status: 409 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // 1. Mini-QR + CRC + optional EasySlip/SlipOK bank check
    const qrCheck = await verifyBankSlipBuffer(buffer, order.grandTotal);
    if (!qrCheck.ok || !qrCheck.parsed?.transRef || !qrCheck.parsed?.sendingBankCode) {
      return NextResponse.json(
        {
          ok: false,
          stage: "mini_qr",
          error:
            qrCheck.error ||
            "ไม่พบ QR สลิปธนาคารมาตรฐาน กรุณาแนบรูปสลิปเต็มใบจากแอปธนาคารครับ",
        },
        { status: qrCheck.statusCode ?? 422 }
      );
    }

    const bankCode = qrCheck.parsed.sendingBankCode;
    const bankName = qrCheck.parsed.sendingBankName || `ธนาคารรหัส ${bankCode}`;
    const transRef = qrCheck.parsed.transRef;

    // 2. Anti-duplicate slip check
    const existingSlip = await getUsedSlip(bankCode, transRef);
    if (existingSlip && existingSlip.orderId !== order.orderId) {
      return NextResponse.json(
        {
          ok: false,
          stage: "duplicate",
          error: `สลิปนี้ (Ref: ${transRef}) เคยถูกใช้ยืนยันออเดอร์อื่นไปแล้ว ไม่สามารถใช้ซ้ำได้ครับ`,
        },
        { status: 409 }
      );
    }

    // 3. Vision AI audit (amount + timestamp + recipient + authenticity)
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
          stage: "ai_vision",
          error:
            aiAudit.rejectReason ||
            "AI ตรวจสอบสลิปไม่ผ่าน (ยอดเงินหรือวันเวลาไม่ตรง) กรุณาแนบสลิปใหม่ครับ",
          aiReport: {
            provider: aiAudit.provider,
            model: aiAudit.model ?? null,
            checks: aiAudit.checks,
            amountBaht: aiAudit.extraction?.amountBaht ?? null,
            expectedAmount: order.grandTotal,
            transferDateRaw: aiAudit.extraction?.transferDateRaw ?? null,
            recipientName: aiAudit.extraction?.recipientName ?? null,
            senderName: aiAudit.extraction?.senderName ?? null,
            summaryTh: aiAudit.extraction?.summaryTh ?? null,
            sendingBankName: bankName,
            transRef,
          },
        },
        { status: 422 }
      );
    }

    // Fail closed if AI Vision isn't reachable AND no Bank API (EasySlip/SlipOK) verified the amount
    if (!aiAudit.ran && qrCheck.verificationTier !== "bank_api") {
      return NextResponse.json(
        {
          ok: false,
          stage: "ai_unavailable",
          aiUnavailableReason: aiAudit.unavailableReason ?? null,
          error:
            "ระบบ AI ตรวจสอบสลิปไม่พร้อมใช้งานชั่วคราว ไม่สามารถยืนยันยอดเงินอัตโนมัติได้ กรุณาลองแนบใหม่อีกครั้ง หรือเลือก \"จ่ายผ่านแอดมิน IG\" แทนครับ",
        },
        { status: 503 }
      );
    }

    const slipSha256 = sha256Buffer(buffer);
    const inspectToken = signInspectToken({
      orderId: order.orderId,
      slipSha256,
      expectedAmount: order.grandTotal,
      exp: Date.now() + 10 * 60 * 1000, // 10 min validity
      sendingBankCode: bankCode,
      sendingBankName: bankName,
      transRef,
      aiRan: aiAudit.ran,
      aiProvider: aiAudit.provider,
      aiModel: aiAudit.model,
      aiAmount: aiAudit.extraction?.amountBaht ?? qrCheck.verifiedAmount ?? order.grandTotal,
      aiDateRaw: aiAudit.extraction?.transferDateRaw ?? qrCheck.slipDate ?? null,
      aiDateIso: aiAudit.extraction?.transferDateIso ?? qrCheck.slipDate ?? null,
      aiRecipient: aiAudit.extraction?.recipientName ?? qrCheck.receiverName ?? null,
      aiSenderName: aiAudit.extraction?.senderName ?? null,
      aiSummaryTh: aiAudit.extraction?.summaryTh ?? null,
    });

    return NextResponse.json({
      ok: true,
      inspectToken,
      aiReport: {
        provider: aiAudit.ran ? aiAudit.provider : qrCheck.bankApiProvider || "bank_api",
        model: aiAudit.model ?? null,
        checks: aiAudit.ran
          ? aiAudit.checks
          : {
              isBankSlip: true,
              amountMatch: true,
              timeValid: true,
              recipientMatch: true,
              noTamperSignals: true,
            },
        amountBaht: aiAudit.extraction?.amountBaht ?? qrCheck.verifiedAmount ?? order.grandTotal,
        expectedAmount: order.grandTotal,
        transferDateRaw: aiAudit.extraction?.transferDateRaw ?? qrCheck.slipDate ?? null,
        recipientName: aiAudit.extraction?.recipientName ?? qrCheck.receiverName ?? null,
        senderName: aiAudit.extraction?.senderName ?? null,
        summaryTh: aiAudit.extraction?.summaryTh ?? "ตรวจสอบสลิปตรงยอดและเวลาเรียบร้อย",
        sendingBankName: bankName,
        transRef,
      },
    });
  } catch (err) {
    console.error("[Web Checkout Inspect Slip] Error:", err);
    return NextResponse.json(
      { ok: false, error: "ไม่สามารถตรวจสอบสลิปได้ในขณะนี้ กรุณาลองแนบใหม่อีกครั้งครับ" },
      { status: 500 }
    );
  }
}
