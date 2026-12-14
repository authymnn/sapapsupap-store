import { classifyLocally } from "./ai-classifier";
import type { ProductRecord, RawIgPost, StoreConfig, StoreDatabase } from "./types";

const IG_USERNAME = process.env.IG_USERNAME || "sapapsupap.store";

export const DEFAULT_CONFIG: StoreConfig = {
  igUsername: IG_USERNAME,
  storeName: "สภาพสุภาพ สโตร์",
  tagline: "สินค้ามือสองคัดสรรจาก Instagram @sapapsupap.store · แยกสี ไซส์ และสถานะว่าง/SOLD อัตโนมัติ",
  storeLocation: "PRARAM9 Soi43 BKK TH",
  shippingNote: "ส่งเอกชน +40฿ (ไม่จำกัดชิ้น · ฝากถุงได้)",
  autoSyncIntervalMinutes: 30,
  hideSoldByDefault: false,
  syncSoldFromCaption: true,
  syncSoldFromOwnerComment: true,
  lastSyncAt: new Date().toISOString(),
};

// Real captured posts from https://www.instagram.com/sapapsupap.store/ (LOT 238, Dec 9, 2026)
export function createInitialSimulatedFeed(): RawIgPost[] {
  return [
    {
      id: "Dgux_scHyJw",
      shortcode: "Dgux_scHyJw",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dgux_scHyJw/",
      mediaUrl: "/products/real/L238-46.jpg",
      visualColorHint: { color: "น้ำตาล", colorHex: "#7A5438" },
      caption: `L238.46 กระเป๋าสะพายได้หลายแบบ
( กระเป๋า / สายพร้อมกระเป๋า ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 280฿
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:46:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "Dgux4ranwnu",
      shortcode: "Dgux4ranwnu",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dgux4ranwnu/",
      mediaUrl: "/products/real/L238-45.jpg",
      visualColorHint: { color: "ชมพู / แดง", colorHex: "#B8255F" },
      caption: `L238.45 cotton100% กระเป๋าย่ามทรงสวยลายสวย
▪️Size:  17*17/37
( กระเป๋า / สายพร้อมกระเป๋า ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 260฿
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:45:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "Dguxs-Kn7F2",
      shortcode: "Dguxs-Kn7F2",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dguxs-Kn7F2/",
      mediaUrl: "/products/real/L238-44.jpg",
      visualColorHint: { color: "ดำ", colorHex: "#1C1B1A" },
      caption: `L238.44 DEODORANT NAME กระเป๋าทรงโท้ทสะพายไหล่
▪️Size:  16*11/21
( กระเป๋า / สายพร้อมกระเป๋า ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 250฿
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:44:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "Dguxh2sn6kP",
      shortcode: "Dguxh2sn6kP",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dguxh2sn6kP/",
      mediaUrl: "/products/real/L238-43.jpg",
      visualColorHint: { color: "ดำ", colorHex: "#1C1B1A" },
      caption: `L238.43 กระเป๋าสะพานทรงสวย
▪️Size:  23*12/38
( กระเป๋า / สายพร้อมกระเป๋า ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 300฿
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:43:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "DguxHpQn-KS",
      shortcode: "DguxHpQn-KS",
      permalink: "https://www.instagram.com/sapapsupap.store/p/DguxHpQn-KS/",
      mediaUrl: "/products/real/L238-41.jpg",
      visualColorHint: { color: "น้ำตาล", colorHex: "#4A352A" },
      caption: `L238.41 cassandre กระเป๋าสะพานทรงสวย สายปรับได้
▪️Size:  15*10/30
( กระเป๋า / สายพร้อมกระเป๋า ) | แบบสูง176cm.
▪️ตำหนิ: ตามรูป
▪️ราคา❌SOLD❌
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:41:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "DguxBRrH10X",
      shortcode: "DguxBRrH10X",
      permalink: "https://www.instagram.com/sapapsupap.store/p/DguxBRrH10X/",
      mediaUrl: "/products/real/L238-40.jpg",
      visualColorHint: { color: "เขียว", colorHex: "#6B6850" },
      caption: `L238.40 hama กระเป๋าสะพานทรงสวย สายปรับได้
▪️Size:  14*10 / 30
( กระเป๋า / สายพร้อมกระเป๋า ) | แบบสูง176cm.
▪️ตำหนิ: ขาดด้านใน
▪️ราคา❌SOLD❌
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:40:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "Dguw77KHzbF",
      shortcode: "Dguw77KHzbF",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dguw77KHzbF/",
      mediaUrl: "/products/real/L238-39.jpg",
      visualColorHint: { color: "ครีม / เบจ", colorHex: "#D8B982" },
      caption: `L238.39 กางเกงทรงกระบอกสวยเนื้อผ้าใส่สบาย มีเชือกผูกเอว
▪️Size:  28-48 / 36
( รอบเอว / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 260฿
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:39:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "Dguw3jun3Ud",
      shortcode: "Dguw3jun3Ud",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dguw3jun3Ud/",
      mediaUrl: "/products/real/L238-38.jpg",
      visualColorHint: { color: "น้ำตาล", colorHex: "#8C583A" },
      caption: `L238.38 poly90% rayon10% กางเกงขาบานสวยเนื้อผ้าใส่สบาย
▪️Size:  30-40 / 34
( รอบเอว / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา❌SOLD❌
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:38:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "Dguwt3pH6a_",
      shortcode: "Dguwt3pH6a_",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dguwt3pH6a_/",
      mediaUrl: "/products/real/L238-37.jpg",
      visualColorHint: { color: "ครีม / เบจ", colorHex: "#CFC1AE" },
      caption: `L238.37 Lugnoncure poly100% กางเกงขาบานสวยเนื้อผ้าใส่สบาย
▪️Size:  26-34/35
( รอบเอว / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา❌SOLD❌
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:37:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "DguwJMAH4IO",
      shortcode: "DguwJMAH4IO",
      permalink: "https://www.instagram.com/sapapsupap.store/p/DguwJMAH4IO/",
      mediaUrl: "/products/real/L238-36.jpg",
      visualColorHint: { color: "น้ำตาล", colorHex: "#8E7560" },
      caption: `L238.36 poly100% กางเกงขาบานสวยเนื้อผ้าใส่สบาย
▪️Size:  32-40/32
( รอบเอว / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 260฿
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:36:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "Dguv-SYnzO4",
      shortcode: "Dguv-SYnzO4",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dguv-SYnzO4/",
      mediaUrl: "/products/real/L238-35.jpg",
      visualColorHint: { color: "น้ำตาล", colorHex: "#7B6B5C" },
      caption: `L238.35 poly65% rayon35% กางเกงขาบานลายสก๊อตสวยเนื้อผ้าใส่สบาย
▪️Size:  28-36/33
( รอบเอว / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 250฿
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️ 

📍วิธีการสั่งซื้อ 📍
➡️ ให้สิทธิ์คนคอมเมนท์ก่อนคอมเมนท์อะไรก็ได้ใต้โพสต์ เช่น F , CF ( ทางร้านจะทักกลับไป ) หรือ สั่งซื้อตัวที่ต้องการในแชท
_______________________________
SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-12-09T13:35:00.000Z",
      comments: [],
      isSimulated: false,
    },
    // Real non-product notice posts from @sapapsupap.store (auto-filtered out by AI!)
    {
      id: "Dd8G15zH_bi",
      shortcode: "Dd8G15zH_bi",
      permalink: "https://www.instagram.com/sapapsupap.store/p/Dd8G15zH_bi/",
      mediaUrl: "/logo.jpg",
      caption: `จัดส่งให้แล้วครับ📮

เช็คเลขแทรคได้ที่ LINE OPENCHAT
ส่งไปในทางแชทเรียบร้อยครับ

🛋 รีวิวแล้วแท็กทางร้านรับสิทธิ ‘ส่งฟรี’ ในครั้งถัดไป
📍 ไม่ได้รับพัสดุภายใน 6 วันกรุณาติดต่อกลับ 📍
🤎ขอบคุณที่อุดหนุนกันนะครับ

SAPAPSUPAP.STORE
สภาพสุภาพ.สโตร์`,
      timestamp: "2026-09-30T10:00:00.000Z",
      comments: [],
      isSimulated: false,
    },
    {
      id: "DguyZOFhqe9",
      shortcode: "DguyZOFhqe9",
      permalink: "https://www.instagram.com/sapapsupap.store/p/DguyZOFhqe9/",
      mediaUrl: "/logo.jpg",
      caption: `L238 ลงครบแล้ว แวะมาดูกันได้เลยย🙌🏼
🌐 ค่าส่งเหมา 40฿
🌀 สอบถามเพิ่มเติม DM (ส่งข้อความ)

❗️โปรดอ่านก่อนสั่งซื้อ❗️
ทุกตัวยังไม่ผ่านการซักเป็นสินค้ามือสองถ้าตำหนิจะแจ้งให้ อาจมีบางส่วนที่ทางร้านมองไม่เห็น ต้องขออภัยและขอคนเข้าใจ💙 **เอฟแล้วงดยกเลิก ⚠️CF NO CC⚠️`,
      timestamp: "2026-12-09T13:50:00.000Z",
      comments: [],
      isSimulated: false,
    },
  ];
}

// Optional test queue in /admin for testing new LOT 239 shirt drops
export function createPendingIgDrops(): RawIgPost[] {
  return [
    {
      id: "ig_drop_L239_01",
      shortcode: "L239Test01",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/oxford-blue-shirt.jpg",
      visualColorHint: { color: "ฟ้า", colorHex: "#8BB3D6" },
      caption: `L239.01 Oxford Oversize เสื้อเชิ้ตแขนยาวสีฟ้าอ่อน ผ้านุ่มใส่สบาย (ตัวอย่างทดสอบซิงก์)
▪️Size: 48/30 ( อก / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 280฿
🌐 ค่าส่งเหมา 40฿`,
      timestamp: new Date().toISOString(),
      comments: [],
      isSimulated: true,
    },
    {
      id: "ig_drop_L239_02",
      shortcode: "L239Test02",
      permalink: `https://www.instagram.com/${IG_USERNAME}/`,
      mediaUrl: "/products/brown-work-jacket.jpg",
      visualColorHint: { color: "น้ำตาล", colorHex: "#7A5438" },
      caption: `L239.02 Workwear Jacket เสื้อคลุมผ้าแคนวาสสีน้ำตาล วินเทจสวย (ตัวอย่างทดสอบซิงก์)
▪️Size: 46/27 ( อก / ยาว ) | แบบสูง176cm.
▪️ตำหนิ: 
▪️ราคา: 390฿
🌐 ค่าส่งเหมา 40฿`,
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
  let fallbackCounter = 1;

  const products: ProductRecord[] = feed.map((post) => {
    const ai = classifyLocally(
      post.caption,
      post.comments,
      DEFAULT_CONFIG.igUsername,
      DEFAULT_CONFIG,
      post.visualColorHint
    );
    const code = ai.isProduct
      ? ai.codeHint || `SP-${String(fallbackCounter++).padStart(3, "0")}`
      : "NON-PROD";

    return {
      id: `prod_${post.id}`,
      code,
      igPostId: post.id,
      igPermalink: post.permalink,
      igUsername: DEFAULT_CONFIG.igUsername,
      imageUrl: post.mediaUrl,
      images: post.mediaUrls && post.mediaUrls.length > 0 ? post.mediaUrls : [post.mediaUrl],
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
      shortSize: ai.shortSize,
      measurements: ai.measurements,
      fitOrCapacity: ai.fitOrCapacity,
      defectNote: ai.defectNote,
      lotCode: ai.lotCode,
      standardSizes: ai.standardSizes,
      waistMin: ai.waistMin,
      waistMax: ai.waistMax,
      chest: ai.chest,
      garmentLength: ai.garmentLength,
      bagWidth: ai.bagWidth,
      bagHeight: ai.bagHeight,
      bagStrap: ai.bagStrap,
      styles: ai.styles,
      price: ai.price,

      status: ai.status,
      statusSource: ai.statusSource,
      statusEvidence: ai.statusEvidence,
      lockStatusFromIgSync: false,
      hiddenByAdmin: false,
      featured: post.id === "Dgux_scHyJw" || post.id === "Dguw77KHzbF",
      adminEdited: false,
    };
  });

  const prodList = products.filter((p) => p.isProduct);
  const nonProdList = products.filter((p) => !p.isProduct);

  return {
    config: DEFAULT_CONFIG,
    products,
    simulatedIgFeed: feed,
    pendingIgDrops: createPendingIgDrops(),
    syncLogs: [
      {
        id: "log_real_scan_L238",
        timestamp: nowIso,
        mode: "demo-simulator",
        aiEngine: "local-ai",
        fetchedCount: feed.length,
        newProductsCount: prodList.length,
        filteredOutNonProductCount: nonProdList.length,
        statusUpdatedCount: prodList.filter((p) => p.status === "sold").length,
        summary: `นำเข้าข้อมูลจริงจาก @sapapsupap.store (LOT 238): พบสินค้าจริง ${prodList.length} รายการ (กระเป๋า 6 · กางเกง 5) · SOLD 4 รายการ · AI คัดประกาศออก ${nonProdList.length} โพสต์`,
        details: [
          "ดึงรูปจริง แคปชันจริง และลิงก์โพสต์จริง (/p/...) จาก @sapapsupap.store LOT 238",
          "ตรวจจับ ▪️ราคา❌SOLD❌ จากแคปชันจริงอัตโนมัติ 4 รายการ (L238.41, L238.40, L238.38, L238.37)",
          "ดึงข้อมูลตำหนิจากแคปชันจริง (L238.41 ตามรูป, L238.40 ขาดด้านใน)",
          "AI คัดกรองโพสต์ 'จัดส่งให้แล้วครับ📮' และ 'L238 ลงครบแล้ว' ออกอัตโนมัติ",
        ],
      },
    ],
  };
}
