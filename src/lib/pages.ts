export const PAGE_KEYS = [
  "dashboard",
  "pos",
  "products",
  "sales_returns",
  "purchases",
  "expenses",
  "reports",
  "settings",
] as const;

export type PageKey = (typeof PAGE_KEYS)[number];

export const PAGE_LABELS: Record<PageKey, string> = {
  dashboard: "لوحة التحكم",
  pos: "الكاشير",
  products: "المنتجات",
  sales_returns: "المبيعات والمرتجعات",
  purchases: "المشتريات",
  expenses: "المصروفات",
  reports: "التقارير",
  settings: "الإعدادات",
};

export type CafeRole = "admin" | "cashier" | "staff";

export const ROLE_LABELS: Record<CafeRole, string> = {
  admin: "مدير",
  cashier: "كاشير",
  staff: "موظف",
};

export type PagePermissions = Record<PageKey, boolean>;

export function allPermissions(allowed: boolean): PagePermissions {
  return {
    dashboard: allowed,
    pos: allowed,
    products: allowed,
    sales_returns: allowed,
    purchases: allowed,
    expenses: allowed,
    reports: allowed,
    settings: allowed,
  };
}

export function defaultPermissions(role: CafeRole): PagePermissions {
  if (role === "admin") {
    return allPermissions(true);
  }
  if (role === "cashier") {
    return {
      ...allPermissions(false),
      pos: true,
      sales_returns: true,
    };
  }
  return {
    ...allPermissions(false),
    pos: true,
    products: true,
    purchases: true,
    expenses: true,
  };
}

export function normalizePermissions(value: unknown, fallback: PagePermissions): PagePermissions {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const next = { ...fallback };
  for (const key of PAGE_KEYS) {
    if (typeof row[key] === "boolean") {
      next[key] = row[key];
    }
  }
  return next;
}

export function firstAllowedPage(permissions: PagePermissions): PageKey {
  return PAGE_KEYS.find((key) => permissions[key]) ?? "pos";
}

export function searchPlaceholder(page: PageKey): string {
  if (page === "pos" || page === "products") {
    return "بحث عن صنف";
  }
  if (page === "sales_returns" || page === "dashboard") {
    return "بحث في الفواتير";
  }
  if (page === "purchases") {
    return "بحث في المشتريات";
  }
  if (page === "expenses") {
    return "بحث في المصروفات";
  }
  if (page === "settings") {
    return "بحث في المستخدمين";
  }
  return "بحث";
}
