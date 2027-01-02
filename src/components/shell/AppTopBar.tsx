"use client";

import { Menu, Search } from "lucide-react";

import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { Icon } from "@/components/ui/Icon";
import type { DatePreset } from "@/lib/dates";
import { searchPlaceholder, type PageKey } from "@/lib/pages";

const PRESETS: Array<[DatePreset, string]> = [
  ["today", "اليوم"],
  ["last7", "7 أيام"],
  ["month", "هذا الشهر"],
  ["custom", "مخصص"],
];

export function AppTopBar({
  page,
  search,
  onSearch,
  preset,
  onPreset,
  customFrom,
  customTo,
  onCustomFrom,
  onCustomTo,
  onMenu,
}: {
  page: PageKey;
  search: string;
  onSearch: (value: string) => void;
  preset: DatePreset;
  onPreset: (value: DatePreset) => void;
  customFrom: string;
  customTo: string;
  onCustomFrom: (value: string) => void;
  onCustomTo: (value: string) => void;
  onMenu: () => void;
}) {
  return (
    <header className="max-w-full overflow-x-hidden border-b border-frame-line bg-frame-raised px-3 py-3 sm:px-4">
      <div className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-center lg:gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onMenu}
            aria-label="القائمة"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-frame-line text-white lg:hidden"
          >
            <Icon icon={Menu} size={20} />
          </button>
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">{searchPlaceholder(page)}</span>
            <Icon icon={Search} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder={searchPlaceholder(page)}
              className="min-h-11 w-full rounded-xl border border-frame-line bg-frame ps-10 pe-3 text-sm text-white placeholder:text-zinc-400"
            />
          </label>
          <div className="shrink-0 lg:hidden">
            <ConnectionStatus />
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {PRESETS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={preset === value}
              onClick={() => onPreset(value)}
              className={`min-h-11 shrink-0 rounded-xl px-3 text-sm font-medium ${
                preset === value ? "bg-white text-ink" : "border border-frame-line text-zinc-300 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
          {preset === "custom" ? (
            <div className="flex shrink-0 items-center gap-2">
              <label className="grid gap-0.5 text-[11px] text-zinc-400">
                من
                <input
                  type="date"
                  dir="ltr"
                  value={customFrom}
                  onChange={(event) => onCustomFrom(event.target.value)}
                  className="min-h-11 rounded-xl border border-frame-line bg-frame px-2 text-sm text-white"
                />
              </label>
              <label className="grid gap-0.5 text-[11px] text-zinc-400">
                إلى
                <input
                  type="date"
                  dir="ltr"
                  value={customTo}
                  onChange={(event) => onCustomTo(event.target.value)}
                  className="min-h-11 rounded-xl border border-frame-line bg-frame px-2 text-sm text-white"
                />
              </label>
            </div>
          ) : null}
          <div className="hidden shrink-0 lg:block">
            <ConnectionStatus />
          </div>
        </div>
      </div>
    </header>
  );
}
