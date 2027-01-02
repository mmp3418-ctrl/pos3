"use client";

import { FormEvent, useMemo, useState } from "react";
import { Check } from "lucide-react";

import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { getCurrencyScale, minorToDecimalString, parseMoneyInput } from "@/lib/money";
import { saveProduct } from "@/lib/data/inventory";
import type { CatalogCategory, CatalogProduct, CatalogStore } from "@/lib/products/types";
import { milliToQtyString, parseQtyInput } from "@/lib/qty";
import { createClient } from "@/lib/supabase/client";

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
  salePrice: string;
  wholesalePrice: string;
  stockQty: string;
};

function buildInitialState(product: CatalogProduct | null, scale: number): FormState {
  if (!product) {
    return {
      name: "",
      salePrice: minorToDecimalString(0, scale),
      wholesalePrice: minorToDecimalString(0, scale),
      stockQty: "",
    };
  }

  return {
    name: product.name,
    salePrice: minorToDecimalString(product.sale_price_minor, scale),
    wholesalePrice: minorToDecimalString(product.wholesale_price_minor, scale),
    stockQty: milliToQtyString(product.stock_qty_milli),
  };
}

export function ProductFormModal({
  open,
  store,
  product,
  userId,
  onClose,
  onSaved,
}: ProductFormModalProps) {
  const scale = getCurrencyScale(store.currency_code, store.locale);
  const initial = useMemo(() => buildInitialState(product, scale), [product, scale]);
  const [form, setForm] = useState<FormState>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!open) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    const name = form.name.trim();
    if (!name) {
      setError("أدخل اسم المنتج.");
      return;
    }

    const saleMinor = parseMoneyInput(form.salePrice, scale);
    const wholesaleMinor = parseMoneyInput(form.wholesalePrice, scale);
    const stockMilli = parseQtyInput(form.stockQty.trim() || "0");

    if (saleMinor === null || wholesaleMinor === null) {
      setError("أدخل أسعارًا صحيحة دون تجاوز دقة العملة.");
      return;
    }

    if (stockMilli === null) {
      setError("أدخل كمية مخزون صحيحة.");
      return;
    }

    setPending(true);
    setError(null);

    const result = await saveProduct(createClient(), {
      productId: product?.id ?? null,
      userId,
      payload: {
        name,
        category_id: null,
        barcode: null,
        cost_price: minorToDecimalString(0, scale),
        sale_price: minorToDecimalString(saleMinor, scale),
        wholesale_price: minorToDecimalString(wholesaleMinor, scale),
        min_stock_alert: milliToQtyString(0),
        is_active: true,
        stock_qty: milliToQtyString(stockMilli),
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
    onClose();
  }

  return (
    <Dialog title={product ? "تعديل منتج" : "إضافة منتج"} open={open} onClose={onClose}>
      <form className="grid gap-4" onSubmit={handleSubmit} noValidate>
        <label className="space-y-2 text-sm">
          <span className="font-medium">اسم المنتج</span>
          <input
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            className="app-field"
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-2 text-sm">
            <span className="font-medium">سعر البيع</span>
            <input
              dir="ltr"
              inputMode="decimal"
              value={form.salePrice}
              onChange={(event) => setForm((current) => ({ ...current, salePrice: event.target.value }))}
              className="app-field"
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium">سعر الجملة</span>
            <input
              dir="ltr"
              inputMode="decimal"
              value={form.wholesalePrice}
              onChange={(event) => setForm((current) => ({ ...current, wholesalePrice: event.target.value }))}
              className="app-field"
            />
          </label>
        </div>

        <label className="space-y-2 text-sm">
          <span className="font-medium">المخزون</span>
          <input
            dir="ltr"
            inputMode="decimal"
            value={form.stockQty}
            placeholder="0"
            onChange={(event) => setForm((current) => ({ ...current, stockQty: event.target.value }))}
            className="app-field"
          />
        </label>

        {error ? (
          <p role="alert" className="text-sm font-medium text-foreground">
            {error}
          </p>
        ) : null}

        <button type="submit" disabled={pending} className="btn-primary">
          <Icon icon={Check} />
          {pending ? "جارٍ الحفظ..." : "حفظ المنتج"}
        </button>
      </form>
    </Dialog>
  );
}
