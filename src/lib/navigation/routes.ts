export const DASHBOARD_ROUTES = [
  "/",
  "/pos",
  "/products",
  "/sales",
  "/customers",
  "/purchases",
  "/expenses",
  "/shifts",
  "/reports",
  "/settings",
  "/settings?tab=devices",
] as const;

export const DASHBOARD_TITLES: Record<string, string> = {
  "/": "لوحة التحكم",
  "/pos": "نقطة البيع",
  "/products": "المنتجات والمخزون",
  "/sales": "المبيعات والمرتجعات",
  "/customers": "العملاء والديون",
  "/purchases": "المشتريات",
  "/expenses": "المصروفات والورديات",
  "/shifts": "الورديات والمصروفات",
  "/reports": "التقارير",
  "/settings": "الإعدادات",
};

const ALIASES: Record<string, string> = {
  "/hardware": "/settings?tab=devices",
  "/devices": "/settings?tab=devices",
};

function trimSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname;
}

/** The route whose permissions and availability apply to `pathname`. */
export function canonicalPath(pathname: string): string {
  const path = trimSlash(pathname);
  if (path === "/shifts" || path.startsWith("/shifts/")) {
    return "/expenses";
  }
  return Object.hasOwn(ALIASES, path) ? ALIASES[path].split("?")[0] : path;
}

export type AppLocation = { pathname: string; search: string };

/** A dashboard location for an in-app link, or null when the link leaves the dashboard. */
export function resolveAppHref(href: string): AppLocation | null {
  if (!href.startsWith("/") || href.startsWith("//")) {
    return null;
  }
  const url = new URL(href, "http://app.invalid");
  const path = trimSlash(url.pathname);
  if (Object.hasOwn(ALIASES, path)) {
    return resolveAppHref(ALIASES[path]);
  }
  return Object.hasOwn(DASHBOARD_TITLES, path) ? { pathname: path, search: url.search } : null;
}
