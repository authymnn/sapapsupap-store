import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "นโยบายความเป็นส่วนตัว (Privacy Policy) — สภาพสุภาพ สโตร์",
  description:
    "นโยบายความเป็นส่วนตัวและคำแนะนำการลบข้อมูลผู้ใช้สำหรับเว็บแค็ตตาล็อกและระบบแชทอัตโนมัติของร้าน @sapapsupap.store",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-[#FAF8F4] px-4 py-10 text-[#181715] dark:bg-[#111110] dark:text-[#F3EFE8]">
      <div className="mx-auto max-w-2xl rounded-3xl border border-[#E6E0D5] bg-white p-6 shadow-xs sm:p-8 dark:border-[#2B2926] dark:bg-[#171614]">
        <div className="flex items-center gap-3 border-b border-[#EFECE5] pb-4 dark:border-[#2B2926]">
          <img
            src="/logo.jpg"
            alt="สภาพสุภาพ สโตร์"
            className="h-12 w-12 rounded-2xl border border-[#D8C7B8] object-cover"
          />
          <div>
            <h1 className="text-lg font-extrabold sm:text-xl">
              นโยบายความเป็นส่วนตัว (Privacy Policy)
            </h1>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              สภาพสุภาพ สโตร์ (@sapapsupap.store) · อัปเดตล่าสุด 2026
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-5 text-sm leading-relaxed text-stone-700 dark:text-stone-300">
          <section>
            <h2 className="font-bold text-[#181715] dark:text-[#F5F2EB]">
              1. ข้อมูลที่เราใช้งาน (Data We Collect)
            </h2>
            <p className="mt-1">
              เว็บไซต์ <strong>sapapsupap-store.vercel.app</strong> ใช้แสดงแค็ตตาล็อกสินค้ามือสองจากบัญชี
              Instagram <strong>@sapapsupap.store</strong> และเชื่อมต่อ Instagram Messaging API เพื่อส่งสรุปรายการสินค้าที่ลูกค้าเลือกใส่ตะกร้าเข้าสู่ห้องแชท Instagram DM ของลูกค้าและร้านโดยอัตโนมัติเท่านั้น
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs sm:text-sm">
              <li>รายการรหัสสินค้าและลิงก์โพสต์ที่ลูกค้าเลือกไว้ในตะกร้า (เก็บชั่วคราวด้วยรหัสอ้างอิงตะกร้า)</li>
              <li>รหัสผู้ส่งข้อความบน Instagram (IGSID) ที่ได้รับจาก Meta Webhook เพื่อใช้ตอบกลับสรุปรายการสั่งซื้อในห้องแชทเดิมเท่านั้น</li>
              <li>เราไม่มีการเก็บข้อมูลบัตรเครดิต รหัสผ่าน Instagram ของลูกค้า หรือขายข้อมูลให้บุคคลที่สาม</li>
            </ul>
          </section>

          <section>
            <h2 className="font-bold text-[#181715] dark:text-[#F5F2EB]">
              2. วัตถุประสงค์การใช้งานข้อมูล (How We Use Information)
            </h2>
            <p className="mt-1">
              ข้อมูลถูกใช้เฉพาะเพื่อแสดงสินค้าจากร้าน @sapapsupap.store และตอบกลับรายการสั่งซื้อในห้องแชท
              Instagram Direct Message ตามคำร้องขอของลูกค้าเมื่อกดปุ่มสั่งซื้อจากหน้าเว็บไซต์
            </p>
          </section>

          <section id="data-deletion">
            <h2 className="font-bold text-[#181715] dark:text-[#F5F2EB]">
              3. การขอลบข้อมูลผู้ใช้ (User Data Deletion Instructions)
            </h2>
            <p className="mt-1">
              หากลูกค้าต้องการลบข้อมูลรายการตะกร้าหรือประวัติการอ้างอิงแชท สามารถดำเนินการได้ดังนี้:
            </p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs sm:text-sm">
              <li>
                ทักแชท Instagram Direct Message มาที่{" "}
                <a
                  href="https://www.instagram.com/sapapsupap.store/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline"
                >
                  @sapapsupap.store
                </a>{" "}
                พร้อมแจ้งว่า &ldquo;ขอลบข้อมูลตะกร้า/แชท&rdquo;
              </li>
              <li>ทางร้านจะดำเนินการลบข้อมูลอ้างอิงออกจากระบบภายใน 7 วันทำการ</li>
            </ol>
          </section>

          <section>
            <h2 className="font-bold text-[#181715] dark:text-[#F5F2EB]">
              4. ช่องทางติดต่อ (Contact)
            </h2>
            <p className="mt-1">
              ร้านสภาพสุภาพ สโตร์ (PRARAM9 Soi43, Bangkok, Thailand) · Instagram:{" "}
              <a
                href="https://www.instagram.com/sapapsupap.store/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline"
              >
                @sapapsupap.store
              </a>
            </p>
          </section>
        </div>

        <div className="mt-7 border-t border-[#EFECE5] pt-4 dark:border-[#2B2926]">
          <Link
            href="/"
            className="inline-flex items-center rounded-full bg-[#181715] px-4 py-2 text-xs font-bold text-white transition hover:bg-stone-800 dark:bg-[#F3EFE8] dark:text-[#111110]"
          >
            ← กลับไปหน้าร้าน สภาพสุภาพ สโตร์
          </Link>
        </div>
      </div>
    </main>
  );
}
