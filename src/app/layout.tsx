import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";

import { ServiceWorkerRegister } from "@/components/pwa/ServiceWorkerRegister";
import { ThemeHydrator } from "@/components/theme/ThemeHydrator";
import { THEME_BOOT_SCRIPT } from "@/lib/settings/theme";

import "./globals.css";

const ibmPlexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-arabic",
  display: "swap",
});

export const metadata: Metadata = {
  title: "محل احمد لمواد التنظيف",
  description: "نظام نقاط البيع وإدارة المتجر",
  applicationName: "محل احمد لمواد التنظيف",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "محل احمد لمواد التنظيف",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ar"
      dir="rtl"
      data-theme="slate"
      data-mode="light"
      suppressHydrationWarning
      className={`${ibmPlexArabic.variable} ${ibmPlexArabic.className} min-h-dvh antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-background font-sans text-sm text-foreground">
        <ThemeHydrator />
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}
