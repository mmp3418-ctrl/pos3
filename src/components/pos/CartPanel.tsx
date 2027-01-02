"use client";

import { Minus, Plus, ShoppingCart, Trash2, X } from "lucide-react";

import { PaymentActions } from "@/components/pos/PaymentActions";
import { Icon } from "@/components/ui/Icon";
import { formatLyd } from "@/lib/money";
import { lineTotalMinor } from "@/lib/pos/cart-math";
import type { CartItem } from "@/lib/pos/types";

function CartBody({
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
}) {
  const empty = items.length === 0;
  return (
    <>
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
                    className="inline-flex size-10 items-center justify-center rounded-xl border border-line text-ink"
                  >
                    <Icon icon={Minus} />
                  </button>
                  <span className="min-w-6 text-center tabular-nums font-medium">{item.qty}</span>
                  <button
                    type="button"
                    aria-label={`زيادة ${item.name}`}
                    onClick={() => onIncrease(item.product_id)}
                    className="inline-flex size-10 items-center justify-center rounded-xl border border-line text-ink"
                  >
                    <Icon icon={Plus} />
                  </button>
                  <button
                    type="button"
                    aria-label={`حذف ${item.name}`}
                    onClick={() => onRemove(item.product_id)}
                    className="inline-flex size-10 items-center justify-center rounded-xl text-muted hover:text-danger"
                  >
                    <Icon icon={Trash2} />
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
      </div>
    </>
  );
}

type CartHandlers = {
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
};

export function CartPanel(props: CartHandlers) {
  return (
    <aside
      aria-label="السلة"
      className="hidden min-h-0 w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:flex lg:h-full lg:max-w-[28rem] lg:min-w-[22rem]"
    >
      <div className="border-b border-line px-5 py-4">
        <h2 className="text-base font-semibold text-ink">السلة</h2>
      </div>
      <CartBody {...props} />
      <div className="border-t border-line px-5 py-4">
        <PaymentActions
          pending={props.pending}
          empty={props.items.length === 0}
          onCash={props.onCash}
          onCard={props.onCard}
          onBank={props.onBank}
          onSplit={props.onSplit}
          onCancel={props.onCancel}
        />
      </div>
    </aside>
  );
}

export function MobileCartDock({
  open,
  onToggle,
  onClose,
  ...props
}: CartHandlers & {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  return (
    <div className="lg:hidden">
      {open ? (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-black/40"
          aria-label="إغلاق السلة"
          onClick={onClose}
        />
      ) : null}
      {open ? (
        <section
          aria-label="تفاصيل السلة"
          className="fixed inset-x-0 z-40 flex max-h-[55dvh] flex-col overflow-hidden rounded-t-2xl border border-line bg-card"
          style={{ bottom: "calc(15rem + env(safe-area-inset-bottom, 0px))" }}
        >
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <h2 className="text-base font-semibold">السلة</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="inline-flex size-10 items-center justify-center rounded-xl border border-line"
            >
              <Icon icon={X} />
            </button>
          </div>
          <CartBody {...props} />
        </section>
      ) : null}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card px-3 pt-2"
        style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0px))" }}
      >
        <button
          type="button"
          onClick={onToggle}
          className="mb-2 flex min-h-11 w-full items-center justify-between rounded-xl border border-line px-3 text-sm"
        >
          <span className="inline-flex items-center gap-2 tabular-nums">
            <Icon icon={ShoppingCart} />
            السلة · {props.items.length} {props.items.length === 1 ? "صنف" : "أصناف"}
          </span>
          <span className="font-semibold tabular-nums">{formatLyd(props.totalMinor)}</span>
        </button>
        <PaymentActions
          pending={props.pending}
          empty={props.items.length === 0}
          onCash={props.onCash}
          onCard={props.onCard}
          onBank={props.onBank}
          onSplit={props.onSplit}
          onCancel={props.onCancel}
        />
      </div>
    </div>
  );
}
