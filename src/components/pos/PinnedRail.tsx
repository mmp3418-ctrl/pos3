"use client";

import { Pin, Settings2 } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { formatCurrency } from "@/lib/format";
import { PINNED_LIMIT, type PinnedRef } from "@/lib/pos/pinned-items";
import type { PosProduct } from "@/lib/pos/types";
import { cn } from "@/lib/utils";

type PinnedRailProps = {
  items: PinnedRef[];
  products: PosProduct[];
  currency: string;
  locale: string;
  lowStockThreshold: number;
  disabled?: boolean;
  onAdd: (product: PosProduct) => void;
  onEdit: () => void;
};

export function PinnedRail({
  items,
  products,
  currency,
  locale,
  lowStockThreshold,
  disabled,
  onAdd,
  onEdit,
}: PinnedRailProps) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const rows = items
    .map((item) => ({ item, product: byId.get(item.product_id) }))
    .filter((row): row is { item: PinnedRef; product: PosProduct } => Boolean(row.product));

  return (
    <aside
      aria-label="الأصناف المثبتة"
      className="flex min-w-0 shrink-0 flex-col gap-2 lg:w-[8.5rem]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium text-zinc-900">
          <Icon icon={Pin} size="sm" />
          مثبتة
        </p>
        <button type="button" onClick={onEdit} className="btn-ghost min-h-10 px-2 text-sm">
          <Icon icon={Settings2} size="sm" />
          تعديل المثبتات
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-zinc-300 px-3 py-4 text-sm text-zinc-600">
          ثبّت حتى {PINNED_LIMIT} أصناف للوصول السريع.
        </p>
      ) : (
        <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden">
          {rows.map(({ product }) => {
            const outOfStock = product.stock_qty <= 0;
            const lowStock = !outOfStock && product.stock_qty <= lowStockThreshold;
            return (
              <li key={product.id} className="w-[8.5rem] shrink-0 lg:w-full">
                <button
                  type="button"
                  disabled={disabled || outOfStock}
                  onClick={() => onAdd(product)}
                  className={cn(
                    "flex min-h-20 w-full flex-col justify-between gap-2 rounded-2xl border border-zinc-200/80 bg-white p-2.5 text-start shadow-xs transition-[border-color] duration-150 hover:border-zinc-400 focus-visible:ring-2 focus-visible:ring-zinc-900/15 disabled:cursor-not-allowed disabled:opacity-50",
                  )}
                >
                  <span className="line-clamp-2 text-sm font-medium text-zinc-900">{product.name}</span>
                  <span className="flex w-full items-end justify-between gap-1">
                    <span className="tabular-nums text-xs font-medium text-zinc-900">
                      {formatCurrency(product.sale_price_minor, currency, locale)}
                    </span>
                    <span
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
                        outOfStock
                          ? "bg-zinc-200 text-zinc-900"
                          : lowStock
                            ? "bg-amber-100 text-zinc-900"
                            : "bg-zinc-100 text-zinc-800",
                      )}
                    >
                      {outOfStock ? "نفد" : lowStock ? `منخفض ${product.stock_qty}` : product.stock_qty}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
