import {
  ChartNoAxesColumn,
  LayoutGrid,
  Package,
  ReceiptText,
  ScanBarcode,
  Settings2,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import type { UserRole } from "@/types/database";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  adminOnly?: boolean;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "لوحة التحكم", icon: LayoutGrid },
  { href: "/pos", label: "نقطة البيع", icon: ScanBarcode },
  { href: "/products", label: "المنتجات والمخزون", icon: Package },
  { href: "/sales", label: "المبيعات والمرتجعات", icon: ReceiptText },
  { href: "/customers", label: "العملاء والديون", icon: Users },
  { href: "/expenses", label: "المصروفات والورديات", icon: Wallet },
  { href: "/purchases", label: "المشتريات", icon: Truck, adminOnly: true },
  { href: "/reports", label: "التقارير", icon: ChartNoAxesColumn, adminOnly: true },
  { href: "/settings", label: "الإعدادات", icon: Settings2 },
];

export function getNavItemsForRole(role: UserRole): NavItem[] {
  if (role === "admin") {
    return NAV_ITEMS;
  }

  return NAV_ITEMS.filter((item) => !item.adminOnly);
}
