"use client";

import { FormEvent, useState } from "react";
import { ArrowLeftRight, Banknote, Check, CreditCard } from "lucide-react";

import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { formatCurrency } from "@/lib/format";
import { getCurrencyScale, minorToDecimalString, parseMoneyInput } from "@/lib/money";

type SplitBillSheetProps = {
  open: boolean;
  totalMinor: number;
  currency: string;
  locale: string;
  pending: boolean;
  onClose: () => void;
  onConfirm: (parts: {
    cashMinor: number;
    cardMinor: number;
    transferMinor: number;
  }) => void;
};

export function SplitBillSheet({
  open,
  totalMinor,
  currency,
  locale,
  pending,
  onClose,
  onConfirm,
}: SplitBillSheetProps) {
  const scale = getCurrencyScale(currency, locale);
  const [cashInput, setCashInput] = useState("0");
  const [cardInput, setCardInput] = useState("0");
  const [transferInput, setTransferInput] = useState(
    minorToDecimalString(totalMinor, scale),
  );
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return null;
  }

  const cashMinor = parseMoneyInput(cashInput, scale);
  const cardMinor = parseMoneyInput(cardInput, scale);
  const transferMinor = parseMoneyInput(transferInput, scale);
  const allocated =
    cashMinor !== null && cardMinor !== null && transferMinor !== null
      ? cashMinor + cardMinor + transferMinor
      : null;
  const remaining = allocated === null ? null : totalMinor - allocated;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    if (cashMinor === null || cardMinor === null || transferMinor === null) {
      setError("أدخل مبالغ صحيحة دون تجاوز دقة العملة.");
      return;
    }

    if (cashMinor < 0 || cardMinor < 0 || transferMinor < 0) {
      setError("لا يمكن إدخال مبلغ سالب.");
      return;
    }

    const usedMethods = [cashMinor, cardMinor, transferMinor].filter(
      (value) => value > 0,
    ).length;
    if (usedMethods < 2) {
      setError("وزّع المبلغ على طريقتين على الأقل.");
      return;
    }

    if (cashMinor + cardMinor + transferMinor !== totalMinor) {
      setError("مجموع التقسيم يجب أن يساوي إجمالي الفاتورة.");
      return;
    }

    setError(null);
    onConfirm({ cashMinor, cardMinor, transferMinor });
  }

  return (
    <Dialog title="تقسيم الفاتورة" open={open} onClose={onClose}>
      <form className="grid gap-4" onSubmit={handleSubmit} noValidate>
        <p className="flex items-baseline justify-between gap-3 text-zinc-500">
          الإجمالي
          <span className="text-xl font-semibold text-zinc-900 tabular-nums">
            {formatCurrency(totalMinor, currency, locale)}
          </span>
        </p>
        {(
          [
            ["نقداً", cashInput, setCashInput, Banknote],
            ["بطاقة", cardInput, setCardInput, CreditCard],
            ["تحويل", transferInput, setTransferInput, ArrowLeftRight],
          ] as const
        ).map(([label, value, setter, icon]) => (
          <label key={label} className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3 text-sm">
            <span className="flex items-center gap-2.5 font-medium">
              <Icon icon={icon} size="sm" className="text-zinc-500" />
              {label}
            </span>
            <input
              dir="ltr"
              inputMode="decimal"
              value={value}
              disabled={pending}
              onChange={(event) => setter(event.target.value)}
              className="app-field tabular-nums font-medium"
            />
          </label>
        ))}
        <p className="flex justify-between gap-3 border-t border-zinc-200/80 pt-4 text-zinc-500">
          المتبقي
          <span className="text-zinc-900 tabular-nums font-medium">
            {remaining === null
              ? "—"
              : formatCurrency(remaining, currency, locale)}
          </span>
        </p>
        {error ? (
          <p role="alert" className="text-sm font-medium text-foreground">
            {error}
          </p>
        ) : null}
        <button type="submit" disabled={pending} className="btn-primary min-h-12">
          <Icon icon={Check} />
          {pending ? "جارٍ الإتمام..." : "تأكيد التقسيم"}
        </button>
      </form>
    </Dialog>
  );
}
