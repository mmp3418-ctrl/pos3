export const PAGE_KEYS = [
  "pos",
  "products",
  "sales_returns",
  "purchases",
  "reports",
  "expenses",
  "settings",
] as const;

export type PageKey = (typeof PAGE_KEYS)[number];

export const PAGE_LABELS: Record<PageKey, string> = {
  pos: "الكاشير",
  products: "المنتجات",
  sales_returns: "المبيعات والمرتجعات",
  purchases: "المشتريات",
  reports: "التقارير",
  expenses: "المصروفات",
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
    pos: allowed,
    products: allowed,
    sales_returns: allowed,
    purchases: allowed,
    reports: allowed,
    expenses: allowed,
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
