import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "สภาพสุภาพ สโตร์ (SAPAPSUPAP.STORE) — คัดกรองเสื้อและกระเป๋าจาก IG ด้วย AI",
  description:
    "เว็บแค็ตตาล็อกร้าน @sapapsupap.store ดึงข้อมูลจาก Instagram แบบอัตโนมัติ คัดกรองสี ไซส์ ทรง ประเภทเสื้อและกระเป๋าด้วย AI พร้อมลิงก์ทักแชทสั่งซื้อทาง IG ทันที",
  icons: {
    icon: "/logo.jpg",
    apple: "/logo.jpg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@300;400;500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#FAF8F4] text-[#181715] antialiased selection:bg-[#181715] selection:text-[#FAF8F4]">
        {children}
      </body>
    </html>
  );
}
