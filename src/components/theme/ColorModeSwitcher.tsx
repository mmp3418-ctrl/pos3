"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { COLOR_MODES, COLOR_MODE_LABELS, type ColorMode } from "@/lib/settings/theme";
import { useAppSync } from "@/providers/AppSyncProvider";

const MODE_ICONS: Record<ColorMode, LucideIcon> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

export function ColorModeSwitcher({ onChange }: { onChange: (mode: ColorMode) => void }) {
  const { colorMode } = useAppSync();

  return (
    <div className="segmented" role="group" aria-label="وضع العرض">
      {COLOR_MODES.map((mode) => (
        <button
          key={mode}
          type="button"
          aria-pressed={colorMode === mode}
          onClick={() => onChange(mode)}
        >
          <Icon icon={MODE_ICONS[mode]} size="sm" />
          {COLOR_MODE_LABELS[mode]}
        </button>
      ))}
    </div>
  );
}

export function ColorModeMenu() {
  const { colorMode, setColorMode } = useAppSync();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="btn-icon"
        aria-label={`وضع العرض: ${COLOR_MODE_LABELS[colorMode]}`}
        aria-expanded={open}
        title="وضع العرض"
        onClick={() => setOpen((current) => !current)}
      >
        <Icon icon={MODE_ICONS[colorMode]} />
      </button>
      {open ? (
        <div
          role="group"
          aria-label="وضع العرض"
          className="app-overlay absolute end-0 top-full z-30 mt-2 w-44 rounded-xl border border-border bg-surface p-1.5"
        >
          {COLOR_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={colorMode === mode}
              onClick={() => {
                void setColorMode(mode);
                setOpen(false);
                triggerRef.current?.focus();
              }}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-start text-sm font-medium text-foreground hover:bg-surface-raised aria-pressed:bg-accent-soft"
            >
              <Icon icon={MODE_ICONS[mode]} size="sm" />
              <span className="flex-1">{COLOR_MODE_LABELS[mode]}</span>
              {colorMode === mode ? <Icon icon={Check} size="sm" className="text-primary" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
