import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "สภาพสุภาพ สโตร์ (SAPAPSUPAP.STORE) — คัดกรองเสื้อ กางเกง และกระเป๋าจาก IG",
  description:
    "เว็บแค็ตตาล็อกร้าน @sapapsupap.store ดึงข้อมูลจาก Instagram แบบอัตโนมัติ คัดกรองสี ไซส์ และประเภทสินค้าด้วย AI พร้อมลิงก์ทักแชทสั่งซื้อทาง IG ทันที",
  icons: {
    icon: "/logo.jpg",
    apple: "/logo.jpg",
  },
};

const themeInitScript = `
(function() {
  try {
    var saved = localStorage.getItem('sapap_theme');
    if (saved === 'dark' || (!saved && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@300;400;500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#FAF8F4] text-[#181715] antialiased selection:bg-[#181715] selection:text-[#FAF8F4] dark:bg-[#111110] dark:text-[#F3EFE8] dark:selection:bg-[#F3EFE8] dark:selection:text-[#111110]">
        {children}
      </body>
    </html>
  );
}
