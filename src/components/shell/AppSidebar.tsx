"use client";

import {
  ChartColumn,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Package,
  ReceiptText,
  Settings,
  ShoppingCart,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { PAGE_LABELS, type PageKey } from "@/lib/pages";
import type { CafeSettings } from "@/lib/settings";

const PAGE_ICONS: Record<PageKey, LucideIcon> = {
  dashboard: LayoutDashboard,
  pos: ShoppingCart,
  products: Package,
  sales_returns: ReceiptText,
  purchases: Truck,
  expenses: Wallet,
  reports: ChartColumn,
  settings: Settings,
};

export function AppSidebar({
  allowed,
  page,
  username,
  settings,
  mobileOpen,
  onClose,
  onPage,
  onPassword,
  onLogout,
}: {
  allowed: PageKey[];
  page: PageKey;
  username: string;
  settings: CafeSettings;
  mobileOpen: boolean;
  onClose: () => void;
  onPage: (key: PageKey) => void;
  onPassword: () => void;
  onLogout: () => void;
}) {
  return (
    <>
      {mobileOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          aria-label="إغلاق القائمة"
          onClick={onClose}
        />
      ) : null}
      <aside
        className={`fixed inset-y-0 start-0 z-40 flex w-[min(240px,100%)] max-w-[100vw] shrink-0 flex-col border-e border-frame-line bg-frame text-zinc-100 transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "translate-x-full lg:translate-x-0"
        }`}
      >
        <div className="border-b border-frame-line px-5 py-5">
          <p className="text-base font-semibold text-white">{settings.business_name}</p>
          <p className="mt-0.5 text-sm text-zinc-400">{settings.address}</p>
        </div>
        <nav aria-label="أقسام المنظومة" className="flex min-h-0 flex-1 flex-col gap-1 overflow-auto px-3 py-4">
          {allowed.map((key) => {
            const active = page === key;
            return (
              <button
                key={key}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  onPage(key);
                  onClose();
                }}
                className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-start text-sm font-medium transition-colors ${
                  active ? "bg-white text-ink" : "text-zinc-300 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Icon icon={PAGE_ICONS[key]} size={20} />
                {PAGE_LABELS[key]}
              </button>
            );
          })}
        </nav>
        <div className="border-t border-frame-line p-3">
          <div className="rounded-2xl border border-frame-line bg-frame-raised px-3 py-3">
            <p className="truncate text-sm font-medium text-white">{username}</p>
            <div className="mt-3 grid gap-2">
              <button
                type="button"
                onClick={onPassword}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-frame-line px-3 text-xs font-medium text-zinc-100 hover:bg-white/5"
              >
                <Icon icon={KeyRound} />
                تغيير كلمة المرور
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-white px-3 text-xs font-semibold text-ink"
              >
                <Icon icon={LogOut} />
                تسجيل الخروج
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
