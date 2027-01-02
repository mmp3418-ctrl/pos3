import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";

import { CAFE_ADDRESS, CAFE_NAME } from "@/lib/cafe";

import "./globals.css";

const arabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: CAFE_NAME,
  description: `${CAFE_NAME} — ${CAFE_ADDRESS}`,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" className={arabic.className}>
      <body>{children}</body>
    </html>
  );
}
