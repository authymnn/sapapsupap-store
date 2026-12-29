import {
  bulkImportIgCustomers,
  findCustomerByIgHandle,
  getCachedCatalogFromDb,
  listIgCommentQueues,
  normalizeThaiPhone,
  normalizeThaiPostalCode,
  type CustomerIgOrderSession,
} from "./web-orders";

export interface ParsedDmCustomer {
  phone: string;
  name: string;
  address: string;
  postalCode?: string;
  igHandle?: string;
  igScopedId?: string;
  orderCount: number;
  itemCount: number;
  igItemCodes: string[];
  igOrderHistory: CustomerIgOrderSession[];
  igTotalSpent: number;
  lastOrderAt: string;
}

export interface IgDmImportResult {
  pagesScanned: number;
  conversationsScanned: number;
  customersExtracted: number;
  customersImported: number;
  hasMore: boolean;
  nextCursor?: string | null;
}

export interface IgDmConfirmedBatchOrder {
  id: string;
  source: "ig_dm";
  confirmedAt: string;
  customerName: string;
  phone: string;
  address: string;
  postalCode?: string;
  igHandle?: string;
  igScopedId?: string;
  itemCodes: string[];
  packingBlock: string;
}

interface GraphDmMessage {
  id: string;
  message?: string;
  from?: { username?: string; id?: string };
  created_time?: string;
  shares?: {
    data?: Array<{
      id?: string;
      name?: string;
      description?: string;
      link?: string;
    }>;
  };
}

interface GraphDmConversation {
  id: string;
  updated_time?: string;
  participants?: { data?: Array<{ username?: string; id?: string }> };
  messages?: { data?: GraphDmMessage[] };
}

const ADDRESS_SIGNAL_RE =
  /(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|กทม|กรุงเทพ|หมู่|ม\.\s*\d|ซอย|ซ\.|ถนน|ถ\.|บ้านเลขที่|เลขที่|คอนโด|หอพัก|อาคาร|ตึก|อพาร์ท|ห้อง\s*\d|\d+\/\d+|นนทบุรี|ปทุมธานี|สมุทรปราการ|เชียงใหม่|ขอนแก่น|ชลบุรี|ภูเก็ต|สงขลา|นครราชสีมา|ระยอง|อุดรธานี|อุบลราชธานี|สุราษฎร์|เชียงราย|นครปฐม|สมุทรสาคร|อยุธยา|พิษณุโลก|ลำปาง|ราชบุรี|เพชรบุรี|สุพรรณบุรี|สระบุรี|บุรีรัมย์|สุรินทร์|ร้อยเอ็ด|มหาสารคาม|ฉะเชิงเทรา|ปราจีนบุรี|จันทบุรี|กาญจนบุรี|ตรัง|กระบี่|นครศรีธรรมราช|พัทลุง|ปัตตานี|ยะลา|นราธิวาส|ลำพูน|แพร่|น่าน|พะเยา|ตาก|สุโขทัย|กำแพงเพชร|นครสวรรค์|พิจิตร|เพชรบูรณ์|ลพบุรี|สิงห์บุรี|อ่างทอง|ชัยนาท|อุทัยธานี|นครนายก|สระแก้ว|ตราด|ประจวบ|ชุมพร|ระนอง|พังงา|สตูล|เลย|หนองคาย|หนองบัวลำภู|สกลนคร|นครพนม|มุกดาหาร|กาฬสินธุ์|ยโสธร|อำนาจเจริญ|ศรีสะเกษ|ชัยภูมิ|บึงกาฬ|แม่ฮ่องสอน|อุตรดิตถ์|สมุทรสงคราม|address\s*[:：]|\bmoo\.?\s*\d|\broad\b|\brd\.(?=\s|$|,)|\bsoi\b|\bhighway\b|\bhwy\.?\b|\bkm\.?\s*\d|\bbuilding\b|\bbuiding\b|\bbldg\.?\b|\bcondo(?:minium)?\b|\bapt\.?\b|\broom\s*[a-z0-9]|\bsub-?district\b|\bdistrict\b|\bprovince\b|\bthanon\b|\bbangkok\b|\bpathum\s*thani\b|\bnonthaburi\b|\bsamut\s*prakan\b|\bchiang\s*mai\b|\bchiang\s*rai\b|\bkhon\s*kaen\b|\bchon\s*buri\b|\bphuket\b|\bhat\s*yai\b|\bsongkhla\b|\bayutthaya\b|\bklong\s*luang\b|\bkhlong\s*luang\b|\bladkrabang\b|\blat\s*krabang\b|\brangsit\b|\bnakhon\s*ratchasima\b|\bnakhon\s*pathom\b|\bsamut\s*sakhon\b|\brayong\b|\budon\s*thani\b|\bubon\s*ratchathani\b|\bsurat\s*thani\b|\bphitsanulok\b|\bpattaya\b|\bchatuchak\b|\bsukhumvit\b|\bsilom\b)/i;

export { ADDRESS_SIGNAL_RE };

export const THAI_PHONE_IN_TEXT_RE =
  /(?:\(\+?66\)|\+?66|0)[\s.\-]*([689]\d)[\s.\-]*(\d{3})[\s.\-]*(\d{4})/;

const THAI_PHONE_GLOBAL_RE =
  /(?:\(\+?66\)|\+?66|0)[\s.\-]*([689]\d)[\s.\-]*(\d{3})[\s.\-]*(\d{4})/g;

const LEADING_ADDR_OR_NAME_LABEL_RE =
  /^(?:(?:ที่อยู่(?:จัดส่ง)?|ที่อยุ่(?:จัดส่ง)?|จัดส่งที่|ส่งที่|address|ชื่อ(?:-?สกุล|-?นามสกุล)?|ผู้รับ|ส่งถึง|name|recipient)\s*[:：]?\s*)+/i;

const ADDRESS_STRUCTURAL_RE =
  /(?:\b[1-9]\d{4}\b|\d+\/\d+|หมู่(?:บ้าน)?|ม\.\s*\d|ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|บ้านเลขที่|เลขที่|คอนโด|หอพัก|อาคาร|ตึก|\bmoo\.?\s*\d|\bsub-?district\b|\bdistrict\b|\bprovince\b|\broad\b|\bhighway\b|\bsoi\b|\bthanon\b)/i;

const ADDRESS_ONLY_REJECT_RE =
  /[?？]|ไหม|มั้ย|ม้าย|เท่าไหร่|กี่บาท|ราคา|ว่างอยู่|สอบถาม|ได้รับหรือยัง|รับยอด/i;

const SKIP_BOILERPLATE_RE =
  /(?:SAPAPSUPAP\.STORE|สภาพสุภาพ\.สโตร์|PRARAM9|พระราม\s*9\s*ซอย\s*43|รับยอดเรียบร้อย|เช็คเลขแทรค|ค่าส่งเหมา|CF NO CC|ธนาคารกรุงไทย|พร้อมเพย์|รหัสร้านค้า|1211010021010352505)/i;

const BAD_NAME_RE =
  /^(?:[\/\\.\-_=+*#]|สวัสดี|โอนแล้ว|ขอบคุณ|สนใจ|ราคา|บาท|แจ้งโอน|ส่งของ|ว่างไหม|รับตัว|สลิป|https?:)|หมวก\d|\bcf\b/i;

const HOUSE_START_RE =
  /(?:address\s*[:：]|บ้านเลขที่|เลขที่|หมู่บ้าน|คอนโด|หอพัก|อาคาร|ตึก|อพาร์ท|บ\.|บริษัท|ร้าน|ห้อง|รร\.|โรงเรียน|ม\.|มหาวิทยาลัย|\d+\/\d+|\b\d{1,4}\s+(?:ม\.|หมู่|ซ\.|ซอย|ถ\.|ถนน|ต\.|แขวง|ต\s|อ\s|หมู่บ้าน|คอนโด|moo\b|soi\b|rd\.?|road\b))/i;

/**
 * Detects an address-only message (with NO recipient name and optionally NO phone),
 * e.g. when a returning customer follows up with a new address like:
 * "199/20 ตึกE คอนโดเมืองเอกวิลล่า ม.7 ต.หลักหก\nตำบลหลักหก, อำเภอเมืองปทุมธานี, จังหวัดปทุมธานี, 12000"
 */
export function isAddressOnlyText(rawText: string): {
  address: string;
  postalCode?: string;
  phone?: string;
} | null {
  const text = String(rawText || "").trim();
  if (text.length < 14 || text.length > 600) return null;
  if (SKIP_BOILERPLATE_RE.test(text)) return null;
  if (ADDRESS_ONLY_REJECT_RE.test(text)) return null;
  if (!ADDRESS_SIGNAL_RE.test(text) || !ADDRESS_STRUCTURAL_RE.test(text)) return null;

  const phoneMatch = text.match(THAI_PHONE_IN_TEXT_RE);
  const phone = phoneMatch
    ? normalizeThaiPhone(`0${phoneMatch[1]}${phoneMatch[2]}${phoneMatch[3]}`) || undefined
    : undefined;

  let cleaned = text.replace(
    /(?:contact\s*(?:number|no\.?)|mobile|เบอร์(?:ติดต่อ|โทร(?:ศัพท์)?)?|เบ\.?|โทร\.?|tel\.?|phone)?\s*[:：]?\s*(?:\(\+?66\)|\+?66|0)[\s.\-]*[689]\d[\s.\-]*\d{3}[\s.\-]*\d{4}\.?/gi,
    " "
  );
  cleaned = cleaned
    .replace(/\bL\d{2,4}\.\d{1,3}\b/gi, " ")
    .replace(/\bHAT\s*#?\d+\b/gi, " ")
    .replace(/^(?:ที่อยู่ใหม่|ที่อยู่(?:จัดส่ง)?|ที่อยุ่(?:จัดส่ง)?|จัดส่งที่|ส่งที่|address)\s*[:：]?\s*/i, "")
    .replace(/(?:ที่อยู่ใหม่(?:ครับ|ค่ะ|คับ)?|ส่งที่อยู่นี้(?:ครับ|ค่ะ|คับ)?)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  const zipMatches = Array.from(cleaned.matchAll(/\b([1-9]\d{4})\b/g));
  const lastZip = zipMatches.length > 0 ? zipMatches[zipMatches.length - 1][1] : null;
  const postalCode = lastZip ? normalizeThaiPostalCode(lastZip) || undefined : undefined;

  const address = cleaned
    .replace(postalCode ? new RegExp(`[\\s,]*${postalCode}\\.?\\s*$`) : /^$/, "")
    .replace(/[.,\s]+$/, "")
    .trim();

  if (address.length < 10 || address.length > 420) return null;
  if (!ADDRESS_SIGNAL_RE.test(address)) return null;

  return { address, postalCode, phone };
}

/**
 * Parses a Thai shipping address block from an Instagram DM message (customer or shop packing recap).
 */
export function parseThaiShippingFromDmText(rawText: string): {
  phone: string;
  name: string;
  address: string;
  postalCode?: string;
} | null {
  const text = String(rawText || "").trim();
  if (text.length < 18 || text.length > 1000) return null;
  if (SKIP_BOILERPLATE_RE.test(text)) return null;
  if (!ADDRESS_SIGNAL_RE.test(text)) return null;

  const phoneMatches = Array.from(text.matchAll(THAI_PHONE_GLOBAL_RE));
  const uniquePhoneList: string[] = [];
  for (const m of phoneMatches) {
    const p = normalizeThaiPhone(`0${m[1]}${m[2]}${m[3]}`);
    if (p && !uniquePhoneList.includes(p)) uniquePhoneList.push(p);
  }
  // Allow 1 primary phone OR 2 phones (primary + 1 backup phone, e.g. "ถ้าเบอร์นี้ไม่ติด โทร 098...")
  // Still strictly reject 3+ phones so multi-customer packing lists never collapse into 1 order!
  if (uniquePhoneList.length === 0 || uniquePhoneList.length > 2) return null;
  const phone = uniquePhoneList[0];
  const backupPhone = uniquePhoneList[1] || "";

  let withoutPhone = text.replace(
    /(?:contact\s*(?:number|no\.?)|mobile|เบอร์(?:ติดต่อ|โทร(?:ศัพท์)?|สำรอง)?|เบ\.?|โทร(?:สำรอง)?\.?|tel\.?|phone|contact)?\s*[:：]?\s*(?:\(\+?66\)|\+?66|0)[\s.\-]*[689]\d[\s.\-]*\d{3}[\s.\-]*\d{4}\.?/gi,
    " "
  );
  // Remove backup-phone connector phrases left behind when stripping a second phone number
  if (backupPhone) {
    withoutPhone = withoutPhone.replace(
      /(?:ถ้า(?:เบอร์นี้)?ไม่ติด|หาก(?:เบอร์นี้)?ไม่ติด|ติดต่อไม่ได้|ไม่รับสาย)\s*(?:ให้)?\s*(?:โทร|ติดต่อ|เบอร์)?\.?/gi,
      " "
    );
  }
  withoutPhone = withoutPhone
    .replace(/\bL\d{2,4}\.\d{1,3}\b/gi, " ")
    .replace(/\bHAT\s*#?\d+\b/gi, " ");

  const zipMatches = Array.from(withoutPhone.matchAll(/\b([1-9]\d{4})\b/g));
  const lastZip = zipMatches.length > 0 ? zipMatches[zipMatches.length - 1][1] : null;
  const postalCode = lastZip ? normalizeThaiPostalCode(lastZip) || undefined : undefined;

  const rawLines = withoutPhone
    .split(/\r?\n/)
    .map((l) => l.replace(/^[•\-*▪️📍👤📦📞✅\s]+/, "").trim())
    .filter(
      (l) =>
        l.length > 0 &&
        !/^(?:ที่อยู่จัดส่ง|ที่อยู่|ที่อยุ่|จัดส่ง|ส่ง|ชื่อที่อยู่|รบกวนขอชื่อที่อยู่|ชื่อผู้รับ|ผู้รับ|เบอร์ติดต่อ|เบอร์โทร|โทร|address|contact\s*(?:number|no\.?)|phone|tel\.?)[:：]?$/i.test(
          l
        )
    );

  if (rawLines.length === 0) return null;

  let name = "";
  let address = "";

  // Special case: province/address starts on line 1 AND customer name is inside parentheses e.g. "(อัศม์เดช)"
  // NOTE: Check explicit address prefixes (avoid matching bare province names inside Thai surnames like "หลียะลา" -> "ยะลา"!)
  const EXPLICIT_ADDR_LINE_RE =
    /(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|หมู่(?:บ้าน)?|ม\.\s*\d|ซอย|ซ\.|ถนน|ถ\.|บ้านเลขที่|เลขที่|คอนโด|หอพัก|อาคาร|ตึก|อพาร์ท|ห้อง\s*\d|\d+\/\d+|^(?:กทม|กรุงเทพ)|address\s*[:：]|\bmoo\.?\s*\d|\bcondo|\bbuilding\b|\bbuiding\b|\bapt\.?\b|\broom\s*[a-z0-9]|\bsub-?district\b|\bdistrict\b|\bprovince\b|\bhighway\b|\broad\b|\bsoi\b|\bthanon\b)/i;
  const joinedAll = rawLines.join(" ");
  const firstLineStrippedLeading = rawLines[0]
    .replace(LEADING_ADDR_OR_NAME_LABEL_RE, "")
    .replace(/^คุณ\s*/, "")
    .trim();
  const firstLineLooksLikeAddress = EXPLICIT_ADDR_LINE_RE.test(firstLineStrippedLeading);
  const parenNameMatches = Array.from(joinedAll.matchAll(/\(([^()]{2,50})\)/g));
  const lastParenCandidate =
    parenNameMatches.length > 0 ? parenNameMatches[parenNameMatches.length - 1][1].trim() : "";
  const validParenName =
    lastParenCandidate &&
    !ADDRESS_SIGNAL_RE.test(lastParenCandidate) &&
    !/\d{3,}/.test(lastParenCandidate) &&
    !/(?:ส่ง|หน้าป้อม|รปภ|ฝาก|วาง|โทร|ข้าง|ใกล้|แยก|ชั้น|ห้อง|ตึก|อาคาร|บ้านหลัง)/i.test(
      lastParenCandidate
    )
      ? lastParenCandidate
      : "";

  if (rawLines.length >= 2) {
    const firstLine = firstLineStrippedLeading;

    const houseIdx = firstLine.search(HOUSE_START_RE);
    if (firstLineLooksLikeAddress && (houseIdx === -1 || houseIdx === 0 || /^\d/.test(firstLine))) {
      const lastLine = rawLines[rawLines.length - 1]
        .replace(LEADING_ADDR_OR_NAME_LABEL_RE, "")
        .replace(/^คุณ\s*/, "")
        .trim();
      if (
        lastLine.length >= 2 &&
        lastLine.length <= 50 &&
        !ADDRESS_SIGNAL_RE.test(lastLine) &&
        !/\d{3,}/.test(lastLine)
      ) {
        name = lastLine;
        address = rawLines.slice(0, -1).join(" ");
      } else if (validParenName) {
        name = validParenName;
        address = joinedAll.replace(
          new RegExp(`\\(\\s*${validParenName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\)`),
          " "
        );
      } else {
        return null;
      }
    } else if (houseIdx > 2) {
      name = firstLine.slice(0, houseIdx).trim();
      const restOfFirst = firstLine.slice(houseIdx).trim();
      address = [restOfFirst, ...rawLines.slice(1)].join(" ");
    } else if (houseIdx === 0) {
      const lastLine = rawLines[rawLines.length - 1]
        .replace(LEADING_ADDR_OR_NAME_LABEL_RE, "")
        .replace(/^คุณ\s*/, "")
        .trim();
      if (
        lastLine.length >= 2 &&
        lastLine.length <= 50 &&
        !ADDRESS_SIGNAL_RE.test(lastLine) &&
        !/\d{3,}/.test(lastLine)
      ) {
        name = lastLine;
        address = rawLines.slice(0, -1).join(" ");
      } else if (validParenName) {
        name = validParenName;
        address = joinedAll.replace(
          new RegExp(`\\(\\s*${validParenName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\)`),
          " "
        );
      } else {
        return null;
      }
    } else {
      name = firstLine;
      address = rawLines.slice(1).join(" ");
    }
  } else {
    const single = firstLineStrippedLeading;
    const houseIdx = single.search(HOUSE_START_RE);
    if (firstLineLooksLikeAddress && validParenName && houseIdx < 3) {
      name = validParenName;
      address = single.replace(
        new RegExp(`\\(\\s*${validParenName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\)`),
        " "
      );
    } else {
      if (houseIdx < 3) return null;
      name = single.slice(0, houseIdx).trim();
      address = single.slice(houseIdx).trim();
    }
  }

  name = name
    .replace(/^(?:คุณ\s*)/, "")
    .replace(/\s+(?:ที่อยู่(?:จัดส่ง)?|จัดส่งที่|address|contact\s*(?:number|no\.?)|phone|tel\.?|เบอร์โทร(?:ศัพท์)?)\s*[:：]?.*$/i, "")
    .replace(/\(\s*\)|\[\s*\]/g, "")
    .replace(/[:：,|/\-–—\s]+$/, "")
    .trim();

  address = address
    .replace(/^(?:ที่อยู่(?:จัดส่ง)?|ที่อยุ่(?:จัดส่ง)?|address)\s*[:：]?\s*/i, "")
    .replace(postalCode ? new RegExp(`[\\s,]*${postalCode}\\.?\\s*$`) : /^$/, "")
    .replace(/\s+(?:เบ|เบอร์|เบอร์ติดต่อ|เบอร์โทร|โทร|contact\s*(?:number|no\.?)|phone|tel)\.?\s*[:：]?\s*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/[.,\s]+$/, "")
    .trim();

  if (backupPhone && !address.includes(backupPhone)) {
    address = `${address} (เบอร์สำรอง ${backupPhone})`;
  }

  if (name.length < 2 || name.length > 65) return null;
  if (/^\d+$/.test(name) || /http|www\.|instagram/i.test(name)) return null;
  if (BAD_NAME_RE.test(name) || (name.match(/\//g) || []).length > 1) return null;
  if (address.length < 8 || address.length > 420) return null;
  if (!ADDRESS_SIGNAL_RE.test(address)) return null;

  return {
    phone,
    name,
    address,
    postalCode,
  };
}

const PHONE_ANY_RE = THAI_PHONE_IN_TEXT_RE;
const CHATTY_FOLLOWUP_RE = /(?:ได้ไหม|ไหมครับ|ไหมคะ|งงไหม|เหรอ|แบบนี้|รบกวน|สอบถาม|ยืนยันออเดอร์|รับยอด)/i;

function extractShippingFromMessages(msgs: GraphDmMessage[]): {
  parsed: NonNullable<ReturnType<typeof parseThaiShippingFromDmText>>;
  createdAt?: string;
} | null {
  // Pass 1: ALWAYS prefer a clean single-message shipping block first!
  // Prevents chatty follow-up messages ("แบบนี้", "ได้ไหม") from ever merging into a complete address.
  for (const m of msgs) {
    if (!m.message) continue;
    const p = parseThaiShippingFromDmText(m.message);
    if (p) return { parsed: p, createdAt: m.created_time };
  }

  // Pass 2 (fallback only): combine 2 consecutive same-sender messages sent within 2 mins
  // ONLY when one bubble has the address and the adjacent bubble has the phone number (split address/phone)
  for (let idx = 0; idx + 1 < msgs.length; idx++) {
    const newer = msgs[idx];
    const older = msgs[idx + 1];
    if (!newer?.message || !older?.message) continue;
    const sameFrom = Boolean(newer.from?.id && older.from?.id && newer.from.id === older.from.id);
    if (!sameFrom) continue;
    if (CHATTY_FOLLOWUP_RE.test(newer.message) || CHATTY_FOLLOWUP_RE.test(older.message)) continue;

    if (newer.created_time && older.created_time) {
      const diffMs = Math.abs(
        new Date(newer.created_time).getTime() - new Date(older.created_time).getTime()
      );
      if (diffMs > 180_000) continue; // must be sent within 3 minutes of each other
    }

    const newerHasPhone = PHONE_ANY_RE.test(newer.message);
    const olderHasPhone = PHONE_ANY_RE.test(older.message);
    const newerHasAddr = ADDRESS_SIGNAL_RE.test(newer.message);
    const olderHasAddr = ADDRESS_SIGNAL_RE.test(older.message);

    // Only combine when one bubble supplies missing phone/address for the other
    if ((olderHasAddr && newerHasPhone && !olderHasPhone) || (olderHasPhone && newerHasAddr && !newerHasPhone)) {
      const combined = `${older.message}\n${newer.message}`;
      const p2 = parseThaiShippingFromDmText(combined);
      if (p2) return { parsed: p2, createdAt: newer.created_time };
    }
  }

  return null;
}

/**
 * Extracts confirmed baht amounts quoted by @sapapsupap.store inside IG DM messages,
 * strictly tied to confirmed order sessions (excluding refunds, measurements, boilerplate, and unbought quotes).
 */
export function extractIgDmOrderSpent(
  msgs: GraphDmMessage[],
  ownerHandle: string,
  igUserId: string
): {
  totalSpent: number;
  sessionAmounts: Array<{ timeMs: number; amount: number }>;
} {
  if (!msgs.length) return { totalSpent: 0, sessionAmounts: [] };

  const chrono = [...msgs].sort(
    (a, b) => new Date(a.created_time || 0).getTime() - new Date(b.created_time || 0).getTime()
  );

  const isOwner = (m: GraphDmMessage) =>
    m.from?.username?.replace(/^@/, "").toLowerCase() === ownerHandle || m.from?.id === igUserId;

  const confirmedTimes: number[] = [];
  for (const m of chrono) {
    if (!isOwner(m) || !m.message || !m.created_time) continue;
    const txt = m.message;
    const isConfirm =
      /รับยอดเรียบร้อย|รับยอดครับ|ขอบคุณที่อุดหนุน|จัดส่งให้แล้ว|ฝากถุง\s*✅|ฝาก\s*✅/.test(txt) ||
      Boolean(parseThaiShippingFromDmText(txt));
    if (isConfirm) {
      const ts = new Date(m.created_time).getTime();
      if (Number.isFinite(ts)) confirmedTimes.push(ts);
    }
  }

  if (confirmedTimes.length === 0) {
    return { totalSpent: 0, sessionAmounts: [] };
  }

  const clusters: Array<{
    startMs: number;
    endMs: number;
    quotes: Array<{ kind: "total" | "add" | "deposit" | "balance" | "plain"; amount: number; timeMs: number }>;
  }> = [];
  for (const ts of confirmedTimes) {
    const prev = clusters[clusters.length - 1];
    if (prev && ts - prev.endMs <= 36 * 3600 * 1000) {
      prev.endMs = ts;
    } else {
      clusters.push({ startMs: ts, endMs: ts, quotes: [] });
    }
  }

  const EXCLUDE_AMOUNT_RE =
    /(?:คืนเงิน|โอนคืน|เปลี่ยนเป็นตัวอื่น|ค่าส่งเหมา|สละสิทธิ์|อก\s*\d|เอว\s*\d|ยาว\s*\d|รอบหัว|หมู่\s*\d|ซอย\s*\d)/i;

  for (const m of chrono) {
    if (!isOwner(m) || !m.message || !m.created_time) continue;
    const txt = m.message.trim();
    if (!txt || txt.length > 260) continue;
    if (SKIP_BOILERPLATE_RE.test(txt) || EXCLUDE_AMOUNT_RE.test(txt)) continue;
    if (parseThaiShippingFromDmText(txt)) continue;

    const ts = new Date(m.created_time).getTime();
    if (!Number.isFinite(ts)) continue;

    const cluster = clusters.find(
      (c) => ts >= c.startMs - 72 * 3600 * 1000 && ts <= c.endMs + 12 * 3600 * 1000
    );
    if (!cluster) continue;

    const cleanNum = (s: string) => {
      const n = Number(s.replace(/,/g, ""));
      return Number.isFinite(n) && n >= 40 && n <= 25000 ? Math.round(n) : 0;
    };

    const depM = txt.match(/มัดจำ\s*[:：]?\s*(\d{2,4}(?:,\d{3})?)\s*(?:฿|บาท)?/i);
    const balM = txt.match(/(?:คงเหลือ|ยอดเหลือ|เหลือ)\s*[:：]?\s*(\d{2,5}(?:,\d{3})?)\s*(?:฿|บาท)?/i);
    if (depM) {
      const n = cleanNum(depM[1]);
      if (n > 0) cluster.quotes.push({ kind: "deposit", amount: n, timeMs: ts });
    }
    if (balM) {
      const n = cleanNum(balM[1]);
      if (n > 0) cluster.quotes.push({ kind: "balance", amount: n, timeMs: ts });
    }
    if (depM || balM) continue;

    const addM = txt.match(/(?:ยอดเพิ่ม|เพิ่มอีก|โอนเพิ่ม)\s*[:：]?\s*(\d{2,5}(?:,\d{3})?)\s*(?:฿|บาท)?/i);
    if (addM) {
      const n = cleanNum(addM[1]);
      if (n > 0) cluster.quotes.push({ kind: "add", amount: n, timeMs: ts });
      continue;
    }

    // Pattern C: Explicit order total (including shop's signature "ยอดเป็น 380฿✅", "เป็น320฿", "280+300+ส่ง40=620", "รวมส่ง 320")
    const totM = txt.match(
      /(?:ยอดเป็น|ยอดรวม|ยอดโอน|ยอดชำระ|ยอดสุทธิ|ยอดทั้งหมด|ยอด|รวมส่ง|ทั้งหมด|สุทธิ|ลดเหลือ|เหลือ)\s*[:：]?\s*(\d{2,5}(?:,\d{3})?)\s*(?:฿|บาท)?/i
    );
    if (totM) {
      const n = cleanNum(totM[1]);
      if (n > 0) cluster.quotes.push({ kind: "total", amount: n, timeMs: ts });
      continue;
    }

    // Pattern C2: Formula total ("280+300+ส่ง40=620", "340-50=290")
    const eqM = txt.match(/=\s*(\d{2,5}(?:,\d{3})?)\s*(?:฿|บาท)?(?:\s|$|ครับ|ค่ะ|คะ|✅)/i);
    if (eqM) {
      const n = cleanNum(eqM[1]);
      if (n > 0) cluster.quotes.push({ kind: "total", amount: n, timeMs: ts });
      continue;
    }

    // Pattern C3: "เป็น320฿", "ให้ 330฿ ครับ", "ตัวนี้ให้ 300฿"
    const asM = txt.match(/(?:เป็น|ให้)\s*(\d{2,5}(?:,\d{3})?)\s*(?:฿|บาท)/i);
    if (asM) {
      const n = cleanNum(asM[1]);
      if (n > 0) cluster.quotes.push({ kind: "total", amount: n, timeMs: ts });
      continue;
    }

    // Pattern D: Explicit currency short quote from shop (e.g. "220฿ ครับ✅", "290฿ รสครับ", "600฿ รวมส่งให้ครับ", "530฿ ครับ", "300 พอ")
    const plainM = txt.match(
      /^(?:ราคา\s*)?(\d{2,5}(?:,\d{3})?)\s*(?:฿|บาท)(?:\s|$|ครับ|ค่ะ|คะ|✅|รวมส่ง|รส)/i
    );
    if (plainM) {
      const n = cleanNum(plainM[1]);
      if (n > 0) cluster.quotes.push({ kind: "plain", amount: n, timeMs: ts });
      continue;
    }

    const shortOkM = txt.match(/^(\d{2,4})\s*(?:พอ|รส|รวมส่ง|บาท|฿)(?:\s|$|ครับ|ค่ะ|คะ|✅)/i);
    if (shortOkM) {
      const n = cleanNum(shortOkM[1]);
      if (n > 0) cluster.quotes.push({ kind: "plain", amount: n, timeMs: ts });
    }
  }

  let totalSpent = 0;
  const sessionAmounts: Array<{ timeMs: number; amount: number }> = [];

  for (const c of clusters) {
    if (c.quotes.length === 0) continue;
    const totals = c.quotes.filter((q) => q.kind === "total");
    const plains = c.quotes.filter((q) => q.kind === "plain");
    const adds = c.quotes.filter((q) => q.kind === "add");
    const deps = c.quotes.filter((q) => q.kind === "deposit");
    const bals = c.quotes.filter((q) => q.kind === "balance");

    let sessionSum = 0;
    if (deps.length > 0 && bals.length > 0) {
      sessionSum = deps[deps.length - 1].amount + bals[bals.length - 1].amount;
    } else if (totals.length > 0) {
      sessionSum = totals[totals.length - 1].amount;
    } else if (plains.length > 0) {
      sessionSum = plains[plains.length - 1].amount;
    }

    for (const a of adds) {
      sessionSum += a.amount;
    }

    if (sessionSum > 0) {
      totalSpent += sessionSum;
      sessionAmounts.push({ timeMs: c.endMs, amount: sessionSum });
    }
  }

  return { totalSpent, sessionAmounts };
}

function attachSessionAmounts(
  sessions: CustomerIgOrderSession[],
  sessionAmounts: Array<{ timeMs: number; amount: number }>
): CustomerIgOrderSession[] {
  if (!sessions.length || !sessionAmounts.length) return sessions;
  const used = new Set<number>();
  return sessions.map((s) => {
    const sTs = new Date(s.confirmedAt || 0).getTime();
    if (!Number.isFinite(sTs)) return s;
    let bestIdx = -1;
    let bestDiff = 48 * 3600 * 1000;
    for (let i = 0; i < sessionAmounts.length; i++) {
      if (used.has(i)) continue;
      const diff = Math.abs(sessionAmounts[i].timeMs - sTs);
      if (diff <= bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      used.add(bestIdx);
      return { ...s, amount: sessionAmounts[bestIdx].amount };
    }
    return s;
  });
}

/**
 * Scans @sapapsupap.store Instagram DM conversations and imports extracted customers into Supabase.
 */
export async function importCustomersFromIgDms(options?: {
  maxPages?: number;
  timeBudgetMs?: number;
  startUrl?: string | null;
}): Promise<IgDmImportResult> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const igUserId = process.env.IG_USER_ID?.trim() || "17841464540746251";
  const ownerHandle = (process.env.IG_USERNAME || "sapapsupap.store")
    .replace(/^@/, "")
    .toLowerCase();

  if (!token) {
    throw new Error("ยังไม่ได้ตั้งค่า IG_ACCESS_TOKEN");
  }

  const maxPages = Math.min(Math.max(options?.maxPages ?? 12, 1), 200);
  const timeBudgetMs = options?.timeBudgetMs ?? 24_000;
  const startedAt = Date.now();
  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  const listFields = "id,updated_time,participants";
  let nextUrl: string | null =
    options?.startUrl ||
    `${baseHost}/${encodeURIComponent(igUserId)}/conversations?platform=instagram&fields=${encodeURIComponent(
      listFields
    )}&limit=25&access_token=${encodeURIComponent(token)}`;

  const fetchConvMessages = async (convId: string): Promise<GraphDmMessage[]> => {
    const msgUrl = `${baseHost}/${encodeURIComponent(
      convId
    )}/messages?fields=id,message,from,created_time&limit=30&access_token=${encodeURIComponent(
      token
    )}`;
    try {
      const r = await fetch(msgUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(9_000),
      });
      if (!r.ok) return [];
      const j = (await r.json()) as { data?: GraphDmMessage[] };
      return j.data ?? [];
    } catch {
      return [];
    }
  };

  const byPhone = new Map<string, ParsedDmCustomer>();
  let pagesScanned = 0;
  let conversationsScanned = 0;

  while (nextUrl && pagesScanned < maxPages) {
    if (pagesScanned > 0 && Date.now() - startedAt > timeBudgetMs) {
      break;
    }

    let res: Response | null = null;
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const r = await fetch(nextUrl, {
          cache: "no-store",
          signal: AbortSignal.timeout(18_000),
        });
        if (r.ok || attempt === 2) {
          res = r;
          break;
        }
      } catch (err) {
        lastErr = err;
        if (attempt === 2) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 900));
    }

    if (!res) {
      if (pagesScanned === 0) {
        throw lastErr instanceof Error ? lastErr : new Error("หมดเวลาการเชื่อมต่อ Meta IG DM API");
      }
      break;
    }
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      if (pagesScanned === 0) {
        throw new Error(`Instagram DM API error (${res.status}): ${errTxt.slice(0, 200)}`);
      }
      break;
    }

    const json = (await res.json()) as {
      data?: GraphDmConversation[];
      paging?: { next?: string };
    };
    const convs = json.data ?? [];
    pagesScanned++;
    conversationsScanned += convs.length;

    for (let i = 0; i < convs.length; i += 10) {
      if (Date.now() - startedAt > timeBudgetMs) break;
      const slice = convs.slice(i, i + 10);
      const msgsBatch = await Promise.all(slice.map((c) => fetchConvMessages(c.id)));

      for (let k = 0; k < slice.length; k++) {
        const conv = slice[k];
        const msgs = msgsBatch[k];
        const customerParticipant = (conv.participants?.data ?? []).find(
          (p) => p.username?.replace(/^@/, "").toLowerCase() !== ownerHandle
        );
        const igHandle = customerParticipant?.username?.replace(/^@/, "") || undefined;
        const igScopedId = customerParticipant?.id || undefined;

        const itemCodes = new Set<string>();
        const sessions: CustomerIgOrderSession[] = [];
        let confirmCount = 0;
        for (const m of msgs) {
          const txt = m.message || "";
          if (!txt) continue;
          const matched = Array.from(
            txt.matchAll(/\b(L\d{2,4}\.\d{1,3}|HAT\s*#?\d+)\b/gi)
          ).map((mt) => mt[1].toUpperCase().replace(/\s+/g, " "));
          for (const c of matched) itemCodes.add(c);

          if (/รับยอดเรียบร้อย|ขอบคุณที่อุดหนุน|จัดส่งแล้วจะแจ้ง/.test(txt)) {
            confirmCount++;
          }
          const fromOwner =
            m.from?.username?.replace(/^@/, "").toLowerCase() === ownerHandle ||
            m.from?.id === igUserId;
          if (fromOwner && matched.length > 0 && m.created_time) {
            sessions.push({
              codes: Array.from(new Set(matched)),
              confirmedAt: m.created_time,
              snippet: txt.split(/\r?\n/).slice(0, 2).join(" · ").slice(0, 110),
            });
          }
        }

        const spentInfo = extractIgDmOrderSpent(msgs, ownerHandle, igUserId);
        const enrichedSessions = attachSessionAmounts(sessions, spentInfo.sessionAmounts);

        const extracted = extractShippingFromMessages(msgs);
        if (!extracted) continue;

        const found = extracted.parsed;
        const foundAt = extracted.createdAt || conv.updated_time || new Date().toISOString();
        const existing = byPhone.get(found.phone);
        const estOrders = Math.max(1, confirmCount);
        const estItems = Math.max(estOrders, itemCodes.size);
        const mergedCodes = Array.from(
          new Set([...(existing?.igItemCodes ?? []), ...Array.from(itemCodes)])
        );
        const mergedSessions =
          enrichedSessions.length >= (existing?.igOrderHistory?.length ?? 0)
            ? enrichedSessions.slice(0, 20)
            : existing?.igOrderHistory ?? [];
        if (
          !existing ||
          new Date(foundAt).getTime() > new Date(existing.lastOrderAt).getTime()
        ) {
          byPhone.set(found.phone, {
            phone: found.phone,
            name: found.name,
            address: found.address,
            postalCode: found.postalCode || existing?.postalCode,
            igHandle: igHandle || existing?.igHandle,
            igScopedId: igScopedId || existing?.igScopedId,
            orderCount: Math.max(existing?.orderCount ?? 0, estOrders),
            itemCount: Math.max(existing?.itemCount ?? 0, estItems),
            igItemCodes: mergedCodes,
            igOrderHistory: mergedSessions,
            igTotalSpent: Math.max(existing?.igTotalSpent ?? 0, spentInfo.totalSpent),
            lastOrderAt: foundAt,
          });
        }
      }
    }

    nextUrl = json.paging?.next || null;
  }

  const extractedList = Array.from(byPhone.values());
  const { imported } = await bulkImportIgCustomers(extractedList);

  return {
    pagesScanned,
    conversationsScanned,
    customersExtracted: extractedList.length,
    customersImported: imported,
    hasMore: Boolean(nextUrl),
    nextCursor: nextUrl,
  };
}

const IG_SHARE_URL_RE = /https?:\/\/(?:www\.)?instagram\.com\/share\/[A-Za-z0-9_-]+/gi;
const IG_POST_SHORTCODE_RE = /instagram\.com\/(?:p|reel)\/([A-Za-z0-9_-]+)/gi;
const shareShortcodeCache = new Map<string, string | null>();

/**
 * Resolves any Instagram post/reel/share URLs inside text (e.g. `https://www.instagram.com/share/OqVn4V52O`
 * or `https://www.instagram.com/p/DhK-PsKn45C/`) into exact shop product codes (`L241.4`, `HAT #18`)
 * by matching the shortcode against Supabase `catalog_products` (with live IG media fallback for brand-new posts!).
 */
export async function resolveProductCodesFromIgUrls(rawText: string): Promise<string[]> {
  const text = String(rawText || "");
  if (!text.includes("instagram.com/")) return [];

  const shortcodes = new Set<string>();
  for (const m of text.matchAll(IG_POST_SHORTCODE_RE)) {
    if (m[1]) shortcodes.add(m[1]);
  }

  const shareUrls = Array.from(new Set(text.match(IG_SHARE_URL_RE) ?? [])).slice(0, 6);
  if (shareUrls.length > 0) {
    await Promise.all(
      shareUrls.map(async (shareUrl) => {
        if (shareShortcodeCache.has(shareUrl)) {
          const cached = shareShortcodeCache.get(shareUrl);
          if (cached) shortcodes.add(cached);
          return;
        }
        try {
          const res = await fetch(shareUrl, {
            method: "GET",
            redirect: "manual",
            headers: { "User-Agent": "Mozilla/5.0" },
            signal: AbortSignal.timeout(4500),
          });
          const loc = res.headers.get("location") || "";
          const m = loc.match(/instagram\.com\/(?:p|reel)\/([A-Za-z0-9_-]+)/i);
          const sc = m?.[1] || null;
          shareShortcodeCache.set(shareUrl, sc);
          if (sc) shortcodes.add(sc);
        } catch {
          // ignore transient share redirect error
        }
      })
    );
  }

  if (shortcodes.size === 0) return [];

  const resolvedCodes = new Set<string>();
  const unmatched = new Set<string>(shortcodes);

  // 1. Fast match against Supabase catalog_products (cached in memory)
  const catalog = await getCachedCatalogFromDb().catch(() => null);
  if (catalog?.products) {
    for (const sc of Array.from(unmatched)) {
      const hit = catalog.products.find(
        (p) => p.igPermalink && p.igPermalink.includes(`/${sc}`)
      );
      if (hit?.code) {
        resolvedCodes.add(hit.code.toUpperCase());
        unmatched.delete(sc);
      }
    }
  }

  // 2. Live fallback for brand-new posts not yet synced to catalog cache (checks latest 35 IG posts)
  if (unmatched.size > 0) {
    const token = process.env.IG_ACCESS_TOKEN?.trim();
    const igUserId = process.env.IG_USER_ID?.trim() || "17841464540746251";
    if (token) {
      const baseHost = token.startsWith("EAA")
        ? "https://graph.facebook.com/v22.0"
        : "https://graph.instagram.com/v22.0";
      try {
        const res = await fetch(
          `${baseHost}/${encodeURIComponent(
            igUserId
          )}/media?fields=id,caption,permalink&limit=35&access_token=${encodeURIComponent(token)}`,
          { cache: "no-store", signal: AbortSignal.timeout(6000) }
        );
        if (res.ok) {
          const json = (await res.json()) as {
            data?: Array<{ caption?: string; permalink?: string }>;
          };
          for (const post of json.data ?? []) {
            if (!post.permalink || !post.caption) continue;
            for (const sc of Array.from(unmatched)) {
              if (post.permalink.includes(`/${sc}`)) {
                for (const mt of post.caption.matchAll(/\b(L\d{1,4}\.\d{1,3}|HAT\s*#?\d+)\b/gi)) {
                  resolvedCodes.add(mt[1].toUpperCase().replace(/\s+/g, " "));
                }
                unmatched.delete(sc);
              }
            }
          }
        }
      } catch {
        // non-fatal
      }
    }
  }

  return Array.from(resolvedCodes);
}

/**
 * Scans recent Instagram DM conversations (within `hoursBack` hours) for confirmed shop orders
 * (where @sapapsupap.store replied "รับยอดเรียบร้อย" / "ยืนยันออเดอร์" / sent a packing block)
 * so the owner can compile a 1-click numbered shipping round summary ("รันเลขรอบจัดส่ง")!
 */
export async function scanConfirmedIgDmOrdersForBatch(
  hoursBack = 48
): Promise<IgDmConfirmedBatchOrder[]> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const igUserId = process.env.IG_USER_ID?.trim() || "17841464540746251";
  const ownerHandle = (process.env.IG_USERNAME || "sapapsupap.store")
    .replace(/^@/, "")
    .toLowerCase();
  if (!token) return [];

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";
  const cutoffMs = Date.now() - Math.max(6, Math.min(hoursBack, 168)) * 60 * 60 * 1000;

  const listFields = "id,updated_time,participants";
  let nextUrl: string | null = `${baseHost}/${encodeURIComponent(
    igUserId
  )}/conversations?platform=instagram&fields=${encodeURIComponent(
    listFields
  )}&limit=25&access_token=${encodeURIComponent(token)}`;

  const recentConvs: GraphDmConversation[] = [];
  for (let page = 0; page < 3 && nextUrl; page++) {
    try {
      const res = await fetch(nextUrl, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!res.ok) break;
      const json = (await res.json()) as {
        data?: GraphDmConversation[];
        paging?: { next?: string };
      };
      const convs = json.data ?? [];
      let reachedOlder = false;
      for (const c of convs) {
        const ts = c.updated_time ? new Date(c.updated_time).getTime() : 0;
        if (ts > 0 && ts < cutoffMs) {
          reachedOlder = true;
          break;
        }
        recentConvs.push(c);
      }
      if (reachedOlder) break;
      nextUrl = json.paging?.next || null;
    } catch {
      break;
    }
  }

  const results: IgDmConfirmedBatchOrder[] = [];
  const confirmRe = /รับยอดเรียบร้อย|รับยอดเบื้องต้นเรียบร้อย|ยืนยันออเดอร์|จัดส่งแล้วจะแจ้ง/;
  const botAutoSummaryRe =
    /ได้รับยอดโอนเรียบร้อย|อัปเดตที่อยู่จัดส่งใหม่เรียบร้อย|ใช้ที่อยู่เดิมจากประวัติให้แล้ว|\(รอแอดมินระบุรหัส\)/;
  const recentQueues = await listIgCommentQueues({ limit: 200 }).catch(() => []);

  for (let i = 0; i < recentConvs.length; i += 10) {
    const slice = recentConvs.slice(i, i + 10);
    const msgsList = await Promise.all(
      slice.map(async (conv) => {
        try {
          const r = await fetch(
            `${baseHost}/${encodeURIComponent(
              conv.id
            )}/messages?fields=id,message,from,created_time,shares&limit=25&access_token=${encodeURIComponent(
              token
            )}`,
            { cache: "no-store", signal: AbortSignal.timeout(7000) }
          );
          if (!r.ok) return [] as GraphDmMessage[];
          const j = (await r.json()) as { data?: GraphDmMessage[] };
          return j.data ?? [];
        } catch {
          return [] as GraphDmMessage[];
        }
      })
    );

    for (let k = 0; k < slice.length; k++) {
      const conv = slice[k];
      const msgs = msgsList[k];
      if (msgs.length === 0) continue;

      // Find an owner confirmation message sent within the selected time window
      // (ignore casual discussion questions like "...ได้ไหม")
      const confirmMsg = msgs.find((m) => {
        const fromOwner =
          m.from?.username?.replace(/^@/, "").toLowerCase() === ownerHandle ||
          m.from?.id === igUserId;
        if (!fromOwner || !m.message) return false;
        if (botAutoSummaryRe.test(m.message)) return false;
        const ts = m.created_time ? new Date(m.created_time).getTime() : 0;
        if (ts > 0 && ts < cutoffMs) return false;
        if (/[?？]|ได้ไหม|ไหมครับ|ไหมคะ|งงไหม|เหรอ/i.test(m.message)) return false;
        return confirmRe.test(m.message);
      });

      if (!confirmMsg) continue;

      const customerParticipant = (conv.participants?.data ?? []).find(
        (p) => p.username?.replace(/^@/, "").toLowerCase() !== ownerHandle
      );
      const igHandle = customerParticipant?.username?.replace(/^@/, "") || undefined;
      const igScopedId = customerParticipant?.id || undefined;

      // Prefer the shop's own recent packing recap message (often has exact L240.xx codes)
      const ownerMsgsInWindow = msgs.filter((m) => {
        const fromOwner =
          m.from?.username?.replace(/^@/, "").toLowerCase() === ownerHandle ||
          m.from?.id === igUserId;
        const ts = m.created_time ? new Date(m.created_time).getTime() : 0;
        return fromOwner && (!ts || ts >= cutoffMs);
      });

      let shipping = extractShippingFromMessages(ownerMsgsInWindow)?.parsed ?? null;
      if (!shipping) {
        shipping = extractShippingFromMessages(msgs)?.parsed ?? null;
      }
      // Returning customer fallback: if they replied "ที่อยู่เดิม" (address not in last 25 messages), look up Supabase!
      if (!shipping && (igHandle || igScopedId)) {
        const saved = await findCustomerByIgHandle(igHandle, igScopedId).catch(() => null);
        if (saved && saved.name && saved.phone && saved.address) {
          shipping = {
            name: saved.name.trim(),
            phone: saved.phone.trim(),
            address: saved.address.replace(/\s*\/\s*$/, "").trim(),
            postalCode: saved.postalCode?.trim() || undefined,
          };
        }
      }
      if (!shipping) continue;

      const extractCodesFromMsg = (m: GraphDmMessage): string[] => {
        const found: string[] = [];
        const parts = [
          m.message || "",
          ...(m.shares?.data ?? []).flatMap((s) => [s.name || "", s.description || "", s.link || ""]),
        ];
        for (const text of parts) {
          for (const mt of text.matchAll(/\b(L\d{1,4}\.\d{1,3}|HAT\s*#?\d+)\b/gi)) {
            found.push(mt[1].toUpperCase().replace(/\s+/g, " "));
          }
        }
        return found;
      };

      // Find the timestamp of the PREVIOUS shipped notification (if returning customer) so we only grab NEW order codes
      const confirmTimeMs = confirmMsg.created_time ? new Date(confirmMsg.created_time).getTime() : Date.now();
      let prevShippedMs = 0;
      for (const m of msgs) {
        const fromOwner =
          m.from?.username?.replace(/^@/, "").toLowerCase() === ownerHandle ||
          m.from?.id === igUserId;
        if (!fromOwner || !m.message || !m.created_time) continue;
        const ts = new Date(m.created_time).getTime();
        if (ts < confirmTimeMs - 30 * 60 * 1000 && /จัดส่งให้แล้ว/.test(m.message)) {
          if (ts > prevShippedMs) prevShippedMs = ts;
        }
      }

      // Extract item codes: 1) owner recap in window, 2) any message/shared IG post since previous shipment (or last 7 days)
      const codeSet = new Set<string>();
      for (const m of ownerMsgsInWindow) {
        for (const c of extractCodesFromMsg(m)) codeSet.add(c);
      }
      if (codeSet.size === 0) {
        const codeCutoff = Math.max(prevShippedMs, confirmTimeMs - 7 * 24 * 60 * 60 * 1000);
        for (const m of msgs) {
          const ts = m.created_time ? new Date(m.created_time).getTime() : 0;
          if (ts > 0 && ts < codeCutoff) continue;
          for (const c of extractCodesFromMsg(m)) codeSet.add(c);
        }
      }
      // Extra fallback 1: resolve IG post/share URLs sent inside recent DM messages (e.g. instagram.com/share/...)!
      if (codeSet.size === 0) {
        const codeCutoff = Math.max(prevShippedMs, confirmTimeMs - 7 * 24 * 60 * 60 * 1000);
        const urlParts: string[] = [];
        for (const m of msgs) {
          const ts = m.created_time ? new Date(m.created_time).getTime() : 0;
          if (ts > 0 && ts < codeCutoff) continue;
          if (m.message && m.message.includes("instagram.com/")) urlParts.push(m.message);
          for (const s of m.shares?.data ?? []) {
            if (s.link && s.link.includes("instagram.com/")) urlParts.push(s.link);
          }
        }
        if (urlParts.length > 0) {
          const urlCodes = await resolveProductCodesFromIgUrls(urlParts.join(" "));
          for (const c of urlCodes) codeSet.add(c);
        }
      }
      // Extra fallback 2: match customer's recent F comment queue records so "(ดูรหัสในแชท)" rarely occurs!
      if (codeSet.size === 0 && (igScopedId || igHandle)) {
        const handleLower = igHandle?.toLowerCase();
        const queueCutoff = confirmTimeMs - 7 * 24 * 60 * 60 * 1000;
        for (const q of recentQueues) {
          if (q.status === "cancelled" || !q.productCode) continue;
          const qTs = new Date(q.createdAt).getTime();
          if (qTs < queueCutoff || qTs > confirmTimeMs + 6 * 60 * 60 * 1000) continue;
          if (
            (igScopedId && q.commenterIgsid === igScopedId) ||
            (handleLower && q.commenterUsername.toLowerCase() === handleLower)
          ) {
            codeSet.add(q.productCode.toUpperCase());
          }
        }
      }

      const itemCodes = Array.from(codeSet);
      const addrLine =
        shipping.postalCode && !shipping.address.includes(shipping.postalCode)
          ? `${shipping.address} ${shipping.postalCode}.`
          : `${shipping.address}.`;
      const packingBlock = [
        shipping.name,
        `${addrLine}  ${shipping.phone}`,
        "",
        itemCodes.length > 0 ? itemCodes.join(", ") : "(ดูรหัสในแชท)",
      ].join("\n");

      // Use confirmation message ID so repeat orders from the same customer never collide!
      const stableOrderId = confirmMsg.id ? `ig_${confirmMsg.id}` : `ig_${conv.id}`;
      results.push({
        id: stableOrderId,
        source: "ig_dm",
        confirmedAt: confirmMsg.created_time || conv.updated_time || new Date().toISOString(),
        customerName: shipping.name,
        phone: shipping.phone,
        address: shipping.address,
        postalCode: shipping.postalCode,
        igHandle,
        igScopedId,
        itemCodes,
        packingBlock,
      });
    }
  }

  return results.sort(
    (a, b) => new Date(b.confirmedAt).getTime() - new Date(a.confirmedAt).getTime()
  );
}

export interface CustomerIgDmOrderItem {
  codes: string[];
  confirmedAt: string;
  snippet: string;
  amount?: number;
}

/**
 * Looks up a specific customer's IG DM thread (via their igScopedId) and extracts past ordered
 * item codes (L239.xx / HAT #xx), confirmation dates, and total baht spent for display inside the Admin Customer Modal.
 */
export async function fetchCustomerIgDmHistory(
  igScopedId?: string | null
): Promise<{ itemCodes: string[]; sessions: CustomerIgDmOrderItem[]; igTotalSpent: number }> {
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  const igUserId = process.env.IG_USER_ID?.trim() || "17841464540746251";
  const ownerHandle = (process.env.IG_USERNAME || "sapapsupap.store")
    .replace(/^@/, "")
    .toLowerCase();

  if (!token || !igScopedId?.trim()) {
    return { itemCodes: [], sessions: [], igTotalSpent: 0 };
  }

  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  try {
    // Direct lookup of the single conversation with this user_id!
    const convUrl = `${baseHost}/${encodeURIComponent(
      igUserId
    )}/conversations?platform=instagram&user_id=${encodeURIComponent(
      igScopedId.trim()
    )}&fields=id,updated_time&limit=1&access_token=${encodeURIComponent(token)}`;
    const convRes = await fetch(convUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });
    if (!convRes.ok) return { itemCodes: [], sessions: [], igTotalSpent: 0 };
    const convJson = (await convRes.json()) as { data?: Array<{ id: string }> };
    const convId = convJson.data?.[0]?.id;
    if (!convId) return { itemCodes: [], sessions: [], igTotalSpent: 0 };

    const msgRes = await fetch(
      `${baseHost}/${encodeURIComponent(
        convId
      )}/messages?fields=id,message,from,created_time&limit=50&access_token=${encodeURIComponent(
        token
      )}`,
      { cache: "no-store", signal: AbortSignal.timeout(8000) }
    );
    if (!msgRes.ok) return { itemCodes: [], sessions: [], igTotalSpent: 0 };
    const msgJson = (await msgRes.json()) as { data?: GraphDmMessage[] };
    const msgs = msgJson.data ?? [];

    const allCodes = new Set<string>();
    const sessions: CustomerIgDmOrderItem[] = [];

    for (const m of msgs) {
      const txt = m.message || "";
      if (!txt) continue;
      const matched = Array.from(txt.matchAll(/\b(L\d{2,4}\.\d{1,3}|HAT\s*#?\d+)\b/gi)).map((mt) =>
        mt[1].toUpperCase().replace(/\s+/g, " ")
      );
      for (const c of matched) allCodes.add(c);

      const fromOwner =
        m.from?.username?.replace(/^@/, "").toLowerCase() === ownerHandle ||
        m.from?.id === igUserId;
      if (fromOwner && matched.length > 0 && m.created_time) {
        sessions.push({
          codes: Array.from(new Set(matched)),
          confirmedAt: m.created_time,
          snippet: txt.split(/\r?\n/).slice(0, 2).join(" · ").slice(0, 110),
        });
      }
    }

    const spentInfo = extractIgDmOrderSpent(msgs, ownerHandle, igUserId);
    const enrichedSessions = attachSessionAmounts(sessions, spentInfo.sessionAmounts);

    return {
      itemCodes: Array.from(allCodes),
      sessions: enrichedSessions.slice(0, 15),
      igTotalSpent: spentInfo.totalSpent,
    };
  } catch {
    return { itemCodes: [], sessions: [], igTotalSpent: 0 };
  }
}
