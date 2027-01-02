"use client";

import { formatLyd } from "@/lib/money";
import { stockTone } from "@/lib/pos/product-fields";
import type { CafeProduct } from "@/lib/pos/types";

function stockClass(stock: number): string {
  const tone = stockTone(stock);
  if (tone === "empty") {
    return "tabular-nums text-danger";
  }
  if (tone === "low") {
    return "tabular-nums text-warning";
  }
  return "tabular-nums text-muted";
}

export function ProductGrid({
  products,
  categories,
  category,
  query,
  loading,
  error,
  onCategory,
  onQuery,
  onAdd,
}: {
  products: CafeProduct[];
  categories: string[];
  category: string;
  query: string;
  loading: boolean;
  error: string | null;
  onCategory: (value: string) => void;
  onQuery: (value: string) => void;
  onAdd: (product: CafeProduct) => void;
}) {
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {["الكل", ...categories].map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={category === name}
            onClick={() => onCategory(name)}
            className={`min-h-11 rounded-full px-4 text-sm font-medium ${
              category === name ? "bg-accent text-white" : "border border-line bg-card text-ink"
            }`}
          >
            {name}
          </button>
        ))}
      </div>
      <label className="grid gap-2 text-sm">
        <span className="sr-only">بحث سريع</span>
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="بحث سريع"
          className="min-h-11 rounded-xl border border-line bg-card px-3 text-ink"
        />
      </label>
      {error ? (
        <p role="alert" className="text-sm font-medium text-ink">
          {error}
        </p>
      ) : null}
      {products.length > 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {products.map((product) => (
              <li key={product.id}>
                <button
                  type="button"
                  onClick={() => onAdd(product)}
                  disabled={product.stock <= 0}
                  className="flex min-h-28 w-full flex-col justify-between rounded-2xl border border-line bg-card p-4 text-start transition-colors duration-150 hover:border-zinc-400 disabled:opacity-55"
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="font-medium text-ink">{product.name}</span>
                    <span aria-label={`المتوفر ${product.stock}`} className={`text-sm ${stockClass(product.stock)}`}>
                      {product.stock}
                    </span>
                  </span>
                  <span className="mt-3 text-sm font-semibold tabular-nums text-ink">{formatLyd(product.price_minor)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : loading ? (
        <p className="py-12 text-center text-sm text-muted">جارٍ تحميل القائمة...</p>
      ) : (
        <p className="py-12 text-center text-sm text-muted">لا توجد أصناف مطابقة.</p>
      )}
    </section>
  );
}
