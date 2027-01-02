"use client";

import { formatLyd } from "@/lib/money";
import { lineTotalMinor } from "@/lib/pos/cart-math";
import type { CartItem } from "@/lib/pos/types";

export function CartPanel({
  items,
  discountInput,
  subtotalMinor,
  discountMinor,
  totalMinor,
  pending,
  onDiscount,
  onIncrease,
  onDecrease,
  onRemove,
  onCash,
  onCard,
  onBank,
  onSplit,
  onCancel,
}: {
  items: CartItem[];
  discountInput: string;
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  pending: boolean;
  onDiscount: (value: string) => void;
  onIncrease: (productId: string) => void;
  onDecrease: (productId: string) => void;
  onRemove: (productId: string) => void;
  onCash: () => void;
  onCard: () => void;
  onBank: () => void;
  onSplit: () => void;
  onCancel: () => void;
}) {
  const empty = items.length === 0;
  const locked = pending || empty;

  return (
    <aside
      aria-label="السلة"
      className="flex min-h-[22rem] w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:h-full lg:max-w-[28rem] lg:min-w-[22rem]"
    >
      <div className="border-b border-line px-5 py-4">
        <h2 className="text-base font-semibold text-ink">السلة</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
        {empty ? (
          <p className="py-10 text-center text-sm text-muted">السلة فارغة.</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {items.map((item) => (
              <li key={item.product_id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{item.name}</p>
                  <p className="mt-1 text-sm tabular-nums text-muted">{formatLyd(lineTotalMinor(item))}</p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`إنقاص ${item.name}`}
                    onClick={() => onDecrease(item.product_id)}
                    className="inline-flex size-10 items-center justify-center rounded-xl border border-line text-lg text-ink"
                  >
                    −
                  </button>
                  <span className="min-w-6 text-center tabular-nums font-medium">{item.qty}</span>
                  <button
                    type="button"
                    aria-label={`زيادة ${item.name}`}
                    onClick={() => onIncrease(item.product_id)}
                    className="inline-flex size-10 items-center justify-center rounded-xl border border-line text-lg text-ink"
                  >
                    +
                  </button>
                  <button
                    type="button"
                    aria-label={`حذف ${item.name}`}
                    onClick={() => onRemove(item.product_id)}
                    className="inline-flex size-10 items-center justify-center rounded-xl text-sm text-muted hover:text-ink"
                  >
                    حذف
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-3 border-t border-line px-5 py-4">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted">خصم</span>
          <input
            dir="ltr"
            inputMode="decimal"
            value={discountInput}
            disabled={pending}
            onChange={(event) => onDiscount(event.target.value)}
            className="min-h-11 w-32 rounded-xl border border-line px-3 tabular-nums text-ink disabled:opacity-60"
          />
        </label>
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">المجموع الفرعي</dt>
            <dd className="tabular-nums font-medium">{formatLyd(subtotalMinor)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">الخصم</dt>
            <dd className="tabular-nums font-medium">{formatLyd(discountMinor)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 pt-1">
            <dt className="text-base font-semibold">الإجمالي</dt>
            <dd className="text-2xl font-semibold tabular-nums">{formatLyd(totalMinor)}</dd>
          </div>
        </dl>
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
      </div>
    </aside>
  );
}
