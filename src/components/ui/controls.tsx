"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Icon } from "@/components/ui/Icon";

export const fieldClass =
  "min-h-11 w-full min-w-0 rounded-xl border border-line bg-white px-3 text-ink disabled:opacity-60 aria-[invalid=true]:border-danger";
const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm disabled:opacity-60";
export const primaryButton = `${button} bg-accent font-semibold text-white`;
export const secondaryButton = `${button} border border-line bg-card font-medium text-ink hover:border-zinc-400`;
export const dangerButton = `${button} font-medium text-danger hover:bg-danger-soft`;
export const iconButton =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-card text-ink hover:border-zinc-400 disabled:opacity-60";

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="grid content-start gap-2 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {error ? <span className="text-danger">{error}</span> : hint ? <span className="text-muted">{hint}</span> : null}
    </label>
  );
}

export function Switch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-1.5 text-sm">
      <span>
        <span className="block font-medium">{label}</span>
        {hint ? <span className="mt-0.5 block text-muted">{hint}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="flex h-6 w-10 shrink-0 items-center rounded-full bg-zinc-300 p-0.5 transition-colors peer-checked:justify-end peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-zinc-700 peer-disabled:opacity-60"
      >
        <span className="size-5 rounded-full bg-white" />
      </span>
    </label>
  );
}

export function Segmented<T extends string | number>({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0 text-sm">
      <legend className="mb-2 font-medium">{label}</legend>
      <div className="flex gap-1 rounded-xl border border-line bg-canvas p-1">
        {options.map(([option, text]) => (
          <label
            key={String(option)}
            className="flex min-h-9 flex-1 cursor-pointer items-center justify-center rounded-lg px-3 font-medium tabular-nums text-muted has-checked:bg-white has-checked:text-ink has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-zinc-700"
          >
            <input
              type="radio"
              name={name}
              checked={value === option}
              onChange={() => onChange(option)}
              className="sr-only"
            />
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ChoiceCards<T extends string>({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: T;
  options: Array<{ value: T; title: string; hint: string; icon: LucideIcon }>;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0 text-sm">
      <legend className="mb-2 font-medium">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex min-h-16 cursor-pointer items-start gap-3 rounded-xl border border-line bg-card p-3 hover:border-zinc-400 has-checked:border-accent has-checked:bg-canvas has-checked:ring-1 has-checked:ring-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-zinc-700"
          >
            <input
              type="radio"
              name={name}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            <Icon icon={option.icon} size={20} className="mt-0.5" />
            <span>
              <span className="block font-semibold">{option.title}</span>
              <span className="mt-0.5 block text-muted">{option.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
