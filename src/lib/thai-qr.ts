export interface EmvTlv {
  tag: string;
  value: string;
}

/**
 * Standard EMVCo / Bank of Thailand CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF)
 */
export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function parseEmvTlv(payload: string): EmvTlv[] {
  const result: EmvTlv[] = [];
  let i = 0;
  while (i + 4 <= payload.length) {
    const tag = payload.slice(i, i + 2);
    const len = parseInt(payload.slice(i + 2, i + 4), 10);
    if (Number.isNaN(len) || len < 0 || i + 4 + len > payload.length) break;
    const value = payload.slice(i + 4, i + 4 + len);
    result.push({ tag, value });
    i += 4 + len;
  }
  return result;
}

function encodeTlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, "0");
  return `${tag}${len}${value}`;
}

export function verifyThaiQrCrc(payload: string): boolean {
  const idx = payload.lastIndexOf("6304");
  if (idx === -1 || idx + 8 !== payload.length) return false;
  const body = payload.slice(0, idx + 4);
  const expected = payload.slice(idx + 4).toUpperCase();
  return crc16CcittFalse(body) === expected;
}

/**
 * Injects EMVCo Tag 54 (Transaction Amount) into an existing Thai QR Payment payload
 * (e.g. Krungthai Tung Ngern Tag 30 Merchant QR or PromptPay Tag 29) and recalculates CRC16 (Tag 63).
 */
export function buildThaiQrWithAmount(
  basePayload: string,
  amountBaht: number | null,
  mode: "dynamic" | "static" | "original" = "dynamic"
): { payload: string; crc: string; hasAmountTag: boolean } {
  const cleanBase = basePayload.trim();
  if (mode === "original" || amountBaht === null || amountBaht <= 0) {
    const existingCrc = cleanBase.slice(-4).toUpperCase();
    return { payload: cleanBase, crc: existingCrc, hasAmountTag: false };
  }

  const tags = parseEmvTlv(cleanBase).filter((t) => t.tag !== "54" && t.tag !== "63");
  const formattedAmount = amountBaht.toFixed(2);

  const out: EmvTlv[] = [];
  let insertedAmount = false;

  for (const t of tags) {
    if (t.tag === "01") {
      out.push({ tag: "01", value: mode === "dynamic" ? "12" : "11" });
      continue;
    }
    out.push(t);
    if (t.tag === "53") {
      out.push({ tag: "54", value: formattedAmount });
      insertedAmount = true;
    }
  }

  if (!insertedAmount) {
    out.push({ tag: "54", value: formattedAmount });
  }

  const bodyWithCrcTag = out.map((t) => encodeTlv(t.tag, t.value)).join("") + "6304";
  const crc = crc16CcittFalse(bodyWithCrcTag);
  return {
    payload: `${bodyWithCrcTag}${crc}`,
    crc,
    hasAmountTag: true,
  };
}

export const THAI_BANK_CODES: Record<string, string> = {
  "002": "ธนาคารกรุงเทพ (BBL)",
  "004": "ธนาคารกสิกรไทย (KBANK / K PLUS)",
  "006": "ธนาคารกรุงไทย (KTB / Krungthai NEXT)",
  "011": "ธนาคารทหารไทยธนชาต (ttb)",
  "014": "ธนาคารไทยพาณิชย์ (SCB EASY)",
  "022": "ธนาคารซีไอเอ็มบี ไทย (CIMB)",
  "024": "ธนาคารยูโอบี (UOB)",
  "025": "ธนาคารกรุงศรีอยุธยา (BAY / KMA)",
  "030": "ธนาคารออมสิน (GSB / MyMo)",
  "033": "ธนาคารอาคารสงเคราะห์ (GHB)",
  "034": "ธ.ก.ส. (BAAC)",
  "066": "ธนาคารอิสลามแห่งประเทศไทย (iBank)",
  "067": "ธนาคารทิสโก้ (TISCO)",
  "069": "ธนาคารเกียรตินาคินภัทร (KKP)",
  "073": "ธนาคารแลนด์ แอนด์ เฮ้าส์ (LH Bank)",
};

export interface ParsedThaiSlipQr {
  rawPayload: string;
  sendingBankCode?: string;
  sendingBankName?: string;
  transRef?: string;
  countryCode?: string;
  validMiniQr: boolean;
}

/**
 * Parses Bank of Thailand Standard e-Slip Mini-QR (Tag 00 -> 00=000001, 01=BankCode, 02=TransRef)
 */
export function parseThaiSlipMiniQr(rawPayload: string): ParsedThaiSlipQr {
  const top = parseEmvTlv(rawPayload.trim());
  const tag00 = top.find((t) => t.tag === "00")?.value;
  const countryCode = top.find((t) => t.tag === "51")?.value;

  if (!tag00) {
    return { rawPayload, validMiniQr: false };
  }

  const sub = parseEmvTlv(tag00);
  const apiId = sub.find((t) => t.tag === "00")?.value;
  const sendingBankCode = sub.find((t) => t.tag === "01")?.value;
  const transRef = sub.find((t) => t.tag === "02")?.value;
  const sendingBankName = sendingBankCode
    ? THAI_BANK_CODES[sendingBankCode] || `รหัสธนาคาร ${sendingBankCode}`
    : undefined;

  return {
    rawPayload,
    sendingBankCode,
    sendingBankName,
    transRef,
    countryCode,
    validMiniQr: Boolean(apiId === "000001" && sendingBankCode && transRef),
  };
}
