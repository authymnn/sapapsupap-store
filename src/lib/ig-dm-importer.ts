import { bulkImportIgCustomers, normalizeThaiPhone, normalizeThaiPostalCode } from "./web-orders";

export interface ParsedDmCustomer {
  phone: string;
  name: string;
  address: string;
  postalCode?: string;
  igHandle?: string;
  igScopedId?: string;
  orderCount: number;
  itemCount: number;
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

interface GraphDmMessage {
  id: string;
  message?: string;
  from?: { username?: string; id?: string };
  created_time?: string;
}

interface GraphDmConversation {
  id: string;
  updated_time?: string;
  participants?: { data?: Array<{ username?: string; id?: string }> };
  messages?: { data?: GraphDmMessage[] };
}

const ADDRESS_SIGNAL_RE =
  /(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด|กทม|กรุงเทพ|หมู่|ม\.\s*\d|ซอย|ซ\.|ถนน|ถ\.|บ้านเลขที่|เลขที่|คอนโด|หอพัก|อาคาร|ตึก|อพาร์ท|ห้อง\s*\d|\d+\/\d+)/;

const SKIP_BOILERPLATE_RE =
  /(?:SAPAPSUPAP\.STORE|สภาพสุภาพ\.สโตร์|PRARAM9|พระราม\s*9\s*ซอย\s*43|รับยอดเรียบร้อย|เช็คเลขแทรค|ค่าส่งเหมา|CF NO CC|ธนาคารกรุงไทย|พร้อมเพย์|รหัสร้านค้า|1211010021010352505)/i;

const HOUSE_START_RE =
  /(?:บ้านเลขที่|เลขที่|หมู่บ้าน|คอนโด|หอพัก|อาคาร|ตึก|อพาร์ทเมน|บ\.|บริษัท|ร้าน|ห้อง|\d+\/\d+|\b\d{1,4}\s+(?:ม\.|หมู่|ซ\.|ซอย|ถ\.|ถนน|ต\.|แขวง))/;

/**
 * Parses a Thai shipping address block from an Instagram DM message (customer or shop packing recap).
 */
export function parseThaiShippingFromDmText(rawText: string): {
  phone: string;
  name: string;
  address: string;
  postalCode: string;
} | null {
  const text = String(rawText || "").trim();
  if (text.length < 22 || text.length > 900) return null;
  if (SKIP_BOILERPLATE_RE.test(text)) return null;
  if (!ADDRESS_SIGNAL_RE.test(text)) return null;

  // Find Thai mobile phone (06x / 08x / 09x)
  const phoneMatches = Array.from(text.matchAll(/(?:\+?66|0)[\s-]?([689]\d)[\s-]?(\d{3})[\s-]?(\d{4})/g));
  if (phoneMatches.length !== 1) {
    // Reject bulk tracking lists or messages with multiple different phones
    const uniquePhones = new Set(
      phoneMatches
        .map((m) => normalizeThaiPhone(`0${m[1]}${m[2]}${m[3]}`))
        .filter(Boolean)
    );
    if (uniquePhones.size !== 1) return null;
  }

  const mPhone = phoneMatches[0];
  const phone = normalizeThaiPhone(`0${mPhone[1]}${mPhone[2]}${mPhone[3]}`);
  if (!phone) return null;

  // Remove the matched phone string(s) before looking for the 5-digit Thai postal code
  let withoutPhone = text.replace(
    /(?:เบอร์(?:โทร)?|โทร\.?|tel\.?|phone)?\s*[:：]?\s*(?:\+?66|0)[\s-]?[689]\d[\s-]?\d{3}[\s-]?\d{4}\.?/gi,
    " "
  );

  // Strip store item codes (e.g. L239.55, L238.12, HAT #18)
  withoutPhone = withoutPhone.replace(/\bL\d{2,4}\.\d{1,3}\b/gi, " ");
  withoutPhone = withoutPhone.replace(/\bHAT\s*#?\d+\b/gi, " ");

  // Find 5-digit Thai postal code (10000 - 96999)
  const zipMatches = Array.from(withoutPhone.matchAll(/\b([1-9]\d{4})\b/g));
  const lastZip = zipMatches.length > 0 ? zipMatches[zipMatches.length - 1][1] : null;
  const postalCode = lastZip ? normalizeThaiPostalCode(lastZip) : null;
  if (!postalCode) return null;

  // Clean lines
  const rawLines = withoutPhone
    .split(/\r?\n/)
    .map((l) => l.replace(/^[•\-*▪️📍👤📦📞\s]+/, "").trim())
    .filter((l) => l.length > 0 && !/^(?:ที่อยู่จัดส่ง|ที่อยู่|จัดส่ง|ส่ง|ชื่อที่อยู่|รบกวนขอชื่อที่อยู่)[:：]?$/i.test(l));

  if (rawLines.length === 0) return null;

  let name = "";
  let address = "";

  if (rawLines.length >= 2) {
    // Classic multi-line Thai address: line 1 = Name, rest = Address
    let firstLine = rawLines[0]
      .replace(/^(?:ชื่อ(?:-?สกุล|-?นามสกุล)?|ผู้รับ|คุณ)\s*[:：]?\s*/i, "")
      .trim();

    // If line 1 also contains the house number/address, split right before house/address start
    const houseIdx = firstLine.search(HOUSE_START_RE);
    if (houseIdx > 2) {
      name = firstLine.slice(0, houseIdx).trim();
      const restOfFirst = firstLine.slice(houseIdx).trim();
      address = [restOfFirst, ...rawLines.slice(1)].join(" ");
    } else if (houseIdx === 0) {
      // Line 1 started with house number -> maybe name is on the last line or missing
      return null;
    } else {
      name = firstLine;
      address = rawLines.slice(1).join(" ");
    }
  } else {
    // Single-line Thai address: split before house number / address keyword
    const single = rawLines[0].replace(/^(?:ชื่อ(?:-?สกุล|-?นามสกุล)?|ผู้รับ)\s*[:：]?\s*/i, "").trim();
    const houseIdx = single.search(HOUSE_START_RE);
    if (houseIdx < 3) return null;
    name = single.slice(0, houseIdx).trim();
    address = single.slice(houseIdx).trim();
  }

  // Final cleanup on name & address
  name = name
    .replace(/^(?:คุณ\s*)/, "")
    .replace(/(?:ที่อยู่|จัดส่ง)\s*[:：]?.*$/i, "")
    .replace(/[:：,]+$/, "")
    .trim();

  address = address
    .replace(/^(?:ที่อยู่(?:จัดส่ง)?)\s*[:：]?\s*/i, "")
    .replace(new RegExp(`\\s*${postalCode}\\.?\\s*$`), "")
    .replace(/\s+/g, " ")
    .replace(/[.,\s]+$/, "")
    .trim();

  // Quality sanity checks
  if (name.length < 2 || name.length > 75) return null;
  if (/^\d+$/.test(name) || /http|www\.|instagram/i.test(name)) return null;
  if (address.length < 10 || address.length > 420) return null;
  if (!ADDRESS_SIGNAL_RE.test(address)) return null;

  return {
    phone,
    name,
    address,
    postalCode,
  };
}

/**
 * Scans @sapapsupap.store Instagram DM conversations and imports extracted customers into Supabase.
 * Can be called incrementally from Admin API (within Vercel timeout budget) or full backfill locally.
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

  const maxPages = Math.min(Math.max(options?.maxPages ?? 10, 1), 200);
  const timeBudgetMs = options?.timeBudgetMs ?? 22_000;
  const startedAt = Date.now();
  const baseHost = token.startsWith("EAA")
    ? "https://graph.facebook.com/v22.0"
    : "https://graph.instagram.com/v22.0";

  const listFields = "id,updated_time,participants";
  let nextUrl: string | null =
    options?.startUrl ||
    `${baseHost}/${encodeURIComponent(igUserId)}/conversations?platform=instagram&fields=${encodeURIComponent(
      listFields
    )}&limit=20&access_token=${encodeURIComponent(token)}`;

  const fetchConvMessages = async (convId: string): Promise<GraphDmMessage[]> => {
    const msgUrl = `${baseHost}/${encodeURIComponent(
      convId
    )}/messages?fields=id,message,from,created_time&limit=20&access_token=${encodeURIComponent(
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

    const res = await fetch(nextUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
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

    // Fetch messages per thread in fast parallel batches of 8 (avoids Meta nested-query HTTP 500)
    for (let i = 0; i < convs.length; i += 8) {
      if (Date.now() - startedAt > timeBudgetMs) break;
      const slice = convs.slice(i, i + 8);
      const msgsBatch = await Promise.all(slice.map((c) => fetchConvMessages(c.id)));

      for (let k = 0; k < slice.length; k++) {
        const conv = slice[k];
        const msgs = msgsBatch[k];
        const customerParticipant = (conv.participants?.data ?? []).find(
          (p) => p.username?.replace(/^@/, "").toLowerCase() !== ownerHandle
        );
        const igHandle = customerParticipant?.username?.replace(/^@/, "") || undefined;
        const igScopedId = customerParticipant?.id || undefined;

        // Count distinct item codes ordered & distinct store confirmation messages ("รับยอดเรียบร้อย")
        const itemCodes = new Set<string>();
        let confirmCount = 0;
        for (const m of msgs) {
          const txt = m.message || "";
          const matches = txt.matchAll(/\bL\d{2,4}\.\d{1,3}\b/gi);
          for (const mt of matches) itemCodes.add(mt[0].toUpperCase());
          if (/รับยอดเรียบร้อย|ขอบคุณที่อุดหนุน|จัดส่งแล้วจะแจ้ง/.test(txt)) {
            confirmCount++;
          }
        }

        // Messages come newest-first; grab the most recent valid shipping block
        let found: ReturnType<typeof parseThaiShippingFromDmText> = null;
        let foundAt = conv.updated_time || new Date().toISOString();

        for (const m of msgs) {
          if (!m.message) continue;
          const parsed = parseThaiShippingFromDmText(m.message);
          if (parsed) {
            found = parsed;
            foundAt = m.created_time || foundAt;
            break;
          }
        }

        if (!found) continue;

        const existing = byPhone.get(found.phone);
        const estOrders = Math.max(1, confirmCount);
        const estItems = Math.max(estOrders, itemCodes.size);
        if (
          !existing ||
          new Date(foundAt).getTime() > new Date(existing.lastOrderAt).getTime()
        ) {
          byPhone.set(found.phone, {
            phone: found.phone,
            name: found.name,
            address: found.address,
            postalCode: found.postalCode,
            igHandle: igHandle || existing?.igHandle,
            igScopedId: igScopedId || existing?.igScopedId,
            orderCount: Math.max(existing?.orderCount ?? 0, estOrders),
            itemCount: Math.max(existing?.itemCount ?? 0, estItems),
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
