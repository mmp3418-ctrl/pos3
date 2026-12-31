import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "منظومة المتجر",
    short_name: "المنظومة",
    description: "نظام نقاط البيع وإدارة المتجر",
    lang: "ar",
    dir: "rtl",
    start_url: "/pos",
    scope: "/",
    display: "standalone",
    background_color: "#f3f4f6",
    theme_color: "#1c1f26",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
