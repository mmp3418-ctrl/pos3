"use client";

import { formatLyd } from "@/lib/money";
import { stockTone } from "@/lib/pos/product-fields";
import type { CafeProduct } from "@/lib/pos/types";

function stockClass(stock: number): string {
  const tone = stockTone(stock);
  if (tone === "empty") {
    return "font-semibold tabular-nums text-danger";
  }
  if (tone === "low") {
    return "font-semibold tabular-nums text-warning";
  }
  return "tabular-nums text-ink";
}

export function ProductTable({
  products,
  query,
  loading,
  error,
  pending,
  onQuery,
  onEdit,
  onDelete,
}: {
  products: CafeProduct[];
  query: string;
  loading: boolean;
  error: string | null;
  pending: boolean;
  onQuery: (value: string) => void;
  onEdit: (product: CafeProduct) => void;
  onDelete: (product: CafeProduct) => void;
}) {
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-card">
      <div className="border-b border-line px-5 py-4">
        <h2 className="text-base font-semibold text-ink">قائمة المنتجات</h2>
        <label className="mt-3 grid gap-2 text-sm">
          <span className="sr-only">بحث عن منتج</span>
          <input
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder="بحث باسم المنتج..."
            className="min-h-11 rounded-xl border border-line bg-white px-3 text-ink"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-5 py-3">
        {error ? (
          <p role="alert" className="mb-3 text-sm font-medium text-ink">
            {error}
          </p>
        ) : null}
        {loading && products.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted">جارٍ تحميل المنتجات...</p>
        ) : products.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted">
            {query.trim() ? "لا توجد أصناف مطابقة." : "لا توجد منتجات."}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-zinc-100 md:hidden">
              {products.map((product) => (
                <li key={product.id} className="py-4">
                  <p className="font-medium text-ink">{product.name}</p>
                  <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <dt className="text-muted">السعر</dt>
                      <dd className="tabular-nums">{formatLyd(product.price_minor)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">سعر الجملة</dt>
                      <dd className="tabular-nums">{formatLyd(product.wholesale_price_minor)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">عدد المنتج</dt>
                      <dd className={stockClass(product.stock)}>{product.stock}</dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => onEdit(product)}
                      className="min-h-11 rounded-xl border border-line px-3 text-sm font-medium text-ink disabled:opacity-60"
                    >
                      تعديل
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => onDelete(product)}
                      className="min-h-11 rounded-xl px-3 text-sm font-medium text-danger disabled:opacity-60"
                    >
                      حذف
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <table className="hidden w-full min-w-[40rem] text-sm md:table">
              <thead>
                <tr className="border-b border-line text-start text-muted">
                  <th className="py-2 font-medium">اسم المنتج</th>
                  <th className="py-2 font-medium">السعر</th>
                  <th className="py-2 font-medium">سعر الجملة</th>
                  <th className="py-2 font-medium">عدد المنتج</th>
                  <th className="py-2 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.id} className="border-b border-zinc-100">
                    <td className="py-3 font-medium text-ink">{product.name}</td>
                    <td className="py-3 tabular-nums">{formatLyd(product.price_minor)}</td>
                    <td className="py-3 tabular-nums">{formatLyd(product.wholesale_price_minor)}</td>
                    <td className={`py-3 ${stockClass(product.stock)}`}>{product.stock}</td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => onEdit(product)}
                          className="min-h-11 rounded-xl border border-line px-3 text-sm font-medium text-ink disabled:opacity-60"
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => onDelete(product)}
                          className="min-h-11 rounded-xl px-3 text-sm font-medium text-danger disabled:opacity-60"
                        >
                          حذف
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </section>
  );
}
