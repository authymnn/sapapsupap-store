"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Upload,
} from "lucide-react";

type QrMode = "dynamic" | "static" | "original";

interface QrTestResult {
  qrDataUrl: string;
  amount: number | null;
  mode: QrMode;
  crc: string;
  crcValid: boolean;
  hasAmountTag: boolean;
  merchantLabel: string;
}

interface SlipDecodeResult {
  validMiniQr: boolean;
  sendingBankCode: string | null;
  sendingBankName: string | null;
  transRef: string | null;
  countryCode: string | null;
  payloadLength: number;
}

const PRESET_AMOUNTS = [1, 2, 5, 10, 40];

export function AdminQrTestPanel() {
  const [amountInput, setAmountInput] = useState("1");
  const [mode, setMode] = useState<QrMode>("dynamic");
  const [loadingQr, setLoadingQr] = useState(false);
  const [qrResult, setQrResult] = useState<QrTestResult | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);

  const [uploadingSlip, setUploadingSlip] = useState(false);
  const [slipResult, setSlipResult] = useState<SlipDecodeResult | null>(null);
  const [slipError, setSlipError] = useState<string | null>(null);

  const generateQr = useCallback(async (amt: number, nextMode: QrMode) => {
    setLoadingQr(true);
    setQrError(null);
    try {
      const res = await fetch("/api/admin/qr-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: amt, mode: nextMode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setQrError(data.error || "ไม่สามารถสร้าง QR ทดสอบได้");
        return;
      }
      setQrResult(data as QrTestResult);
    } catch {
      setQrError("เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ");
    } finally {
      setLoadingQr(false);
    }
  }, []);

  useEffect(() => {
    void generateQr(1, "dynamic");
  }, [generateQr]);

  const handleGenerateClick = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const parsed = Number(amountInput);
    const safeAmount = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    void generateQr(safeAmount, mode);
  };

  const handleSelectPreset = (val: number) => {
    setAmountInput(String(val));
    const nextMode = mode === "original" ? "dynamic" : mode;
    if (mode === "original") setMode("dynamic");
    void generateQr(val, nextMode);
  };

  const handleSelectMode = (nextMode: QrMode) => {
    setMode(nextMode);
    const parsed = Number(amountInput);
    const safeAmount = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    void generateQr(safeAmount, nextMode);
  };

  const handleSlipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingSlip(true);
    setSlipError(null);
    setSlipResult(null);

    try {
      const fd = new FormData();
      fd.append("slip", file);
      const res = await fetch("/api/admin/slip-test", {
        method: "POST",
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setSlipError(data.error || "อ่านสลิปไม่สำเร็จ");
        return;
      }
      setSlipResult(data.slip as SlipDecodeResult);
    } catch {
      setSlipError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setUploadingSlip(false);
      e.target.value = "";
    }
  };

  return (
    <section className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Dynamic Amount-Locked Tung Ngern QR Generator */}
      <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs sm:p-6 lg:col-span-7">
        <div className="flex items-center gap-2">
          <QrCode className="h-5 w-5 text-[#009FE3]" />
          <h2 className="text-base font-extrabold text-[#181715] sm:text-lg">
            ทดสอบสแกนโอน QR ถุงเงิน (เฉพาะในหน้าแอดมิน)
          </h2>
        </div>
        <p className="mt-1 text-xs text-stone-500">
          ทดลองสแกนโอน <strong>1 บาท</strong> ด้วยแอปธนาคาร (K PLUS / SCB / Krungthai NEXT) เพื่อเช็กว่าเงินเข้าแอปถุงเงินร้าน{" "}
          <strong>สภาพสุภาพ.สโตร์</strong> และยอดเงินล็อกอัตโนมัติถูกต้องไหม
        </p>

        {/* Controls */}
        <form onSubmit={handleGenerateClick} className="mt-4 space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-700">
              ยอดเงินทดสอบ (บาท)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {PRESET_AMOUNTS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => handleSelectPreset(amt)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    Number(amountInput) === amt && mode !== "original"
                      ? "bg-[#181715] text-white"
                      : "bg-[#FAF8F4] text-stone-700 ring-1 ring-[#E2DCD1] hover:bg-[#EFEBE2]"
                  }`}
                >
                  {amt} ฿
                </button>
              ))}
              <input
                type="number"
                step="0.01"
                min="0.01"
                max="100000"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                disabled={mode === "original"}
                className="w-24 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3 py-1.5 text-xs font-bold text-[#181715] focus:border-[#181715] focus:bg-white focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={loadingQr}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#009FE3] px-3.5 py-1.5 text-xs font-bold text-white transition hover:brightness-95 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingQr ? "animate-spin" : ""}`} />
                สร้าง QR
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-stone-700">
              โหมดมาตรฐาน EMVCo (ลองสลับได้หากบางธนาคารไม่รับโหมดแรก)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "dynamic", label: "ล็อกยอด · Dynamic (01=12) แนะนำ" },
                  { id: "static", label: "ล็อกยอด · Static (01=11)" },
                  { id: "original", label: "QR ถุงเงินเดิม (กรอกยอดเอง)" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleSelectMode(m.id)}
                  className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                    mode === m.id
                      ? "bg-[#233754] text-white"
                      : "bg-[#FAF8F4] text-stone-600 ring-1 ring-[#E2DCD1] hover:bg-[#EFEBE2]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </form>

        {qrError && (
          <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
            {qrError}
          </div>
        )}

        {/* QR Display Card */}
        {qrResult && (
          <div className="mt-5 flex flex-col items-center rounded-3xl border border-[#E6E0D5] bg-[#FAF8F4] p-5 text-center">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#113566] px-3.5 py-1 text-[11px] font-bold text-white">
              <span>THAI QR PAYMENT · ถุงเงิน</span>
            </div>

            <div className="mt-3 overflow-hidden rounded-2xl border-2 border-white bg-white p-2.5 shadow-md">
              <img
                src={qrResult.qrDataUrl}
                alt="QR ทดสอบโอนเข้าถุงเงิน สภาพสุภาพ.สโตร์"
                className="h-60 w-60 object-contain sm:h-64 sm:w-64"
              />
            </div>

            <p className="mt-3 text-base font-extrabold text-[#181715]">
              {qrResult.merchantLabel}
            </p>
            <p className="mt-0.5 font-display text-xl font-extrabold text-[#0082B8]">
              {qrResult.amount !== null
                ? `฿${qrResult.amount.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`
                : "กรอกยอดเองในแอปธนาคาร"}
            </p>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-bold text-emerald-700 ring-1 ring-emerald-200">
                <CheckCircle2 className="h-3 w-3" />
                CRC-16 ({qrResult.crc}) {qrResult.crcValid ? "ถูกต้อง" : "ผิดพลาด"}
              </span>
              <span className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-stone-600 ring-1 ring-stone-200">
                {qrResult.hasAmountTag ? "ฝัง Tag 54 ล็อกยอดแล้ว" : "ไม่ได้ฝังยอด"}
              </span>
            </div>

            <a
              href={qrResult.qrDataUrl}
              download={`sapapsupap-qr-test-${qrResult.amount ?? "static"}.png`}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#181715] px-4 py-2 text-xs font-bold text-white transition hover:bg-stone-800"
            >
              <Download className="h-3.5 w-3.5" />
              <span>บันทึกรูป QR (สแกนจากอัลบั้มในแอปธนาคาร)</span>
            </a>
          </div>
        )}
      </div>

      {/* Right: Test Slip Mini-QR Reader */}
      <div className="rounded-3xl border border-[#E6E0D5] bg-white p-5 shadow-2xs sm:p-6 lg:col-span-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <h3 className="text-base font-extrabold text-[#181715]">
            ขั้นที่ 2: ทดสอบอ่านสลิปหลังโอน 1 บาท
          </h3>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-stone-500">
          หลังจากลองสแกนโอน 1 บาทเข้าถุงเงินสำเร็จแล้ว ลองอัปโหลดรูปสลิปตรงนี้เพื่อทดสอบว่าเว็บอ่าน{" "}
          <strong>Mini-QR มาตรฐาน ธปท.</strong> จากสลิปถุงเงินได้ครบหรือไม่ (พร้อมต่อ EasySlip / SlipOK ต่อไป)
        </p>

        <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#D8D0C3] bg-[#FAF8F4] px-4 py-7 text-center transition hover:border-[#181715] hover:bg-white">
          <Upload className="h-6 w-6 text-stone-500" />
          <span className="mt-2 text-xs font-bold text-[#181715]">
            {uploadingSlip ? "กำลังอ่าน QR บนสลิป..." : "แตะเพื่อเลือกรูปสลิปโอน 1 บาท"}
          </span>
          <span className="mt-0.5 text-[11px] text-stone-500">
            รองรับ JPG / PNG จาก K PLUS, SCB, Krungthai NEXT ฯลฯ
          </span>
          <input
            type="file"
            accept="image/*"
            disabled={uploadingSlip}
            onChange={handleSlipUpload}
            className="hidden"
          />
        </label>

        {slipError && (
          <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
            {slipError}
          </div>
        )}

        {slipResult && (
          <div className="mt-4 space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950">
            <div className="flex items-center gap-1.5 font-extrabold text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {slipResult.validMiniQr
                  ? "อ่าน Mini-QR สลิปธนาคารผ่าน 100%! พร้อมต่อ API ตรวจสลิป"
                  : "อ่าน QR ได้ แต่ไม่ใช่รูปแบบ Mini-QR มาตรฐาน"}
              </span>
            </div>

            <div className="space-y-1.5 rounded-xl bg-white p-3 text-[11px] text-stone-700">
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">ธนาคารผู้โอน:</span>
                <strong className="text-right text-[#181715]">
                  {slipResult.sendingBankName || "-"} ({slipResult.sendingBankCode || "-"})
                </strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">รหัสอ้างอิง (TransRef):</span>
                <code className="break-all text-right font-mono font-bold text-[#181715]">
                  {slipResult.transRef || "-"}
                </code>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">ความยาว Payload:</span>
                <strong className="text-[#181715]">{slipResult.payloadLength} ตัวอักษร</strong>
              </div>
            </div>
          </div>
        )}

        <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-[11px] leading-relaxed text-amber-950">
          <p className="font-bold">เช็กลิสต์ตอนทดสอบ 1 บาท:</p>
          <ol className="mt-1 list-decimal space-y-1 pl-4">
            <li>สแกน QR โหมด <strong>Dynamic (01=12)</strong> ด้วยแอปธนาคาร — ดูว่าขึ้นชื่อ <strong>สภาพสุภาพ.สโตร์</strong> และยอด <strong>1.00 บาท</strong> อัตโนมัติไหม</li>
            <li>ถ้าบางธนาคารแจ้ง QR ไม่ถูกต้อง ให้ลองสลับเป็นโหมด <strong>Static (01=11)</strong> แล้วสแกนซ้ำ</li>
            <li>เช็กแอปถุงเงินเจ้าของร้านว่ามีแจ้งเตือน <strong>+1.00 บาท</strong> เข้าบัญชีจริง</li>
            <li>ลองอัปโหลดสลิปด้านบนเพื่อดูว่าเว็บอ่านรหัสอ้างอิงสลิปได้ครบครับ</li>
          </ol>
        </div>
      </div>
    </section>
  );
}
