"use client";

import { PackageOpen, Search } from "lucide-react";

import { PinToggle } from "@/components/pos/PinToggle";
import { Icon } from "@/components/ui/Icon";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PosCategory, PosProduct } from "@/lib/pos/types";

type ProductCatalogProps = {
  categories: PosCategory[];
  products: PosProduct[];
  selectedCategoryId: string | "all";
  search: string;
  currency: string;
  locale: string;
  disabled?: boolean;
  barcodeField?: React.ReactNode;
  onCategoryChange: (categoryId: string | "all") => void;
  onSearchChange: (value: string) => void;
  onAddProduct: (product: PosProduct) => void;
  pinnedIds?: ReadonlySet<string>;
  onTogglePin?: (productId: string) => void;
  pinNotice?: string | null;
};

export function ProductCatalog({
  categories,
  products,
  selectedCategoryId,
  search,
  currency,
  locale,
  disabled,
  barcodeField,
  onCategoryChange,
  onSearchChange,
  onAddProduct,
  pinnedIds,
  onTogglePin,
  pinNotice,
}: ProductCatalogProps) {
  const filters = [{ id: "all", name: "الكل" }, ...categories];

  return (
    <section aria-label="الأصناف" className="@container flex min-h-0 min-w-0 flex-col gap-4">
      <div className="grid items-start gap-3 @lg:grid-cols-2">
        {barcodeField}
        <div className="relative">
          <label htmlFor="pos-search" className="sr-only">
            بحث بالاسم أو الباركود
          </label>
          <Icon icon={Search} size="sm" className="field-icon" />
          <input
            id="pos-search"
            value={search}
            disabled={disabled}
            onChange={(event) => onSearchChange(event.target.value)}
            className="app-field min-h-12 ps-10 sm:pe-12"
            placeholder="ابحث بالاسم أو الباركود"
          />
          <kbd className="pointer-events-none absolute end-3.5 top-1/2 hidden -translate-y-1/2 text-xs text-zinc-500 sm:block">
            F3
          </kbd>
        </div>
      </div>

      <div className="-m-1 flex shrink-0 gap-1.5 overflow-x-auto p-1">
        {filters.map((category) => {
          const selected = selectedCategoryId === category.id;
          return (
            <button
              key={category.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onCategoryChange(category.id)}
              className={cn(
                "min-h-10 shrink-0 rounded-xl px-4 text-sm font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-zinc-900/15",
                selected
                  ? "bg-primary text-primary-foreground"
                  : "text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900",
              )}
            >
              {category.name}
            </button>
          );
        })}
      </div>

      {pinNotice ? (
        <p role="status" className="text-sm font-medium text-zinc-900">
          {pinNotice}
        </p>
      ) : null}

      {products.length === 0 ? (
        <div className="app-empty flex flex-1 flex-col items-center justify-center gap-3">
          <Icon icon={PackageOpen} className="text-zinc-400" />
          <p>لا توجد أصناف مطابقة.</p>
        </div>
      ) : (
        <div className="-m-1 grid min-h-0 flex-1 auto-rows-min grid-cols-2 content-start gap-3 overflow-y-auto p-1 @lg:grid-cols-3 @3xl:grid-cols-4">
          {products.map((product) => {
            const outOfStock = product.stock_qty <= 0;

            return (
              <div key={product.id} className="relative min-w-0">
                {onTogglePin ? (
                  <div className="absolute end-2 top-2 z-10">
                    <PinToggle
                      pinned={pinnedIds?.has(product.id) === true}
                      name={product.name}
                      onToggle={() => onTogglePin(product.id)}
                    />
                  </div>
                ) : null}
                <button
                  type="button"
                  disabled={disabled || outOfStock}
                  onClick={() => onAddProduct(product)}
                  className="flex min-h-32 w-full min-w-0 flex-col justify-between gap-4 rounded-2xl border border-zinc-200/80 bg-white p-4 pe-12 text-start shadow-xs transition-[border-color,scale] duration-150 hover:border-zinc-400 focus-visible:ring-2 focus-visible:ring-zinc-900/15 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="block min-w-0">
                    <span className="line-clamp-2 font-medium text-zinc-900">{product.name}</span>
                    {product.barcode ? (
                      <span className="mt-1 block truncate text-xs text-zinc-500">
                        <bdi dir="ltr" className="tabular-nums font-medium">
                          {product.barcode}
                        </bdi>
                      </span>
                    ) : null}
                  </span>
                  <span className="flex w-full flex-wrap items-baseline justify-between gap-x-2">
                    <span className="tabular-nums font-medium text-zinc-900">
                      {formatCurrency(product.sale_price_minor, currency, locale)}
                    </span>
                    <span className="text-xs text-zinc-500">
                      {outOfStock ? (
                        "نفد"
                      ) : (
                        <>
                          متوفر <span className="tabular-nums font-medium">{product.stock_qty}</span>
                        </>
                      )}
                    </span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
