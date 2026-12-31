import { Check, CircleAlert } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils";

export function SettingsSection({
  title,
  description,
  action,
  flush = false,
  className,
  children,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  flush?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("app-panel", className)}>
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 px-5 pt-5 sm:px-6 sm:pt-6",
          flush && "border-b border-zinc-200/80 pb-5",
        )}
      >
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
          {description ? <p className="mt-1 text-sm text-zinc-500">{description}</p> : null}
        </div>
        {action}
      </div>
      <div className={flush ? undefined : "p-5 sm:p-6"}>{children}</div>
    </section>
  );
}

export function SettingsField({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("block space-y-2 text-sm", className)}>
      <span className="block font-medium text-zinc-900">{label}</span>
      {children}
      {hint ? <span className="block text-zinc-500">{hint}</span> : null}
    </label>
  );
}

export function SettingsToggle({
  label,
  icon,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  icon?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2 text-sm text-zinc-900">
      <span className="flex min-w-0 items-center gap-2.5">
        {icon}
        {label}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="app-switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function SettingsFeedback({
  error,
  success,
}: {
  error?: string | null;
  success?: string | null;
}) {
  if (error) {
    return (
      <p role="alert" className="flex min-w-0 items-start gap-2 text-sm font-medium text-zinc-900">
        <Icon icon={CircleAlert} size="sm" className="mt-0.5 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{error}</span>
      </p>
    );
  }

  return success ? (
    <p role="status" className="flex items-start gap-2 text-sm text-zinc-600">
      <Icon icon={Check} size="sm" className="mt-0.5" />
      {success}
    </p>
  ) : null;
}
