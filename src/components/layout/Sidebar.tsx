"use client";

import { AppLink as Link } from "@/components/layout/AppLink";
import { Store, X } from "lucide-react";

import { getNavItemsForRole, type NavItem } from "@/components/layout/nav-items";
import { canAccessPath } from "@/lib/auth/pos-user";
import { canonicalPath } from "@/lib/navigation/routes";
import { Icon } from "@/components/ui/Icon";
import { enabledRoutesOf, isPathEnabled } from "@/lib/settings/enabled-routes";
import { cn } from "@/lib/utils";
import type { StoreBranding } from "@/lib/auth/session";
import { useAppSync } from "@/providers/AppSyncProvider";
import type { UserRole } from "@/types/database";

type SidebarProps = {
  role: UserRole;
  pathname: string;
  store: StoreBranding;
  isMobileOpen: boolean;
  onClose: () => void;
  footer?: React.ReactNode;
};

function StoreMark({ store }: { store: StoreBranding }) {
  if (store.logo_url) {
    return (
      // External store logos are user-configured URLs, so a plain img is used.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={store.logo_url}
        alt={store.store_name}
        width={36}
        height={36}
        className="print-paper size-9 shrink-0 rounded-xl border border-zinc-200/80 bg-white object-contain"
      />
    );
  }

  return (
    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
      <Icon icon={Store} />
    </span>
  );
}

function NavLink({
  item,
  pathname,
  onClose,
}: {
  item: NavItem;
  pathname: string;
  onClose: () => void;
}) {
  const current = canonicalPath(pathname);
  const isActive =
    item.href === "/"
      ? current === "/"
      : current === item.href || current.startsWith(`${item.href}/`);

  return (
    <Link
      href={item.href}
      onClick={onClose}
      className={cn(
        "group flex min-h-11 items-center gap-2.5 rounded-xl px-3 text-sm transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-zinc-900/15 lg:min-h-10",
        isActive
          ? "bg-sidebar-active font-semibold text-sidebar-active-foreground"
          : "font-medium text-sidebar-muted hover:bg-zinc-100/80 hover:text-sidebar-foreground",
      )}
      aria-current={isActive ? "page" : undefined}
    >
      <Icon
        icon={item.icon}
        className={cn(
          "transition-colors duration-150",
          isActive ? "text-primary" : "text-zinc-500 group-hover:text-sidebar-foreground",
        )}
      />
      <span className="truncate">{item.label}</span>
    </Link>
  );
}

export function Sidebar({ role, pathname, store, isMobileOpen, onClose, footer }: SidebarProps) {
  const { storeSettings, profile } = useAppSync();
  const liveStore = {
    store_name: storeSettings.store_name,
    logo_url: storeSettings.logo_url,
    currency_code: storeSettings.currency_code,
  };
  const items = getNavItemsForRole(profile.role || role).filter(
    (item) =>
      isPathEnabled(item.href, enabledRoutesOf(storeSettings.enabled_routes)) &&
      canAccessPath(profile, item.href),
  );
  const mainItems = items.filter((item) => item.href !== "/settings");
  const settingsItem = items.find((item) => item.href === "/settings");
  const branding = liveStore.store_name ? liveStore : store;

  return (
    <>
      <button
        type="button"
        aria-label="إغلاق القائمة"
        className={cn(
          "fixed inset-0 z-30 bg-zinc-900/40 lg:hidden",
          isMobileOpen ? "block" : "hidden",
        )}
        onClick={onClose}
      />

      <aside
        id="dashboard-nav"
        className={cn(
          "no-print fixed inset-y-0 start-0 z-40 flex w-64 max-w-[85vw] shrink-0 flex-col border-e border-zinc-200/80 bg-sidebar pt-[env(safe-area-inset-top)] text-sidebar-foreground transition-transform duration-200 lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:max-w-none lg:translate-x-0",
          isMobileOpen
            ? "translate-x-0"
            : "invisible translate-x-full lg:visible lg:translate-x-0",
        )}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <StoreMark store={branding} />
            <p className="truncate text-sm font-semibold">{branding.store_name}</p>
          </div>
          <button type="button" className="btn-icon lg:hidden" onClick={onClose}>
            <Icon icon={X} />
            <span className="sr-only">إغلاق القائمة</span>
          </button>
        </div>

        <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-4" aria-label="التنقل الرئيسي">
          {mainItems.map((item) => (
            <NavLink key={item.href} item={item} pathname={pathname} onClose={onClose} />
          ))}
          {settingsItem ? (
            <div className="mt-auto pt-4">
              <NavLink item={settingsItem} pathname={pathname} onClose={onClose} />
            </div>
          ) : null}
        </nav>
        {footer ? <div className="border-t border-zinc-200/80 p-3">{footer}</div> : null}
      </aside>
    </>
  );
}
