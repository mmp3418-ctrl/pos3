"use client";

import { Pin, PinOff } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils";

type PinToggleProps = {
  pinned: boolean;
  name: string;
  disabled?: boolean;
  onToggle: () => void;
};

export function PinToggle({ pinned, name, disabled, onToggle }: PinToggleProps) {
  const label = pinned ? "إلغاء التثبيت" : "تثبيت";
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={pinned}
      aria-label={`${label}: ${name}`}
      title={label}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onToggle();
      }}
      className={cn(
        "btn-icon size-10 min-h-10",
        pinned ? "bg-primary text-primary-foreground" : "text-zinc-700",
      )}
    >
      <Icon icon={pinned ? PinOff : Pin} size="sm" />
    </button>
  );
}
