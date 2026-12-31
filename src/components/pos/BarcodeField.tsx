"use client";

import { FormEvent, useRef } from "react";
import { ScanBarcode } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { normalizeBarcodeInput } from "@/lib/utils";

type BarcodeFieldProps = {
  value: string;
  disabled?: boolean;
  feedback: string | null;
  onChange: (value: string) => void;
  onScan: (normalized: string) => void;
};

export function BarcodeField({
  value,
  disabled,
  feedback,
  onChange,
  onScan,
}: BarcodeFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeBarcodeInput(value);
    if (!normalized) {
      return;
    }

    onScan(normalized);
    onChange("");
    inputRef.current?.focus();
  }

  return (
    <form className="min-w-0" onSubmit={handleSubmit}>
      <label htmlFor="pos-barcode" className="sr-only">
        مسح الباركود
      </label>
      <div className="relative">
        <Icon icon={ScanBarcode} size="sm" className="field-icon" />
        <input
          id="pos-barcode"
          ref={inputRef}
          value={value}
          disabled={disabled}
          autoFocus
          dir="ltr"
          autoComplete="off"
          placeholder="امسح الباركود"
          onChange={(event) => onChange(event.target.value)}
          className="app-field min-h-12 pe-10 sm:ps-12 text-end tabular-nums font-medium"
        />
        <kbd className="pointer-events-none absolute end-3.5 top-1/2 hidden -translate-y-1/2 text-xs text-zinc-500 sm:block">
          F2
        </kbd>
      </div>
      {feedback ? (
        <p role="status" className="mt-2 text-sm font-medium text-zinc-900">
          {feedback}
        </p>
      ) : null}
    </form>
  );
}
