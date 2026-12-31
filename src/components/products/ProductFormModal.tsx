"use client";

import { FormEvent, useMemo, useState } from "react";
import { Barcode, Check, Printer } from "lucide-react";

import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { buildCode39Bars } from "@/lib/barcode/code39";
import { formatCurrency } from "@/lib/format";
import { printBarcodeLabel } from "@/lib/hardware/printerManager";
import {
  getCurrencyScale,
  minorToDecimalString,
  parseMoneyInput,
} from "@/lib/money";
import { saveProduct } from "@/lib/data/inventory";
import { generateBarcode } from "@/lib/products/barcode";
import type { CatalogCategory, CatalogProduct, CatalogStore } from "@/lib/products/types";
import { milliToQtyString, parseQtyInput } from "@/lib/qty";
import { createClient } from "@/lib/supabase/client";
import { normalizeBarcodeInput } from "@/lib/format";

type ProductFormModalProps = {
  open: boolean;
  store: CatalogStore;
  categories: CatalogCategory[];
  product: CatalogProduct | null;
  userId: string;
  barcodePrefix: string;
  defaultMinStock: string;
  onClose: () => void;
  onSaved: () => void;
};

type FormState = {
  name: string;
  categoryId: string;
  barcode: string;
  sku: string;
  costPrice: string;
  salePrice: string;
  wholesalePrice: string;
  stockQty: string;
  minStockAlert: string;
  isActive: boolean;
};

function buildInitialState(
  product: CatalogProduct | null,
  scale: number,
  defaultMinStock: string,
  barcodePrefix: string,
): FormState {
  if (!product) {
    return {
      name: "",
      categoryId: "",
      barcode: generateBarcode(barcodePrefix),
      sku: "",
      costPrice: minorToDecimalString(0, scale),
      salePrice: minorToDecimalString(0, scale),
      wholesalePrice: minorToDecimalString(0, scale),
      stockQty: "",
      minStockAlert: defaultMinStock,
      isActive: true,
    };
  }

  return {
    name: product.name,
    categoryId: product.category_id ?? "",
    barcode: product.barcode ?? "",
    sku: product.sku ?? "",
    costPrice: minorToDecimalString(product.cost_price_minor, scale),
    salePrice: minorToDecimalString(product.sale_price_minor, scale),
    wholesalePrice: minorToDecimalString(product.wholesale_price_minor, scale),
    stockQty: milliToQtyString(product.stock_qty_milli),
    minStockAlert: milliToQtyString(product.min_stock_alert_milli),
    isActive: product.is_active,
  };
}

function BarcodeSvg({ value }: { value: string }) {
  const encoded = useMemo(() => buildCode39Bars(value), [value]);

  if (!encoded) {
    return (
      <p dir="ltr" className="text-sm">
        {value}
      </p>
    );
  }

  return (
    <svg
      role="img"
      aria-label={value}
      viewBox={`0 0 ${encoded.width} 40`}
      className="barcode-graphic h-12 w-full"
    >
      {encoded.bars.map((bar, index) => (
        <rect
          key={`${bar.x}-${index}`}
          x={bar.x}
          y={0}
          width={bar.width}
          height={40}
          fill="#000000"
        />
      ))}
    </svg>
  );
}

export function ProductFormModal({
  open,
  store,
  categories,
  product,
  userId,
  barcodePrefix,
  defaultMinStock,
  onClose,
  onSaved,
}: ProductFormModalProps) {
  const scale = getCurrencyScale(store.currency_code, store.locale);
  const initial = useMemo(
    () => buildInitialState(product, scale, defaultMinStock, barcodePrefix),
    [barcodePrefix, defaultMinStock, product, scale],
  );
  const [form, setForm] = useState<FormState>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [labelCopies, setLabelCopies] = useState(1);
  const [printLabel, setPrintLabel] = useState<{
    name: string;
    barcode: string;
    salePriceMinor: number;
    copies: number;
  } | null>(null);

  if (!open) {
    return null;
  }

  async function persist(printAfterSave: boolean) {
    if (pending) {
      return;
    }

    const name = form.name.trim();
    if (!name) {
      setError("أدخل اسم المنتج.");
      return;
    }

    const costMinor = parseMoneyInput(form.costPrice, scale);
    const saleMinor = parseMoneyInput(form.salePrice, scale);
    const wholesaleMinor = parseMoneyInput(form.wholesalePrice, scale);
    const minAlertMilli = parseQtyInput(form.minStockAlert);
    const stockMilli = product
      ? product.stock_qty_milli
      : parseQtyInput(form.stockQty.trim() || "0");

    if (costMinor === null || saleMinor === null || wholesaleMinor === null) {
      setError("أدخل أسعارًا صحيحة دون تجاوز دقة العملة.");
      return;
    }

    if (minAlertMilli === null || stockMilli === null) {
      setError("أدخل كميات صحيحة بحد أقصى ثلاث خانات عشرية.");
      return;
    }

    const barcode = form.barcode.trim()
      ? normalizeBarcodeInput(form.barcode)
      : generateBarcode(barcodePrefix);

    setPending(true);
    setError(null);

    const result = await saveProduct(createClient(), {
      productId: product?.id ?? null,
      userId,
      payload: {
        name,
        category_id: form.categoryId || null,
        barcode,
        // Left out when unchanged so an untouched code is never rewritten.
        ...(normalizeBarcodeInput(form.sku) === normalizeBarcodeInput(product?.sku ?? "") ? {} : { sku: form.sku }),
        cost_price: minorToDecimalString(costMinor, scale),
        sale_price: minorToDecimalString(saleMinor, scale),
        wholesale_price: minorToDecimalString(wholesaleMinor, scale),
        min_stock_alert: milliToQtyString(minAlertMilli),
        is_active: form.isActive,
      },
      openingStock: product ? undefined : milliToQtyString(stockMilli),
    });
    setPending(false);

    if (result.error) {
      setError(result.error);
      if (result.error.includes("تم إنشاء الصنف")) {
        onSaved();
      }
      return;
    }

    onSaved();

    if (printAfterSave) {
      const copies = [1, 2, 5, 10].includes(labelCopies) ? labelCopies : 1;
      setPrintLabel({ name, barcode, salePriceMinor: saleMinor, copies });
      window.setTimeout(() => {
        void (async () => {
          const first = await printBarcodeLabel({
            name,
            barcode,
            priceLabel: formatCurrency(saleMinor, store.currency_code, store.locale),
          });
          if (!first.usedFallback) {
            for (let index = 1; index < copies; index += 1) {
              await printBarcodeLabel({
                name,
                barcode,
                priceLabel: formatCurrency(saleMinor, store.currency_code, store.locale),
              });
            }
          }
          onClose();
        })();
      }, 50);
      return;
    }

    onClose();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await persist(false);
  }

  return (
    <>
      <div className="no-print">
        <Dialog
          title={product ? "تعديل منتج" : "إضافة منتج"}
          open={open}
          onClose={onClose}
        >
          <form className="grid gap-4" onSubmit={handleSubmit} noValidate>
            <label className="space-y-2 text-sm">
              <span className="font-medium">اسم المنتج</span>
              <input
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                className="app-field"
              />
            </label>

            <label className="space-y-2 text-sm">
              <span className="font-medium">التصنيف</span>
              <select
                value={form.categoryId}
                onChange={(event) =>
                  setForm((current) => ({ ...current, categoryId: event.target.value }))
                }
                className="app-field"
              >
                <option value="">بدون تصنيف</option>
                {categories
                  .filter((category) => category.is_active || category.id === form.categoryId)
                  .map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
            </label>

            <label className="space-y-2 text-sm">
              <span className="font-medium">الباركود</span>
              <div className="flex gap-2">
                <input
                  dir="ltr"
                  value={form.barcode}
                  placeholder="يُولَّد تلقائيًا، ويمكن تعديله"
                  onChange={(event) =>
                    setForm((current) => ({ ...current, barcode: event.target.value }))
                  }
                  className="app-field min-w-0 flex-1"
                />
                <button
                  type="button"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      barcode: generateBarcode(barcodePrefix),
                    }))
                  }
                  className="btn-secondary shrink-0"
                >
                  <Icon icon={Barcode} />
                  إعادة التوليد
                </button>
              </div>
            </label>

            <label className="space-y-2 text-sm">
              <span className="font-medium">رمز الصنف (SKU)</span>
              <input
                dir="ltr"
                value={form.sku}
                maxLength={64}
                placeholder="اختياري، مثل ABC-100"
                onChange={(event) => setForm((current) => ({ ...current, sku: event.target.value }))}
                className="app-field"
              />
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-2 text-sm">
                <span className="font-medium">سعر البيع / التجزئة</span>
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={form.salePrice}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, salePrice: event.target.value }))
                  }
                  className="app-field"
                />
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-medium">سعر الجملة</span>
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={form.wholesalePrice}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, wholesalePrice: event.target.value }))
                  }
                  className="app-field"
                />
              </label>
            </div>

            <label className="space-y-2 text-sm">
              <span className="font-medium">سعر التكلفة</span>
              <input
                dir="ltr"
                inputMode="decimal"
                value={form.costPrice}
                onChange={(event) =>
                  setForm((current) => ({ ...current, costPrice: event.target.value }))
                }
                className="app-field"
              />
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-2 text-sm">
                <span className="font-medium">المخزون الافتتاحي (اختياري)</span>
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={form.stockQty}
                  disabled={Boolean(product)}
                  placeholder="0"
                  onChange={(event) =>
                    setForm((current) => ({ ...current, stockQty: event.target.value }))
                  }
                  className="app-field disabled:opacity-60"
                />
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-medium">حد تنبيه المخزون</span>
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={form.minStockAlert}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, minStockAlert: event.target.value }))
                  }
                  className="app-field"
                />
              </label>
            </div>

            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(event) =>
                  setForm((current) => ({ ...current, isActive: event.target.checked }))
                }
              />
              الصنف نشط
            </label>

            {product ? (
              <p className="text-sm text-muted">
                لتغيير الكمية استخدم «تسوية المخزون» من قائمة الأصناف.
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="font-medium">نسخ الملصق</span>
              <div className="segmented" role="group" aria-label="نسخ الملصق">
                {[1, 2, 5, 10].map((count) => (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={labelCopies === count}
                    onClick={() => setLabelCopies(count)}
                    className="tabular-nums font-medium"
                  >
                    {count}
                  </button>
                ))}
              </div>
            </div>

            {error ? (
              <p role="alert" className="text-sm font-medium text-foreground">
                {error}
              </p>
            ) : null}

            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="submit"
                disabled={pending}
                className="btn-primary"
              >
                <Icon icon={Check} />
                {pending ? "جارٍ الحفظ..." : "حفظ المنتج"}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  void persist(true);
                }}
                className="btn-secondary"
              >
                <Icon icon={Printer} />
                حفظ وطباعة الباركود
              </button>
            </div>
          </form>
        </Dialog>
      </div>

      {printLabel ? (
        <div className="barcode-labels-layer hidden print:block">
          {Array.from({ length: printLabel.copies }, (_, index) => (
            <article key={`${printLabel.barcode}-${index}`} className="barcode-label">
              <p className="text-center text-sm font-semibold">{store.store_name}</p>
              <p className="mt-1 text-center text-sm font-bold">{printLabel.name}</p>
              <p className="mt-1 text-center text-sm tabular-nums">
                {formatCurrency(printLabel.salePriceMinor, store.currency_code, store.locale)}
              </p>
              <BarcodeSvg value={printLabel.barcode} />
              <p dir="ltr" className="mt-1 text-center text-sm">
                {printLabel.barcode}
              </p>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
}
