import { after, NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/admin-auth";
import { getRecentWebhookLogs } from "@/lib/cart-orders";
import {
  cancelQueueAndAutoPromoteNext,
  confirmAndSendCustomerQueueBundle,
  markCustomerQueueManualPaid,
  maybeRunOpportunistic1hReminders,
  recheckCustomerQueuePaymentLive,
  reconcilePaidQueuesAgainstPulledOrders,
  revalidateAllActiveCommentQueues,
  runIdleQueue1HourReminders,
  sendPaymentDmToQueuedCommenter,
} from "@/lib/ig-automation";
import { batchResolveIgDisplayNames } from "@/lib/ig-customer-dm";
import { buildSignedIgQrCardUrl } from "@/lib/ig-qr-card";
import {
  findCustomerByIgHandle,
  getIgBotSettings,
  getIgDmSession,
  listIgCommentQueues,
  updateIgBotSettings,
  updateIgCommentQueue,
} from "@/lib/web-orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  const [settings, fetchedQueues] = await Promise.all([
    getIgBotSettings(),
    listIgCommentQueues({ limit: 80 }),
  ]);
  const rawQueues = await reconcilePaidQueuesAgainstPulledOrders(fetchedQueues).catch(
    () => fetchedQueues
  );

  // Enrich active queue items with real IG Profile Display Names (cached)
  const nameMap = await batchResolveIgDisplayNames(
    rawQueues
      .filter((q) => q.status === "queued" || q.status === "confirmed")
      .map((q) => ({
        igScopedId: q.commenterIgsid,
        igHandle: q.commenterUsername,
        igDisplayName: q.commenterName,
      }))
  ).catch(() => new Map<string, string>());

  const queues = rawQueues.map((q) =>
    !q.commenterName && q.commenterIgsid && nameMap.has(q.commenterIgsid)
      ? { ...q, commenterName: nameMap.get(q.commenterIgsid) }
      : q
  );

  after(async () => {
    await maybeRunOpportunistic1hReminders().catch(() => {});
  });

  const qrPreviewUrl = buildSignedIgQrCardUrl(
    {
      code: "L240.48, L240.50",
      price: 550,
      ship: settings.shippingFee ?? 40,
      q: 1,
      count: 2,
    },
    { relative: true }
  );

  const returningQrPreviewUrl = buildSignedIgQrCardUrl(
    {
      code: "L241.37",
      price: 260,
      ship: settings.shippingFee ?? 40,
      q: 1,
      count: 1,
      title: "NONG NONG cotton 70% nylon 30% กางเกงทรงกระบอกผ้าร่ม",
      savedAddr: "อิสริศา · หมู่บ้านลินแกรนด์อเวนิว 131/104 ถนนกาญจนาภิเษก สะพานสูง กทม 10250 · 0991938396",
    },
    { relative: true }
  );

  return NextResponse.json({
    ok: true,
    settings,
    queues,
    qrPreviewUrl,
    returningQrPreviewUrl,
    hasTungNgernQr: Boolean(process.env.TUNGNGERN_QR_PAYLOAD?.trim()),
    webhookLogs: getRecentWebhookLogs(),
  });
}

export async function PATCH(req: Request) {
  const denied = await requireAdminAuth();
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "ข้อมูลคำขอไม่ถูกต้อง" }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "update_settings";

  if (action === "revalidate_queues") {
    const result = await revalidateAllActiveCommentQueues();
    const updatedQueues = await listIgCommentQueues({ limit: 80 });
    return NextResponse.json({
      ok: true,
      ...result,
      queues: updatedQueues,
    });
  }

  if (action === "run_1h_reminders") {
    const result = await runIdleQueue1HourReminders();
    const updatedQueues = await listIgCommentQueues({ limit: 80 });
    return NextResponse.json({
      ...result,
      queues: updatedQueues,
    });
  }

  if (action === "confirm_and_send_bundle") {
    const rawIds = Array.isArray(body.queueIds) ? body.queueIds : [];
    const queueIds = rawIds
      .map((x) => Number(x))
      .filter((n) => Number.isFinite(n) && n > 0);

    if (queueIds.length === 0) {
      return NextResponse.json(
        { error: "กรุณาเลือกอย่างน้อย 1 รายการเพื่อรวมยอดส่งให้ลูกค้า" },
        { status: 400 }
      );
    }

    const queues = await listIgCommentQueues({ limit: 150 });
    const idSet = new Set(queueIds);
    const targetItems = queues.filter((q) => idSet.has(q.id) && q.status !== "cancelled");
    if (targetItems.length === 0) {
      return NextResponse.json(
        { error: "ไม่พบรายการคิวที่เลือกในระบบ" },
        { status: 404 }
      );
    }

    const res = await confirmAndSendCustomerQueueBundle({
      items: targetItems,
      triggeredBy: "admin",
    });
    const updatedQueues = await listIgCommentQueues({ limit: 80 });

    return NextResponse.json({
      ok: res.ok,
      allDeleted: res.allDeleted,
      blockedByEarlierQueue: res.blockedByEarlierQueue,
      deletedCodes: res.deletedCodes,
      outrankedItems: res.outrankedItems,
      dmSent: res.dmSent,
      qrSent: res.qrSent,
      needsManualCopy: res.needsManualCopy,
      summaryText: res.summaryText,
      qrImageUrl: res.qrImageUrl,
      igHandle: res.igHandle,
      customerName: res.customerName,
      subtotal: res.subtotal,
      grandTotal: res.grandTotal,
      itemCodes: res.itemCodes,
      error: res.error,
      queues: updatedQueues,
    });
  }

  if (action === "lookup_queue_customer") {
    const igHandle = typeof body.igHandle === "string" ? body.igHandle.trim().replace(/^@/, "") : "";
    const igsid = typeof body.igsid === "string" ? body.igsid.trim() : "";
    const [saved, session] = await Promise.all([
      findCustomerByIgHandle(igHandle || undefined, igsid || undefined).catch(() => null),
      igsid ? getIgDmSession(igsid).catch(() => null) : Promise.resolve(null),
    ]);
    return NextResponse.json({
      ok: true,
      customer: saved
        ? {
            name: saved.name,
            phone: saved.phone,
            address: saved.address.replace(/\s*\/\s*$/, "").trim(),
            postalCode: saved.postalCode || "",
          }
        : session?.shippingAddress
        ? {
            name: session.shippingName || "",
            phone: session.shippingPhone || "",
            address: session.shippingAddress,
            postalCode: session.shippingPostalCode || "",
          }
        : null,
      sessionSlip: session?.slipTransRef
        ? {
            amount: session.slipAmount ?? null,
            bankName: session.slipBankName || "",
            dateRaw: session.slipDateRaw || "",
          }
        : null,
    });
  }

  if (action === "recheck_payment_queue") {
    const rawIds = Array.isArray(body.queueIds) ? body.queueIds : [];
    const queueIds = rawIds.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
    if (queueIds.length === 0) {
      return NextResponse.json({ error: "ไม่พบรายการคิวที่ต้องการตรวจสอบ" }, { status: 400 });
    }
    const queues = await listIgCommentQueues({ limit: 150 });
    const idSet = new Set(queueIds);
    const targetItems = queues.filter((q) => idSet.has(q.id) && q.status !== "cancelled");
    if (targetItems.length === 0) {
      return NextResponse.json({ error: "ไม่พบรายการคิวนี้ในระบบ" }, { status: 404 });
    }
    const res = await recheckCustomerQueuePaymentLive(targetItems);
    const updatedQueues = await listIgCommentQueues({ limit: 80 });
    return NextResponse.json({
      ...res,
      queues: updatedQueues,
    });
  }

  if (action === "mark_queue_manual_paid") {
    const rawIds = Array.isArray(body.queueIds) ? body.queueIds : [];
    const queueIds = rawIds.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
    if (queueIds.length === 0) {
      return NextResponse.json({ error: "ไม่พบรายการคิวที่จะทำเครื่องหมายโอนแล้ว" }, { status: 400 });
    }
    const queues = await listIgCommentQueues({ limit: 150 });
    const idSet = new Set(queueIds);
    const targetItems = queues.filter((q) => idSet.has(q.id) && q.status !== "cancelled");
    if (targetItems.length === 0) {
      return NextResponse.json({ error: "ไม่พบรายการคิวนี้ในระบบ" }, { status: 404 });
    }
    const res = await markCustomerQueueManualPaid({
      items: targetItems,
      customerName: typeof body.customerName === "string" ? body.customerName : undefined,
      phone: typeof body.phone === "string" ? body.phone : undefined,
      address: typeof body.address === "string" ? body.address : undefined,
      postalCode: typeof body.postalCode === "string" ? body.postalCode : undefined,
      sendThankYouDm: typeof body.sendThankYouDm === "boolean" ? body.sendThankYouDm : true,
    });
    const updatedQueues = await listIgCommentQueues({ limit: 80 });
    return NextResponse.json({
      ...res,
      queues: updatedQueues,
    });
  }

  if (action === "cancel_bundle_queues") {
    const rawIds = Array.isArray(body.queueIds) ? body.queueIds : [];
    const queueIds = rawIds.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
    if (queueIds.length === 0) {
      return NextResponse.json({ error: "ไม่พบรายการคิวที่จะยกเลิก" }, { status: 400 });
    }
    const queues = await listIgCommentQueues({ limit: 150 });
    const idSet = new Set(queueIds);
    const targetItems = queues.filter((q) => idSet.has(q.id) && q.status !== "cancelled");
    if (targetItems.length === 0) {
      return NextResponse.json({ error: "ไม่พบรายการคิวที่ยังเปิดอยู่" }, { status: 404 });
    }

    const results: Array<{
      code: string;
      igCommentAction?: string;
      alreadySold?: boolean;
      soldReason?: string;
      promotedHandle: string | null;
      promotedDmSent: boolean;
    }> = [];

    for (const item of targetItems) {
      const outcome = await cancelQueueAndAutoPromoteNext({
        targetRow: item,
        cancelReason: "admin_cancelled",
        deleteOrReplyCancelOnIg: true,
      });
      if (outcome.ok) {
        results.push({
          code: item.productCode || "IG",
          igCommentAction: outcome.igCommentAction,
          alreadySold: outcome.alreadySold,
          soldReason: outcome.soldReason,
          promotedHandle:
            outcome.promotedRow?.commenterUsername || outcome.promotedRow?.commenterIgsid || null,
          promotedDmSent: outcome.promotedDmSent,
        });
      }
    }

    const updatedQueues = await listIgCommentQueues({ limit: 80 });
    return NextResponse.json({
      ok: results.length > 0,
      cancelledCount: results.length,
      results,
      queues: updatedQueues,
    });
  }

  if (action === "send_payment_dm") {
    const queueId = Number(body.queueId);
    if (!Number.isFinite(queueId) || queueId <= 0) {
      return NextResponse.json({ error: "ไม่พบรหัสคิวที่ต้องการทักแชท" }, { status: 400 });
    }
    const queues = await listIgCommentQueues({ limit: 150 });
    const target = queues.find((q) => q.id === queueId);
    if (!target) {
      return NextResponse.json({ error: "ไม่พบข้อมูลคิวนี้ในระบบ" }, { status: 404 });
    }
    const res = await sendPaymentDmToQueuedCommenter(target);
    const updatedQueues = await listIgCommentQueues({ limit: 80 });
    return NextResponse.json({
      ok: res.ok,
      method: res.method,
      error: res.error,
      queues: updatedQueues,
    });
  }

  if (action === "update_queue_status") {
    const queueId = Number(body.queueId);
    const status = String(body.status || "");
    if (
      !Number.isFinite(queueId) ||
      queueId <= 0 ||
      !["queued", "paid", "confirmed", "cancelled"].includes(status)
    ) {
      return NextResponse.json({ error: "พารามิเตอร์สถานะคิวไม่ถูกต้อง" }, { status: 400 });
    }

    // Style B: When Admin cancels a queue item, automatically promote waiting Queue 2 -> Queue 1 & DM them!
    if (status === "cancelled") {
      const queues = await listIgCommentQueues({ limit: 150 });
      const target = queues.find((q) => q.id === queueId);
      if (!target) {
        return NextResponse.json({ error: "ไม่พบข้อมูลคิวนี้ในระบบ" }, { status: 404 });
      }
      const outcome = await cancelQueueAndAutoPromoteNext({
        targetRow: target,
        cancelReason: "admin_cancelled",
        deleteOrReplyCancelOnIg: true,
      });
      const updatedQueues = await listIgCommentQueues({ limit: 80 });
      return NextResponse.json({
        ok: outcome.ok,
        alreadySold: outcome.alreadySold,
        soldReason: outcome.soldReason,
        igCommentAction: outcome.igCommentAction,
        igCommentError: outcome.igCommentError,
        promotedHandle:
          outcome.promotedRow?.commenterUsername || outcome.promotedRow?.commenterIgsid || null,
        promotedDmSent: outcome.promotedDmSent,
        queues: updatedQueues,
      });
    }

    const updated = await updateIgCommentQueue({
      id: queueId,
      status: status as "queued" | "paid" | "confirmed" | "cancelled",
    });
    const updatedQueues = await listIgCommentQueues({ limit: 80 });
    return NextResponse.json({
      ok: Boolean(updated),
      queue: updated,
      queues: updatedQueues,
    });
  }

  // Default: update settings
  const patch: {
    enableCommentFBot?: boolean;
    enablePublicCommentReply?: boolean;
    enableDmAutoSummary?: boolean;
    enable1hReminder?: boolean;
    enableAdminEchoConfirm?: boolean;
    bankAccountInfo?: string;
    shippingFee?: number;
  } = {};

  if (typeof body.enableCommentFBot === "boolean") {
    patch.enableCommentFBot = body.enableCommentFBot;
  }
  if (typeof body.enablePublicCommentReply === "boolean") {
    patch.enablePublicCommentReply = body.enablePublicCommentReply;
  }
  if (typeof body.enableDmAutoSummary === "boolean") {
    patch.enableDmAutoSummary = body.enableDmAutoSummary;
  }
  if (typeof body.enable1hReminder === "boolean") {
    patch.enable1hReminder = body.enable1hReminder;
  }
  if (typeof body.enableAdminEchoConfirm === "boolean") {
    patch.enableAdminEchoConfirm = body.enableAdminEchoConfirm;
  }
  if (typeof body.bankAccountInfo === "string") {
    patch.bankAccountInfo = body.bankAccountInfo.slice(0, 700);
  }
  if (body.shippingFee !== undefined && Number.isFinite(Number(body.shippingFee))) {
    patch.shippingFee = Math.max(0, Math.min(500, Math.round(Number(body.shippingFee))));
  }

  const saved = await updateIgBotSettings(patch);
  if (!saved) {
    return NextResponse.json(
      { error: "บันทึกการตั้งค่าไม่สำเร็จ (กรุณาตรวจสอบการเชื่อมต่อ Supabase)" },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, settings: saved });
}
