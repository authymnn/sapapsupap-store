import { classifyLocally } from "./ai-classifier";
import type { ProductRecord, RawIgPost, StoreConfig, StoreDatabase } from "./types";

const IG_USERNAME = process.env.IG_USERNAME || "sapapsupap.store";

export const DEFAULT_CONFIG: StoreConfig = {
  igUsername: IG_USERNAME,
  storeName: "SAPAPSUPAP.STORE",
  tagline: "Curated Shirts & Everyday Bags · ซิงก์ตรงจาก Instagram พร้อมระบบ AI คัดกรองอัตโนมัติ",
  autoSyncIntervalMinutes: 3,
  hideSoldByDefault: false,
  syncSoldFromCaption: true,
  syncSoldFromOwnerComment: true,
  lastSyncAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
};

export function createInitialSimulatedFeed(): RawIgPost[] {
  const now = Date.now();
  const h = (hoursAgo: number) => new Date(now - hoursAgo * 3600 * 1000).toISOString();

  return [
    {
      id: "ig_1001",
      shortcode: "DG8a1Sp01",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/vintage-black-tee.jpg",
      caption: `Vintage Washed Heavy Tee สีดำฟอก 🖤
เสื้อยืดผ้าหนาวินเทจฟอกนุ่ม ทรง Oversize ใส่เท่ๆ สไตล์สตรีท ใส่เที่ยวได้ทุกวัน Unisex
Size L | อก 44 ยาว 28.5
ราคา 490.- ส่งฟรี
สนใจทัก DM ได้เลยครับ #sapapsupap #เสื้อยืดวินเทจ`,
      timestamp: h(3),
      comments: [
        {
          id: "c_1",
          username: "pleng.k",
          text: "ตัวนี้ยังว่างไหมคะ",
          timestamp: h(2.5),
        },
        {
          id: "c_2",
          username: IG_USERNAME,
          text: "ยังว่างพร้อมส่งครับ ทักแชทได้เลย 🙌",
          timestamp: h(2.3),
        },
      ],
      isSimulated: true,
    },
    {
      id: "ig_1002",
      shortcode: "DG8a1Sp02",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/oxford-blue-shirt.jpg",
      caption: `Oversized Oxford Shirt สีฟ้าอ่อน 🩵
เสื้อเชิ้ตผ้าอ็อกซ์ฟอร์ดเนื้อดี อยู่ทรง คลีน มินิมอล ใส่ทำงานหรือใส่คลุมไปคาเฟ่ก็สุภาพ
Size XL | อก 48 ยาว 30
ราคา 590 บาท (พร้อมส่ง)
ทัก DM สั่งซื้อได้เลย #เสื้อเชิ้ต #มินิมอล`,
      timestamp: h(6),
      comments: [],
      isSimulated: true,
    },
    {
      id: "ig_1003",
      shortcode: "DG8a1Sp03",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/canvas-tote-bag.jpg",
      caption: `Heavy Canvas Tote Bag กระเป๋าผ้าแคนวาสหนา สีขาวออฟไวท์ 🤍
กระเป๋าโท้ทใบใหญ่ จุของได้เยอะมาก ใส่โน้ตบุ๊ก 15" และเอกสาร A4 สบายๆ สายสะพายกว้างไม่เจ็บไหล่
ขนาด 42x36x12 cm (ใบใหญ่)
เหมาะสำหรับใส่ไปเรียน ใส่ทำงาน มินิมอล Unisex
ราคา 450.- พร้อมส่ง`,
      timestamp: h(9),
      comments: [],
      isSimulated: true,
    },
    {
      id: "ig_1004",
      shortcode: "DG8a1Sp04",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/cream-knit-polo.jpg",
      caption: `Minimal Textured Knit Polo เสื้อโปโลผ้าถัก สีครีมเบจ 🤎
เสื้อโปโลคอปกกระดุมไม้ ผ้าถักโปร่งใส่สบาย ไม่ร้อน ลุคคาเฟ่ ใส่ทำงานแบบสุภาพก็ได้
Size M | อก 40 ยาว 26.5
ราคา 650.-
CF ทัก DM ได้เลยครับ`,
      timestamp: h(14),
      comments: [],
      isSimulated: true,
    },
    {
      id: "ig_1005",
      shortcode: "DG8a1Sp05",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/olive-crossbody-bag.jpg",
      caption: `Nylon Crescent Crossbody Bag กระเป๋าสะพายข้างไนลอน สีเขียวโอลีฟ 💚
ทรงพระจันทร์เสี้ยวยอดฮิต น้ำหนักเบา กันละอองน้ำ ใส่ iPad Mini / ของใช้ประจำวันครบ สไตล์สตรีท ใส่เที่ยว Unisex
ขนาด 30x18x9 cm (ใบกลาง)
ราคา 550 บาท`,
      timestamp: h(19),
      comments: [],
      isSimulated: true,
    },
    {
      id: "ig_1006",
      shortcode: "DG8a1Sp06",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/black-shoulder-bag.jpg",
      caption: `Matte Vegan Leather Shoulder Bag กระเป๋าสะพายไหล่หนังแมตต์ สีดำ 🖤
ทรงสวยเรียบหรู มินิมอล แมตช์ง่ายทั้งลุคใส่ทำงานและไปคาเฟ่ อะไหล่เงินด้าน
ขนาด 26x15x7 cm (ใบเล็กกะทัดรัด)
ราคา 690.- พร้อมส่ง`,
      timestamp: h(24),
      comments: [],
      isSimulated: true,
    },
    {
      id: "ig_1007",
      shortcode: "DG8a1Sp07",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/brown-work-jacket.jpg",
      caption: `Vintage Workwear Chore Jacket แจ็คเก็ตผ้าแคนวาส สีน้ำตาลเอิร์ธโทน 🧥
เสื้อคลุมเวิร์คแวร์กระเป๋าหน้า 4 ช่อง กระดุมทองเหลือง ทรง Boxy Fit วินเทจ สตรีท ใส่เที่ยวเท่มาก
Size L | อก 46 ยาว 27
ราคา 1,190 บาท`,
      timestamp: h(30),
      comments: [
        {
          id: "c_71",
          username: "ton.bkk",
          text: "รับตัวนี้ครับ ทักแชทไปแล้ว",
          timestamp: h(28),
        },
        {
          id: "c_72",
          username: IG_USERNAME,
          text: "⏳ ติดจองรอโอนครับ (หลุดจองจะมาแจ้งอีกทีนะครับ)",
          timestamp: h(27.5),
        },
      ],
      isSimulated: true,
    },
    {
      id: "ig_1008",
      shortcode: "DG8a1Sp08",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/navy-striped-tee.jpg",
      caption: `❌ SOLD OUT ขายแล้วครับ ❌
Classic Striped Heavy Tee เสื้อยืดลายทาง สีกรมท่า-ขาว ⚓
ผ้าคอตตอนทอหนา ทรง Relaxed Fit วินเทจ คาเฟ่ ใส่เที่ยวชิลๆ
Size M | อก 42 ยาว 27.5
ราคา 420.-`,
      timestamp: h(40),
      comments: [],
      isSimulated: true,
    },
    // Non-product posts — demonstrates AI automatic filtering!
    {
      id: "ig_non_901",
      shortcode: "DG8a1Notice1",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/canvas-tote-bag.jpg",
      caption: `📦 ประกาศแจ้งรอบส่งของประจำสัปดาห์ครับ!
ตัดรอบโอนเวลา 15.00 น. จัดส่งทุกวันจันทร์ - เสาร์
แจ้งเลขพัสดุทาง DM ช่วง 20.00 น. ขอบคุณลูกค้าทุกท่านที่อุดหนุน @${IG_USERNAME} ครับ 🙏`,
      timestamp: h(12),
      comments: [],
      isSimulated: true,
    },
    {
      id: "ig_non_902",
      shortcode: "DG8a1Review2",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/cream-knit-polo.jpg",
      caption: `☕ รีวิวลูกค้าใส่ไปคาเฟ่วันเสาร์ครับ น่ารักมากกก ขอบคุณสำหรับรูปสวยๆ นะครับ ✨
ใครใส่เสื้อหรือสะพายกระเป๋าจากร้าน อย่าลืมแท็ก @${IG_USERNAME} มานะครับ`,
      timestamp: h(36),
      comments: [],
      isSimulated: true,
    },
  ];
}

export function createPendingIgDrops(): RawIgPost[] {
  return [
    {
      id: "ig_drop_2001",
      shortcode: "DG9NewDrop01",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/burgundy-sweatshirt.jpg",
      caption: `Heavyweight Vintage Crewneck Sweatshirt สเวตเตอร์แขนยาว สีแดงเบอร์กันดี 🍷
ผ้าคอตตอนสำลีหนาอุ่น ทรง Oversize วินเทจ ใส่เที่ยวห้องแอร์หรือหน้าหนาวสวยมาก Unisex
Size XL | อก 48 ยาว 29
ราคา 790.- พร้อมส่ง ทัก DM ได้เลยครับ`,
      timestamp: new Date().toISOString(),
      comments: [],
      isSimulated: true,
    },
    {
      id: "ig_drop_2002",
      shortcode: "DG9NewDrop02",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/corduroy-messenger-bag.jpg",
      caption: `Ribbed Corduroy Messenger Bag กระเป๋าเมสเซนเจอร์ผ้าลูกฟูก สีเบจทราย 🎒
กระเป๋าสะพายข้างฝาปิด ผ้าลูกฟูกนุ่มสไตล์วินเทจญี่ปุ่น ใส่โน้ตบุ๊ก 14" / iPad / หนังสือไปเรียนได้ครบ
ขนาด 36x28x11 cm (ใบใหญ่)
ใส่ไปเรียน ใส่เที่ยว คาเฟ่ Unisex
ราคา 620 บาท พร้อมส่ง`,
      timestamp: new Date().toISOString(),
      comments: [],
      isSimulated: true,
    },
  ];
}

export function simpleHash(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

export function buildSeedDatabase(): StoreDatabase {
  const feed = createInitialSimulatedFeed();
  const nowIso = new Date().toISOString();
  let codeCounter = 1;

  const products: ProductRecord[] = feed.map((post) => {
    const ai = classifyLocally(post.caption, post.comments, DEFAULT_CONFIG.igUsername, DEFAULT_CONFIG);
    const code = ai.isProduct ? `SP-${String(codeCounter++).padStart(3, "0")}` : "NON-PROD";
    return {
      id: `prod_${post.id}`,
      code,
      igPostId: post.id,
      igPermalink: post.permalink,
      igUsername: DEFAULT_CONFIG.igUsername,
      imageUrl: post.mediaUrl,
      rawCaption: post.caption,
      igComments: post.comments,
      postedAt: post.timestamp,
      lastSyncedAt: nowIso,
      lastCaptionHash: simpleHash(post.caption + JSON.stringify(post.comments)),

      isProduct: ai.isProduct,
      aiConfidence: ai.confidence,
      aiReason: ai.reason,
      aiProvider: ai.provider,

      title: ai.title,
      group: ai.group,
      category: ai.category,
      color: ai.color,
      colorHex: ai.colorHex,
      size: ai.size,
      measurements: ai.measurements,
      fitOrCapacity: ai.fitOrCapacity,
      styles: ai.styles,
      price: ai.price,

      status: ai.status,
      statusSource: ai.statusSource,
      statusEvidence: ai.statusEvidence,
      lockStatusFromIgSync: false,
      hiddenByAdmin: false,
      featured: post.id === "ig_1001" || post.id === "ig_1003",
      adminEdited: false,
    };
  });

  return {
    config: DEFAULT_CONFIG,
    products,
    simulatedIgFeed: feed,
    pendingIgDrops: createPendingIgDrops(),
    syncLogs: [
      {
        id: "log_init",
        timestamp: DEFAULT_CONFIG.lastSyncAt || nowIso,
        mode: "demo-simulator",
        aiEngine: "local-ai",
        fetchedCount: feed.length,
        newProductsCount: products.filter((p) => p.isProduct).length,
        filteredOutNonProductCount: products.filter((p) => !p.isProduct).length,
        statusUpdatedCount: products.filter((p) => p.isProduct && p.status !== "available").length,
        summary: `ซิงก์เริ่มต้นสำเร็จ: พบ ${feed.length} โพสต์จาก @${DEFAULT_CONFIG.igUsername} · AI คัดเป็นสินค้า ${products.filter((p) => p.isProduct).length} รายการ (คัดโพสต์ประกาศ/รีวิวออก ${products.filter((p) => !p.isProduct).length} โพสต์)`,
        details: [
          "ตรวจพบสินค้าเสื้อ 5 รายการ และกระเป๋า 3 รายการ",
          "ดึงสถานะ ❌ SOLD OUT จากแคปชัน IG อัตโนมัติ 1 รายการ (SP-008)",
          "ดึงสถานะ ⏳ ติดจอง จากคอมเมนต์ของร้าน @sapapsupap.store อัตโนมัติ 1 รายการ (SP-007)",
          "AI คัดกรองโพสต์ประกาศรอบส่งของและโพสต์รีวิวออก 2 โพสต์ ไม่นำไปแสดงหน้าร้าน",
        ],
      },
    ],
  };
}
