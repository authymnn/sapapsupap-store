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
  "เสื้อเชิ้ต",
  "เสื้อคอจีน",
  "แจ็คเก็ต / เสื้อคลุม",
  "สเวตเตอร์",
  "เสื้อยืด",
  "เสื้อโปโล",
  "เสื้อกั๊ก / แขนกุด",
] as const;

export const PANTS_CATEGORIES = [
  "กางเกงขาบาน",
  "กางเกงทรงกระบอก",
  "กางเกงขาสั้น",
  "กางเกงยีนส์",
  "กางเกงคาร์โก้",
  "กางเกงวินเทจ / อื่นๆ",
] as const;

export const BAG_CATEGORIES = [
  "กระเป๋าสะพาย",
  "กระเป๋าโท้ท",
  "กระเป๋าย่าม",
  "กระเป๋าเป้ / หูรูด",
  "กระเป๋าเมสเซนเจอร์",
  "กระเป๋าคาดอก / เอว",
] as const;

export const HAT_CATEGORIES = [
  "หมวกบักเก็ต",
  "หมวกเบเร่ต์ / ฟักทอง",
  "หมวกไหมพรม",
  "หมวกแก๊ป / แฟลตแคป",
  "หมวกวินเทจ / อื่นๆ",
] as const;

export const ALL_CATEGORIES = [
  ...SHIRT_CATEGORIES,
  ...PANTS_CATEGORIES,
  ...BAG_CATEGORIES,
  ...HAT_CATEGORIES,
] as const;

// Main color dropdown options — rare accent colors (ฟ้า, เขียว, etc.) roll into "สีอื่นๆ"
export const MAIN_COLOR_FILTER_OPTIONS = [
  { id: "ดำ", label: "สีดำ" },
  { id: "ขาว", label: "สีขาว" },
  { id: "น้ำตาล", label: "สีน้ำตาล" },
  { id: "ครีม / เบจ", label: "สีครีม / เบจ" },
  { id: "เทา", label: "สีเทา" },
  { id: "กรมท่า", label: "สีกรมท่า" },
  { id: "ชมพู / แดง", label: "สีแดง / ชมพู" },
  { id: "อื่นๆ", label: "สีอื่นๆ (ฟ้า / เขียว / ลายผสม)" },
] as const;

export const MAIN_COLOR_NAMES = new Set<string>([
  "ดำ",
  "ขาว",
  "น้ำตาล",
  "ครีม / เบจ",
  "เทา",
  "กรมท่า",
  "ชมพู / แดง",
]);

// Compact unified size dropdown options (no duplicate S/M/L!)
export const CLOTHING_SIZE_OPTIONS = [
  { id: "S", label: "S" },
  { id: "M", label: "M" },
  { id: "L", label: "L" },
  { id: "XL", label: "XL" },
  { id: "XXL", label: "XXL" },
  { id: "Freesize", label: "Freesize" },
] as const;

export const BAG_SIZE_OPTIONS = [
  { id: "S", label: "S (ใบเล็ก)" },
  { id: "M", label: "M (ใบกลาง)" },
  { id: "L", label: "L (ใบใหญ่)" },
] as const;

export const HAT_SIZE_OPTIONS = [
  { id: "Freesize", label: "Freesize (ดูรอบหัวบนรูป)" },
] as const;

export const ALL_SIZE_FILTER_OPTIONS = [...CLOTHING_SIZE_OPTIONS] as const;

export const WAIST_FILTER_OPTIONS = [
  { id: "24-26", label: "เอว 24–26\"", min: 24, max: 26 },
  { id: "27-28", label: "เอว 27–28\"", min: 27, max: 28 },
  { id: "29-30", label: "เอว 29–30\"", min: 29, max: 30 },
  { id: "31-32", label: "เอว 31–32\"", min: 31, max: 32 },
  { id: "33-34", label: "เอว 33–34\"", min: 33, max: 34 },
  { id: "35-36", label: "เอว 35–36\"", min: 35, max: 36 },
  { id: "37-38", label: "เอว 37–38\"", min: 37, max: 38 },
  { id: "39-42", label: "เอว 39–42\"", min: 39, max: 42 },
  { id: "43+", label: "เอว 43\" ขึ้นไป", min: 43, max: 60 },
] as const;

export const CHEST_FILTER_OPTIONS = [
  { id: "36-40", label: "อก 36–40\"", min: 34, max: 40 },
  { id: "41-42", label: "อก 41–42\"", min: 41, max: 42 },
  { id: "43-44", label: "อก 43–44\"", min: 43, max: 44 },
  { id: "45-46", label: "อก 45–46\"", min: 45, max: 46 },
  { id: "47-48", label: "อก 47–48\"", min: 47, max: 48 },
  { id: "49+", label: "อก 49\" ขึ้นไป", min: 49, max: 70 },
] as const;

export const LENGTH_FILTER_OPTIONS = [
  { id: "short", label: "ยาวไม่เกิน 32\"", min: 0, max: 32 },
  { id: "mid", label: "ยาว 33–35\"", min: 33, max: 35 },
  { id: "long", label: "ยาว 36\" ขึ้นไป", min: 36, max: 60 },
] as const;

export const BAG_SIZE_FILTER_OPTIONS = [
  { id: "small", label: "ใบเล็ก (< 15\")", min: 0, max: 14.9 },
  { id: "medium", label: "ใบกลาง (15–18\")", min: 15, max: 18.9 },
  { id: "large", label: "ใบใหญ่ (19\" ขึ้นไป)", min: 19, max: 99 },
] as const;

export const SHIRT_SLEEVE_OPTIONS = [
  { id: "แขนสั้น", label: "แขนสั้น" },
  { id: "แขนยาว", label: "แขนยาว" },
  { id: "แขนกุด", label: "แขนกุด / กั๊ก" },
] as const;

export const PANTS_LENGTH_OPTIONS = [
  { id: "ขายาว", label: "ขายาว" },
  { id: "ขาสั้น", label: "ขาสั้น" },
  { id: "สามส่วน / ห้าส่วน", label: "สามส่วน / ห้าส่วน" },
] as const;

export const BAG_CARRY_OPTIONS = [
  { id: "สะพายข้าง", label: "สะพายข้าง / สะพายไหล่" },
  { id: "สะพายหลัง", label: "สะพายหลัง (เป้)" },
  { id: "ถือ / โท้ท", label: "ถือ / โท้ท" },
  { id: "คาดอก / เอว", label: "คาดอก / คาดเอว" },
] as const;

export const HAT_TYPE_OPTIONS = [
  { id: "หมวกบักเก็ต", label: "หมวกบักเก็ต", short: "บักเก็ต" },
  { id: "หมวกแก๊ป / แฟลตแคป", label: "หมวกแก๊ป / แฟลตแคป", short: "แก๊ป / แฟลตแคป" },
  { id: "หมวกเบเร่ต์ / ฟักทอง", label: "หมวกเบเร่ต์ / ฟักทอง", short: "เบเร่ต์ / ฟักทอง" },
  { id: "หมวกไหมพรม", label: "หมวกไหมพรม", short: "ไหมพรม" },
  { id: "หมวกวินเทจ / อื่นๆ", label: "หมวกวินเทจ / อื่นๆ", short: "วินเทจ / อื่นๆ" },
] as const;

export const HAT_HEAD_SIZE_OPTIONS = [
  { id: "52-55", label: "รอบหัว ≤ 55 cm (เล็ก)", min: 46, max: 55 },
  { id: "56-57", label: "รอบหัว 56–57 cm (กลาง)", min: 56, max: 57 },
  { id: "58-59", label: "รอบหัว 58–59 cm (ใหญ่)", min: 58, max: 59 },
  { id: "60+", label: "รอบหัว 60+ cm (ใหญ่พิเศษ)", min: 60, max: 68 },
] as const;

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
  hat: "หมวก",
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
    shortLabel: "จอง",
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
