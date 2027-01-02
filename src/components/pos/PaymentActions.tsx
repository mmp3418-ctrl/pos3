"use client";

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
        className="min-h-12 rounded-xl bg-accent px-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        نقداً
      </button>
      <button
        type="button"
        disabled={locked}
        onClick={onCard}
        className="min-h-12 rounded-xl bg-accent px-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        بطاقة
      </button>
      <button
        type="button"
        disabled={locked}
        onClick={onBank}
        className="min-h-12 rounded-xl bg-accent px-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        تحويل مصرفي
      </button>
      <button
        type="button"
        disabled={locked}
        onClick={onSplit}
        className="min-h-12 rounded-xl border border-line px-2 text-sm font-semibold text-ink disabled:opacity-60"
      >
        تقسيم
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={onCancel}
        className="col-span-2 min-h-12 rounded-xl border border-line px-2 text-sm font-medium text-ink disabled:opacity-60"
      >
        إلغاء
      </button>
    </div>
  );
}
