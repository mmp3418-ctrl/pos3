"use client";

import { FormEvent, useMemo, useState } from "react";

import { formatLyd, toMinor } from "@/lib/money";
import { remainingMinor, splitIsSettled } from "@/lib/pos/cart-math";

export function SplitPaymentDialog({
  totalMinor,
  pending,
  onClose,
  onConfirm,
}: {
  totalMinor: number;
  pending: boolean;
  onClose: () => void;
  onConfirm: (parts: { cash: number; card: number; bank: number }) => void;
}) {
  const [cash, setCash] = useState("");
  const [card, setCard] = useState("");
  const [bank, setBank] = useState("");

  const cashMinor = toMinor(cash) ?? -1;
  const cardMinor = toMinor(card) ?? -1;
  const bankMinor = toMinor(bank) ?? -1;
  const validParts = cashMinor >= 0 && cardMinor >= 0 && bankMinor >= 0;
  const remaining = validParts ? remainingMinor(totalMinor, cashMinor, cardMinor, bankMinor) : null;
  const canConfirm = validParts && splitIsSettled(totalMinor, cashMinor, cardMinor, bankMinor);

  const remainingLabel = useMemo(() => {
    if (remaining === null) {
      return "أدخل مبالغ صحيحة.";
    }
    if (remaining === 0) {
      return "المبلغ مكتمل.";
    }
    if (remaining > 0) {
      return `المتبقي: ${formatLyd(remaining)}`;
    }
    return `زيادة: ${formatLyd(-remaining)}`;
  }, [remaining]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canConfirm || pending) {
      return;
    }
    onConfirm({ cash: cashMinor, card: cardMinor, bank: bankMinor });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-4 sm:items-center">
      <button type="button" className="absolute inset-0 cursor-default" aria-label="إغلاق" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="split-title"
        className="relative w-full max-w-md rounded-2xl border border-line bg-card p-6"
      >
        <h2 id="split-title" className="text-lg font-semibold text-ink">
          تقسيم الدفع
        </h2>
        <p className="mt-1 text-sm text-muted">الإجمالي {formatLyd(totalMinor)}</p>
        <form className="mt-5 grid gap-4" onSubmit={handleSubmit} noValidate>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">نقداً</span>
            <input
              dir="ltr"
              inputMode="decimal"
              value={cash}
              onChange={(event) => setCash(event.target.value)}
              className="min-h-11 rounded-xl border border-line bg-white px-3 tabular-nums text-ink"
            />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">بطاقة</span>
            <input
              dir="ltr"
              inputMode="decimal"
              value={card}
              onChange={(event) => setCard(event.target.value)}
              className="min-h-11 rounded-xl border border-line bg-white px-3 tabular-nums text-ink"
            />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">تحويل مصرفي</span>
            <input
              dir="ltr"
              inputMode="decimal"
              value={bank}
              onChange={(event) => setBank(event.target.value)}
              className="min-h-11 rounded-xl border border-line bg-white px-3 tabular-nums text-ink"
            />
          </label>
          <p role="status" className="text-sm font-medium text-ink">
            {remainingLabel}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={!canConfirm || pending}
              className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {pending ? "جارٍ التسجيل..." : "تأكيد التقسيم"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={onClose}
              className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium text-ink disabled:opacity-60"
            >
              إلغاء
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
