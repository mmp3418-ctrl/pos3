"use client";

import { FormEvent, useState } from "react";
import { AppLink as Link } from "@/components/layout/AppLink";
import { Menu, Search, Settings2 } from "lucide-react";

import { SignOutButton } from "@/components/layout/sign-out-button";
import { SyncStatusBar } from "@/components/offline/SyncStatusBar";
import { ColorModeMenu } from "@/components/theme/ColorModeSwitcher";
import { Icon } from "@/components/ui/Icon";
import { canAccessPath } from "@/lib/auth/pos-user";
import type { DashboardSession } from "@/lib/auth/session";
import { navigate } from "@/lib/navigation/client";
import { useAppSync } from "@/providers/AppSyncProvider";

type TopbarProps = {
  session: DashboardSession;
  onOpenMenu: () => void;
};

export function Topbar({ session, onOpenMenu }: TopbarProps) {
  const { profile } = useAppSync();
  const [query, setQuery] = useState("");
  const displayName =
    profile.full_name?.trim() ||
    session.profile.full_name?.trim() ||
    profile.username ||
    "";

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = query.trim();
    const href = value ? `/products?q=${encodeURIComponent(value)}` : "/products";
    navigate(href);
  }

  return (
    <header className="app-header no-print sticky top-0 z-20 flex min-h-16 items-center justify-between gap-2 border-b border-zinc-200/80 bg-white/85 px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] backdrop-blur-md sm:gap-4 sm:px-6 lg:px-8">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          className="btn-icon lg:hidden"
          aria-controls="dashboard-nav"
          onClick={onOpenMenu}
        >
          <Icon icon={Menu} />
          <span className="sr-only">فتح القائمة</span>
        </button>
        <form role="search" className="relative min-w-0 flex-1 sm:max-w-sm" onSubmit={handleSearch}>
          <Icon icon={Search} size="sm" className="field-icon" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="ابحث عن صنف أو باركود"
            className="app-field min-h-10 bg-zinc-50 ps-10 shadow-none focus:bg-white"
            aria-label="بحث"
          />
        </form>
      </div>

      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        <SyncStatusBar compact />
        <ColorModeMenu />
        {canAccessPath(profile, "/settings") ? (
          <Link
            href="/settings"
            aria-label="الإعدادات"
            title="الإعدادات"
            className="btn-icon max-sm:hidden"
          >
            <Icon icon={Settings2} />
          </Link>
        ) : null}
        <span className="mx-2 hidden h-5 w-px bg-zinc-200 sm:block" aria-hidden="true" />
        <p className="hidden max-w-36 truncate px-1 text-sm font-medium text-zinc-900 sm:block">
          {displayName}
        </p>
        <SignOutButton />
      </div>
    </header>
  );
}
