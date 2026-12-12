export const COLOR_PALETTE: { name: string; hex: string; keywords: string[] }[] = [
  {
    name: "ดำ",
    hex: "#1C1B1A",
    keywords: ["ดำ", "black", "charcoal", "ชาร์โคล", "ฟอกดำ", "ดำฟอก", "matte black"],
  },
  {
    name: "น้ำตาล",
    hex: "#7A5438",
    keywords: ["น้ำตาล", "brown", "earth", "เอิร์ธ", "ช็อกโกแลต", "กาแฟ", "mocha", "camel", "คาราเมล"],
  },
  {
    name: "ครีม / เบจ",
    hex: "#DECBB0",
    keywords: ["ครีม", "เบจ", "cream", "beige", "sand", "ทราย", "กากี", "khaki", "โอ๊ต", "oat", "มัสตาร์ด"],
  },
  {
    name: "ขาว",
    hex: "#F5F3EE",
    keywords: ["ขาว", "white", "off-white", "ออฟไวท์", "ivory", "งาช้าง"],
  },
  {
    name: "ชมพู / แดง",
    hex: "#B8255F",
    keywords: ["ชมพู", "บานเย็น", "pink", "magenta", "แดง", "เบอร์กันดี", "burgundy", "wine", "ไวน์", "maroon", "red"],
  },
  {
    name: "เขียว",
    hex: "#556B4E",
    keywords: ["เขียว", "olive", "โอลีฟ", "sage", "ขี้ม้า", "green", "forest"],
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

export const PANTS_CATEGORIES = [
  "กางเกงขาบาน",
  "กางเกงทรงกระบอก",
  "กางเกงวินเทจ / อื่นๆ",
] as const;

export const BAG_CATEGORIES = [
  "กระเป๋าสะพาย",
  "กระเป๋าโท้ท",
  "กระเป๋าย่าม",
  "กระเป๋าเป้ / หูรูด",
  "กระเป๋าเมสเซนเจอร์",
] as const;

export const ALL_CATEGORIES = [
  ...SHIRT_CATEGORIES,
  ...PANTS_CATEGORIES,
  ...BAG_CATEGORIES,
] as const;

export const CLOTHING_SIZES = ["S", "M", "L", "XL", "XXL", "Freesize"] as const;
export const BAG_SIZES = ["เล็ก (S)", "กลาง (M)", "ใหญ่ (L)"] as const;
export const ALL_SIZES = [...CLOTHING_SIZES, ...BAG_SIZES] as const;

export const ALL_STYLES = [
  "วินเทจ",
  "มินิมอล",
  "ญี่ปุ่น",
  "สตรีท",
  "Oversize",
  "ลายทาง / ลายสก๊อต",
  "ใส่ทำงาน",
  "ใส่เที่ยว",
  "คาเฟ่",
  "Unisex",
] as const;

export const GROUP_LABELS = {
  shirt: "เสื้อ",
  pants: "กางเกง",
  bag: "กระเป๋า",
  other: "อื่นๆ",
} as const;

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
