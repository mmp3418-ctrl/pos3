"use client";

import {
  ArrowLeftRight,
  Banknote,
  CircleAlert,
  CreditCard,
  Minus,
  Pause,
  Plus,
  ShoppingBag,
  Split,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { formatCurrency } from "@/lib/format";
import { lineTotalMinor } from "@/lib/pos/cart-math";
import type { DiscountMode } from "@/lib/pos/discount";
import type { CartItem, HeldCart } from "@/lib/pos/types";
import { formatTaxPercent } from "@/lib/pricing";
import type { PaymentMethod } from "@/types/database";

type QuickMethod = Extract<PaymentMethod, "cash" | "card" | "transfer">;

type CartPanelProps = {
  items: CartItem[];
  heldCarts: HeldCart[];
  customers: Array<{ id: string; name: string; phone: string | null; balance_minor: number }>;
  selectedCustomerId: string;
  discountInput: string;
  discountMode: DiscountMode;
  subtotalMinor: number;
  discountMinor: number;
  roundingMinor?: number;
  taxRate?: number;
  taxMinor?: number;
  totalMinor: number;
  currency: string;
  locale: string;
  disabled?: boolean;
  checkoutPending: boolean;
  error: string | null;
  priceWarning: string | null;
  onIncrease: (productId: string) => void;
  onDecrease: (productId: string) => void;
  onRemove: (productId: string) => void;
  onDiscountChange: (value: string) => void;
  onDiscountModeChange: (mode: DiscountMode) => void;
  onCustomerChange: (customerId: string) => void;
  onHold: () => void;
  onResume: (cartId: string) => void;
  onPay: (method: QuickMethod) => void;
  onSplit: () => void;
  onCancel: () => void;
  onClose?: () => void;
};

const PAYMENT_KEYS: Array<{ method: QuickMethod; label: string; icon: LucideIcon }> = [
  { method: "cash", label: "نقداً", icon: Banknote },
  { method: "card", label: "بطاقة", icon: CreditCard },
  { method: "transfer", label: "تحويل", icon: ArrowLeftRight },
];

const STEP_BUTTON =
  "inline-flex size-10 items-center justify-center rounded-xl text-zinc-600 transition-colors duration-150 hover:bg-zinc-200/70 hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900/15 disabled:cursor-not-allowed disabled:opacity-40";

export function CartPanel({
  items,
  heldCarts,
  customers,
  selectedCustomerId,
  discountInput,
  discountMode,
  subtotalMinor,
  discountMinor,
  roundingMinor = 0,
  taxRate = 0,
  taxMinor = 0,
  totalMinor,
  currency,
  locale,
  disabled,
  checkoutPending,
  error,
  priceWarning,
  onIncrease,
  onDecrease,
  onRemove,
  onDiscountChange,
  onDiscountModeChange,
  onCustomerChange,
  onHold,
  onResume,
  onPay,
  onSplit,
  onCancel,
  onClose,
}: CartPanelProps) {
  const actionsDisabled = Boolean(disabled) || checkoutPending;
  const checkoutLocked = actionsDisabled || items.length === 0;
  const money = (minor: number) => formatCurrency(minor, currency, locale);

  return (
    <aside
      aria-label="السلة"
      className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-clip bg-white text-sm text-zinc-900 lg:rounded-2xl lg:border lg:border-zinc-200/80 lg:shadow-xs"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-zinc-200/80 px-5 py-3 [@media(max-height:820px)]:py-2">
        <div className="flex items-center gap-1">
          {onClose ? (
            <button type="button" onClick={onClose} aria-label="إغلاق السلة" className="btn-icon -ms-2.5">
              <Icon icon={X} />
            </button>
          ) : null}
          <h2 className="text-base font-semibold">السلة</h2>
          {items.length > 0 ? (
            <span className="ms-1 text-zinc-500 tabular-nums font-medium">{items.length}</span>
          ) : null}
        </div>
        <div className="-me-2 flex min-w-0 flex-1 items-center justify-end">
          <label className="sr-only" htmlFor="pos-customer">
            العميل (اختياري للدين)
          </label>
          <select
            id="pos-customer"
            value={selectedCustomerId}
            disabled={actionsDisabled}
            onChange={(event) => onCustomerChange(event.target.value)}
            className="app-field max-w-48 py-1 text-sm"
          >
            <option value="">بدون عميل</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="min-h-44 flex-1 overflow-y-auto px-5">
        {items.length === 0 ? (
          <div className="flex h-full min-h-44 flex-col items-center justify-center gap-3 py-8 text-center">
            <Icon icon={ShoppingBag} className="text-zinc-400" />
            <div>
              <p className="font-medium text-zinc-900">السلة فارغة</p>
              <p className="mt-0.5 text-zinc-500">امسح باركودًا أو اختر صنفًا للبدء.</p>
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {items.map((item) => (
              <li
                key={item.product_id}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2.5 py-4 @lg:grid-cols-[minmax(0,1fr)_auto_6.5rem_auto]"
              >
                <div className="col-span-2 min-w-0 @lg:col-span-1">
                  <p className="truncate font-medium" title={item.name}>
                    {item.name}
                  </p>
                  <p className="text-zinc-500 tabular-nums font-medium">
                    {money(item.unit_price_minor)}
                  </p>
                </div>
                <div className="flex w-fit items-center rounded-xl bg-zinc-100">
                  <button
                    type="button"
                    disabled={actionsDisabled}
                    onClick={() => onDecrease(item.product_id)}
                    aria-label={`إنقاص كمية ${item.name}`}
                    className={STEP_BUTTON}
                  >
                    <Icon icon={Minus} size="sm" />
                  </button>
                  <span className="min-w-8 text-center tabular-nums font-medium">{item.qty}</span>
                  <button
                    type="button"
                    disabled={actionsDisabled}
                    onClick={() => onIncrease(item.product_id)}
                    aria-label={`زيادة كمية ${item.name}`}
                    className={STEP_BUTTON}
                  >
                    <Icon icon={Plus} size="sm" />
                  </button>
                </div>
                <p className="col-span-2 text-end whitespace-nowrap tabular-nums font-medium @lg:col-span-1">
                  {money(lineTotalMinor(item.unit_price_minor, item.qty))}
                </p>
                <button
                  type="button"
                  disabled={actionsDisabled}
                  onClick={() => onRemove(item.product_id)}
                  aria-label={`حذف ${item.name}`}
                  title="حذف"
                  className={`${STEP_BUTTON} col-start-3 row-start-1 -me-2.5 @lg:col-start-auto @lg:row-start-auto`}
                >
                  <Icon icon={Trash2} size="sm" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {heldCarts.length > 0 ? (
        <div className="flex shrink-0 items-center gap-3 border-t border-zinc-200/80 px-5 py-2.5">
          <p className="shrink-0 text-zinc-500">معلّقة</p>
          <div className="flex min-w-0 gap-2 overflow-x-auto p-0.5">
            {heldCarts.map((cart, index) => (
              <button
                key={cart.id}
                type="button"
                disabled={actionsDisabled}
                onClick={() => onResume(cart.id)}
                className="btn-secondary btn-row shrink-0"
              >
                <span className="tabular-nums font-medium">سلة {index + 1}</span>
                <span className="text-zinc-500 tabular-nums font-medium">
                  {cart.items.length} أصناف
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="shrink-0 space-y-4 border-t border-zinc-200/80 p-5 [@media(max-height:820px)]:space-y-3 [@media(max-height:820px)]:py-4">
        <div className="flex items-center gap-2.5">
          <span className="me-auto text-zinc-500">الخصم</span>
          <div className="segmented shrink-0 flex-nowrap" role="group" aria-label="نوع الخصم" title="F6">
            <button
              type="button"
              disabled={actionsDisabled}
              aria-pressed={discountMode === "percent"}
              aria-label="خصم بنسبة مئوية"
              onClick={() => onDiscountModeChange("percent")}
            >
              %
            </button>
            <button
              type="button"
              disabled={actionsDisabled}
              aria-pressed={discountMode === "amount"}
              aria-label="خصم بمبلغ ثابت"
              onClick={() => onDiscountModeChange("amount")}
            >
              {currency}
            </button>
          </div>
          <input
            dir="ltr"
            inputMode="decimal"
            value={discountInput}
            disabled={actionsDisabled}
            aria-label={discountMode === "percent" ? "نسبة الخصم" : "مبلغ الخصم"}
            onChange={(event) => onDiscountChange(event.target.value)}
            className="app-field w-32 tabular-nums font-medium"
          />
        </div>

        <dl className="space-y-1.5">
          <div className="flex justify-between gap-3">
            <dt className="text-zinc-500">المجموع الفرعي</dt>
            <dd className="tabular-nums font-medium">{money(subtotalMinor)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-zinc-500">قيمة الخصم</dt>
            <dd className="tabular-nums font-medium">{money(discountMinor)}</dd>
          </div>
          {roundingMinor !== 0 ? (
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-500">التقريب</dt>
              <dd className="tabular-nums font-medium">{money(roundingMinor)}</dd>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between gap-3 pt-1.5">
            <dt className="text-base font-semibold">الإجمالي</dt>
            <dd className="text-2xl font-semibold tracking-tight tabular-nums">{money(totalMinor)}</dd>
          </div>
          {taxRate > 0 ? (
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-500">
                شامل ضريبة <bdi dir="ltr">{formatTaxPercent(taxRate)}%</bdi>
              </dt>
              <dd className="tabular-nums font-medium">{money(taxMinor)}</dd>
            </div>
          ) : null}
        </dl>

        {priceWarning ? (
          <p role="status" className="flex items-start gap-2 text-zinc-600">
            <Icon icon={CircleAlert} size="sm" className="mt-0.5" />
            {priceWarning}
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="flex items-start gap-2 font-medium">
            <Icon icon={CircleAlert} size="sm" className="mt-0.5" />
            {error}
          </p>
        ) : null}

        {heldCarts.length > 0 ? (
          <ul className="space-y-1 rounded-xl border border-zinc-200/80 p-2 text-sm">
            {heldCarts.map((cart) => (
              <li key={cart.id}>
                <button type="button" className="btn-ghost w-full justify-between px-2" onClick={() => onResume(cart.id)}>
                  <span>فاتورة معلّقة</span>
                  <span className="tabular-nums text-zinc-500">{cart.items.length}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="grid grid-cols-3 gap-2" role="group" aria-label="إجراءات نقطة البيع">
          {PAYMENT_KEYS.map(({ method, label, icon }) => (
            <button
              key={method}
              type="button"
              disabled={checkoutLocked}
              onClick={() => onPay(method)}
              aria-label={`دفع ${label}`}
              className="btn-primary min-h-12 px-2 active:scale-[0.98]"
            >
              <Icon icon={icon} />
              {label}
            </button>
          ))}
          <button
            type="button"
            disabled={checkoutLocked}
            onClick={onSplit}
            className="btn-secondary min-h-12 px-2 active:scale-[0.98]"
          >
            <Icon icon={Split} />
            تقسيم
          </button>
          <button
            type="button"
            disabled={checkoutLocked}
            onClick={onCancel}
            title="إلغاء الفاتورة (F4)"
            aria-label="إلغاء الفاتورة"
            className="btn-ghost min-h-12 px-2 active:scale-[0.98]"
          >
            <Icon icon={X} />
            إلغاء
          </button>
          <button
            type="button"
            disabled={checkoutLocked}
            onClick={onHold}
            className="btn-secondary min-h-12 px-2 active:scale-[0.98]"
          >
            <Icon icon={Pause} />
            تعليق الفاتورة
          </button>
        </div>
      </div>
    </aside>
  );
}
