# คู่มือขอและเชื่อมต่อ Instagram API จริง (@sapapsupap.store)

เว็บต้นแบบนี้รองรับการเชื่อมต่อกับ **Instagram API with Instagram Login** (API รุ่นปัจจุบันของ Meta ที่ **ไม่ต้องผูก Facebook Page** แล้ว) รวมถึง **Gemini AI** สำหรับคัดกรองทั้งรูปภาพและแคปชัน

---

## ขั้นตอนที่ 1: เตรียมบัญชี Instagram ของร้าน
1. เปิดแอป Instagram ด้วยบัญชี `@sapapsupap.store`
2. ไปที่ **Settings and activity → Account type and tools → Switch to professional account**
3. เลือกเป็น **Business** หรือ **Creator** (ฟรี ไม่มีค่าใช้จ่าย)

---

## ขั้นตอนที่ 2: สร้าง App ใน Meta for Developers
1. เข้าเว็บไซต์ https://developers.facebook.com/apps/ แล้วล็อกอินด้วยบัญชี Facebook ของคุณ
2. กดปุ่ม **Create App**
3. ตั้งชื่อแอป เช่น `Sapapsupap Store Sync`
4. ในหน้าเลือก Use Case ให้เลือก **Other** (หรือ **Instagram** หากขึ้นให้เลือกโดยตรง) → เลือกประเภทแอป **Business**
5. ในหน้า App Dashboard ให้กด **Add Product** → เลือก **Instagram** → เลือกหัวข้อ **API setup with Instagram login**

---

## ขั้นตอนที่ 3: เพิ่มบัญชีร้านเป็น Instagram Tester (ใช้ได้ทันที ไม่ต้องรอ App Review!)
> **ข้อดี:** หากใช้ดึงข้อมูลเฉพาะบัญชีร้านของตัวเอง (`@sapapsupap.store`) คุณสามารถใช้งานใน **Development Mode** ได้เลยทันทีโดยไม่ต้องส่ง App Review

1. ใน Meta App Dashboard ไปที่เมนูซ้าย **App roles → Roles**
2. กด **Add People** → เลือก **Instagram Tester** → พิมพ์ชื่อบัญชี `sapapsupap.store` แล้วกด Add
3. เปิดแอป Instagram ของร้าน (หรือเข้า instagram.com) → ไปที่ **Settings → Website permissions → Apps and websites → แท็บ Tester Invites** → กด **Accept** ยอมรับคำเชิญ

---

## ขั้นตอนที่ 4: สร้าง Access Token
1. กลับไปที่ Meta App Dashboard → เมนูซ้าย **Instagram → API setup with Instagram login**
2. ในส่วน **Generate access tokens** จะเห็นบัญชี `sapapsupap.store` ขึ้นมา → กดปุ่ม **Generate token**
3. ระบบจะให้ล็อกอิน IG และกดอนุญาตสิทธิ์ (Scopes):
   - `instagram_business_basic` — ดึงโปรไฟล์, โพสต์, รูปภาพ, แคปชัน และลิงก์โพสต์
   - `instagram_business_manage_comments` — อ่านคอมเมนต์ใต้โพสต์ (เพื่อให้ระบบตรวจจับตอนร้านเม้นต์ `❌ ปิดการขาย` หรือ `⏳ ติดจอง` ได้อัตโนมัติ)
4. คัดลอก **Access Token** ที่ได้เก็บไว้เป็นความลับ (Token มีอายุ 60 วัน และสามารถต่ออายุอัตโนมัติผ่าน endpoint `refresh_access_token` ได้)

---

## ขั้นตอนที่ 5: ทดสอบ Token ก่อนเสียบเข้าเว็บ
คุณสามารถทดสอบยิง API ได้ทันที (เปลี่ยน `YOUR_TOKEN` เป็น Token ที่ได้):

```
https://graph.instagram.com/v22.0/me/media?fields=id,caption,media_type,media_url,permalink,timestamp&access_token=YOUR_TOKEN
```

ถ้าได้ JSON รายการโพสต์ของร้านกลับมา แสดงว่าพร้อมใช้งาน 100%!

---

## ขั้นตอนที่ 6: เสียบ Token เข้าเว็บนี้
1. คัดลอกไฟล์ `.env.example` เป็น `.env.local`
2. ใส่ค่า Token และ Gemini API Key (ขอฟรีได้ที่ https://aistudio.google.com/apikey):

```env
IG_ACCESS_TOKEN=IGAAxxxxxxxxxxxxxxxx
IG_USER_ID=me
IG_USERNAME=sapapsupap.store
GEMINI_API_KEY=AIzaSyxxxxxxxxxxxxxxxx
```

3. รีสตาร์ทเว็บ (`npm run dev`) แล้วเข้าไปที่หน้า `/admin` กดปุ่ม **"ซิงก์ IG ตอนนี้"**
4. หากขึ้นเว็บจริงบน Vercel สามารถตั้ง Scheduled Cron เรียก `GET /api/sync` ทุก 1–5 นาทีเพื่อให้อัปเดตแบบ Near Real-Time ได้ทันที!
