export const COLOR_PALETTE: { name: string; hex: string; keywords: string[] }[] = [
  {
    name: "ดำ",
    hex: "#1C1B1A",
    keywords: ["ดำ", "black", "charcoal", "ชาร์โคล", "ฟอกดำ", "ดำฟอก", "matte black"],
  },
  {
    name: "ขาว",
    hex: "#F5F3EE",
    keywords: ["ขาว", "white", "off-white", "ออฟไวท์", "ivory", "งาช้าง"],
  },
  {
    name: "ครีม / เบจ",
    hex: "#DECBB0",
    keywords: ["ครีม", "เบจ", "cream", "beige", "sand", "ทราย", "กากี", "khaki", "โอ๊ต", "oat"],
  },
  {
    name: "ฟ้า",
    hex: "#8BB3D6",
    keywords: ["ฟ้า", "sky blue", "light blue", "ฟ้าอ่อน", "ยีนส์อ่อน"],
  },
  {
    name: "กรมท่า",
    hex: "#21344D",
    keywords: ["กรม", "กรมท่า", "navy", "น้ำเงินเข้ม", "น้ำเงิน", "blue"],
  },
  {
    name: "เขียว",
    hex: "#556B4E",
    keywords: ["เขียว", "olive", "โอลีฟ", "sage", "ขี้ม้า", "green", "forest"],
  },
  {
    name: "น้ำตาล",
    hex: "#7A5438",
    keywords: ["น้ำตาล", "brown", "earth", "เอิร์ธ", "ช็อกโกแลต", "กาแฟ", "mocha", "camel"],
  },
  {
    name: "แดง / เบอร์กันดี",
    hex: "#722634",
    keywords: ["แดง", "เบอร์กันดี", "burgundy", "wine", "ไวน์", "maroon", "เลือดหมู", "red"],
  },
  {
    name: "เทา",
    hex: "#8C8E91",
    keywords: ["เทา", "grey", "gray", "ash", "heather", "ควันบุหรี่"],
  },
];

export const SHIRT_CATEGORIES = [
  "เสื้อยืด",
  "เสื้อเชิ้ต",
  "เสื้อโปโล",
  "แจ็คเก็ต / เสื้อคลุม",
  "สเวตเตอร์",
] as const;

export const BAG_CATEGORIES = [
  "กระเป๋าโท้ท",
  "กระเป๋าสะพายข้าง",
  "กระเป๋าสะพายไหล่",
  "กระเป๋าเมสเซนเจอร์",
] as const;

export const ALL_CATEGORIES = [...SHIRT_CATEGORIES, ...BAG_CATEGORIES] as const;

export const SHIRT_SIZES = ["S", "M", "L", "XL", "XXL", "Freesize"] as const;
export const BAG_SIZES = ["เล็ก (S)", "กลาง (M)", "ใหญ่ (L)"] as const;
export const ALL_SIZES = [...SHIRT_SIZES, ...BAG_SIZES] as const;

export const ALL_STYLES = [
  "Oversize",
  "วินเทจ",
  "มินิมอล",
  "สตรีท",
  "ใส่ทำงาน",
  "ใส่เที่ยว",
  "คาเฟ่",
  "ใส่ไปเรียน",
  "Unisex",
] as const;

export const STATUS_LABELS = {
  available: {
    label: "พร้อมส่ง",
    shortLabel: "ว่าง",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-500",
  },
  reserved: {
    label: "ติดจอง",
    shortLabel: "ติดจอง",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    dotClass: "bg-amber-500",
  },
  sold: {
    label: "ขายแล้ว",
    shortLabel: "SOLD",
    badgeClass: "bg-stone-900 text-stone-100 border-stone-900",
    dotClass: "bg-rose-500",
  },
} as const;

export const STATUS_SOURCE_LABELS = {
  ig_caption: "ดึงจากแคปชัน IG",
  ig_owner_comment: "ดึงจากเม้นต์ร้านบน IG",
  admin_override: "แอดมินปรับเอง",
  default: "ค่าเริ่มต้น",
} as const;
