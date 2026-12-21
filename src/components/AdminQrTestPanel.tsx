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

const PRESET_AMOUNTS = [1, 190, 250, 290, 350, 390, 490];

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
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left: Dynamic Amount-Locked Tung Ngern QR Generator */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-7 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4 text-[#009FE3]" />
          <h2 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
            สร้าง QR โอนเงินระบุยอด (ถุงเงิน)
          </h2>
        </div>
        <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
          สร้าง QR ล็อกยอดเฉพาะเพื่อบันทึกรูปส่งให้ลูกค้าสแกนโอนทางแชท IG หรือทดลองโอน 1 บาทเช็กยอดเข้าแอปถุงเงิน
        </p>

        <form onSubmit={handleGenerateClick} className="mt-3.5 space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-stone-700 dark:text-stone-300">
              ระบุยอดเงิน (บาท)
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESET_AMOUNTS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => handleSelectPreset(amt)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                    Number(amountInput) === amt && mode !== "original"
                      ? "bg-[#181715] text-white dark:bg-[#F3EFE8] dark:text-[#111110]"
                      : "bg-[#FAF8F4] text-stone-700 ring-1 ring-[#E2DCD1] hover:bg-[#EFEBE2] dark:bg-[#24221F] dark:text-stone-200 dark:ring-[#34312D]"
                  }`}
                >
                  {amt}฿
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
                placeholder="เช่น 330"
                className="w-24 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-50 dark:border-[#34312D] dark:bg-[#24221F] dark:text-stone-100"
              />
              <button
                type="submit"
                disabled={loadingQr}
                className="inline-flex items-center gap-1 rounded-xl bg-[#009FE3] px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-95 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingQr ? "animate-spin" : ""}`} />
                สร้าง QR
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-stone-700 dark:text-stone-300">
              โหมด QR
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "dynamic", label: "Dynamic (ล็อกยอด)" },
                  { id: "static", label: "Static (ล็อกยอด)" },
                  { id: "original", label: "QR เดิม (กรอกยอดเอง)" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleSelectMode(m.id)}
                  className={`rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition ${
                    mode === m.id
                      ? "bg-[#233754] text-white"
                      : "bg-[#FAF8F4] text-stone-600 ring-1 ring-[#E2DCD1] hover:bg-[#EFEBE2] dark:bg-[#24221F] dark:text-stone-300 dark:ring-[#34312D]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </form>

        {qrError && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300">
            {qrError}
          </div>
        )}

        {qrResult && (
          <div className="mt-4 flex flex-col items-center rounded-2xl border border-[#E6E0D5] bg-[#FAF8F4] p-4 text-center dark:border-[#2C2A26] dark:bg-[#22201D]">
            <span className="rounded-full bg-[#113566] px-3 py-0.5 text-[10.5px] font-medium text-white">
              THAI QR · ถุงเงิน
            </span>

            <div className="mt-3 overflow-hidden rounded-2xl border-2 border-white bg-white p-2 shadow-sm">
              <img
                src={qrResult.qrDataUrl}
                alt="QR ทดสอบโอนเข้าถุงเงิน"
                className="h-52 w-52 object-contain sm:h-60 sm:w-60"
              />
            </div>

            <p className="mt-2.5 text-sm font-semibold text-[#181715] dark:text-[#F5F2EB]">
              {qrResult.merchantLabel}
            </p>
            <p className="font-display text-lg font-semibold text-[#0082B8] dark:text-sky-400">
              {qrResult.amount !== null
                ? `฿${qrResult.amount.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`
                : "กรอกยอดเองในแอปธนาคาร"}
            </p>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-[10.5px]">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800/70">
                <CheckCircle2 className="h-3 w-3" />
                CRC {qrResult.crc} {qrResult.crcValid ? "ผ่าน" : "ผิด"}
              </span>
              <span className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-stone-600 ring-1 ring-stone-200 dark:bg-[#191816] dark:text-stone-300 dark:ring-[#34312D]">
                {qrResult.hasAmountTag ? "ล็อกยอดแล้ว" : "ไม่ล็อกยอด"}
              </span>
            </div>

            <a
              href={qrResult.qrDataUrl}
              download={`sapapsupap-qr-${qrResult.amount ?? "static"}.png`}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#181715] px-4 py-2 text-xs font-medium text-white transition hover:bg-stone-800 dark:bg-[#F3EFE8] dark:text-[#111110]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>บันทึกรูป QR ส่งลูกค้า</span>
            </a>
          </div>
        )}
      </div>

      {/* Right: Test Slip Mini-QR Reader */}
      <div className="rounded-2xl border border-[#E6E0D5] bg-white p-4 shadow-2xs sm:p-5 lg:col-span-5 dark:border-[#2C2A26] dark:bg-[#191816]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h3 className="text-sm font-bold text-[#181715] sm:text-base dark:text-[#F5F2EB]">
            ทดสอบอ่านสลิปธนาคาร
          </h3>
        </div>
        <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
          อัปโหลดรูปสลิปเพื่อทดสอบการอ่าน Mini-QR มาตรฐาน ธปท. และรหัสอ้างอิง
        </p>

        <label className="mt-3.5 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#D8D0C3] bg-[#FAF8F4] px-4 py-6 text-center transition hover:border-[#181715] dark:border-[#3A3733] dark:bg-[#22201D] dark:hover:border-stone-500">
          <Upload className="h-5 w-5 text-stone-500 dark:text-stone-400" />
          <span className="mt-2 text-xs font-medium text-[#181715] dark:text-[#F5F2EB]">
            {uploadingSlip ? "กำลังอ่านสลิป..." : "แตะเลือกรูปสลิปทดสอบ"}
          </span>
          <span className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
            JPG / PNG จากแอปธนาคาร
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
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300">
            {slipError}
          </div>
        )}

        {slipResult && (
          <div className="mt-3.5 space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs dark:border-emerald-800/70 dark:bg-emerald-950/40">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {slipResult.validMiniQr ? "อ่าน Mini-QR ผ่าน 100%" : "ไม่ใช่รูปแบบ Mini-QR มาตรฐาน"}
              </span>
            </div>

            <div className="space-y-1.5 rounded-xl bg-white p-2.5 text-[11px] text-stone-700 dark:bg-[#191816] dark:text-stone-300">
              <div className="flex justify-between gap-2">
                <span className="text-stone-500 dark:text-stone-400">ธนาคาร:</span>
                <strong className="text-right text-[#181715] dark:text-stone-100">
                  {slipResult.sendingBankName || "-"} ({slipResult.sendingBankCode || "-"})
                </strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500 dark:text-stone-400">TransRef:</span>
                <code className="break-all text-right font-mono font-medium text-[#181715] dark:text-stone-100">
                  {slipResult.transRef || "-"}
                </code>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500 dark:text-stone-400">Payload:</span>
                <strong className="text-[#181715] dark:text-stone-100">
                  {slipResult.payloadLength} ตัวอักษร
                </strong>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
