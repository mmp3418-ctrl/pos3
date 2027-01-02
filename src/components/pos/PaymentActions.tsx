"use client";

import { Banknote, CreditCard, Landmark, Split, X } from "lucide-react";

import { Icon } from "@/components/ui/Icon";

export function PaymentActions({
  pending,
  empty,
  onCash,
  onCard,
  onBank,
  onSplit,
  onCancel,
}: {
  pending: boolean;
  empty: boolean;
  onCash: () => void;
  onCard: () => void;
  onBank: () => void;
  onSplit: () => void;
  onCancel: () => void;
}) {
  const locked = pending || empty;
  return (
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="إجراءات الكاشير">
      <button
        type="button"
        disabled={locked}
        onClick={onCash}
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        <Icon icon={Banknote} />
        نقداً
      </button>
      <button
        type="button"
        disabled={locked}
        onClick={onCard}
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        <Icon icon={CreditCard} />
        بطاقة
      </button>
      <button
        type="button"
        disabled={locked}
        onClick={onBank}
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        <Icon icon={Landmark} />
        تحويل مصرفي
      </button>
      <button
        type="button"
        disabled={locked}
        onClick={onSplit}
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line px-2 text-sm font-semibold text-ink disabled:opacity-60"
      >
        <Icon icon={Split} />
        تقسيم
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={onCancel}
        className="col-span-2 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line px-2 text-sm font-medium text-ink disabled:opacity-60"
      >
        <Icon icon={X} />
        إلغاء
      </button>
    </div>
  );
}
