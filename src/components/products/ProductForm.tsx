"use client";

import { FormEvent, useEffect, useState } from "react";

import { fromMinor } from "@/lib/money";
import { validateProductForm, type ProductFormErrors } from "@/lib/pos/product-fields";
import type { CafeProduct } from "@/lib/pos/types";

export function ProductForm({
  editing,
  pending,
  onCancel,
  onSave,
}: {
  editing: CafeProduct | null;
  pending: boolean;
  onCancel: () => void;
  onSave: (value: {
    id?: string;
    name: string;
    price_minor: number;
    wholesale_price_minor: number;
    stock: number;
  }) => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [wholesale, setWholesale] = useState("");
  const [stock, setStock] = useState("");
  const [errors, setErrors] = useState<ProductFormErrors>({});

  useEffect(() => {
    if (!editing) {
      setName("");
      setPrice("");
      setWholesale("");
      setStock("");
      setErrors({});
      return;
    }
    setName(editing.name);
    setPrice(fromMinor(editing.price_minor));
    setWholesale(fromMinor(editing.wholesale_price_minor));
    setStock(String(editing.stock));
    setErrors({});
  }, [editing]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }
    const result = validateProductForm({
      name,
      price,
      wholesale_price: wholesale,
      stock,
    });
    setErrors(result.errors);
    if (!result.value) {
      return;
    }
    onSave({
      id: editing?.id,
      ...result.value,
    });
    if (!editing) {
      setName("");
      setPrice("");
      setWholesale("");
      setStock("");
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="rounded-2xl border border-line bg-card p-5"
    >
      <h2 className="text-base font-semibold text-ink">{editing ? "تعديل المنتج" : "إضافة منتج"}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="grid gap-2 text-sm sm:col-span-2">
          <span className="font-medium text-ink">اسم المنتج</span>
          <input
            value={name}
            disabled={pending}
            onChange={(event) => setName(event.target.value)}
            className="min-h-11 rounded-xl border border-line bg-white px-3 text-ink disabled:opacity-60"
          />
          {errors.name ? <span className="text-sm text-danger">{errors.name}</span> : null}
        </label>
        <label className="grid gap-2 text-sm">
          <span className="font-medium text-ink">السعر</span>
          <input
            dir="ltr"
            inputMode="decimal"
            value={price}
            disabled={pending}
            onChange={(event) => setPrice(event.target.value)}
            className="min-h-11 rounded-xl border border-line bg-white px-3 tabular-nums text-ink disabled:opacity-60"
          />
          {errors.price ? <span className="text-sm text-danger">{errors.price}</span> : null}
        </label>
        <label className="grid gap-2 text-sm">
          <span className="font-medium text-ink">سعر الجملة</span>
          <input
            dir="ltr"
            inputMode="decimal"
            value={wholesale}
            disabled={pending}
            onChange={(event) => setWholesale(event.target.value)}
            className="min-h-11 rounded-xl border border-line bg-white px-3 tabular-nums text-ink disabled:opacity-60"
          />
          {errors.wholesale_price ? (
            <span className="text-sm text-danger">{errors.wholesale_price}</span>
          ) : null}
        </label>
        <label className="grid gap-2 text-sm sm:col-span-2">
          <span className="font-medium text-ink">عدد المنتج</span>
          <input
            dir="ltr"
            inputMode="numeric"
            value={stock}
            disabled={pending}
            onChange={(event) => setStock(event.target.value)}
            className="min-h-11 rounded-xl border border-line bg-white px-3 tabular-nums text-ink disabled:opacity-60"
          />
          {errors.stock ? <span className="text-sm text-danger">{errors.stock}</span> : null}
        </label>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={pending}
          className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          {pending ? "جارٍ الحفظ..." : editing ? "حفظ التعديلات" : "إضافة المنتج"}
        </button>
        {editing ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setErrors({});
              onCancel();
            }}
            className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium text-ink disabled:opacity-60"
          >
            إلغاء التعديل
          </button>
        ) : null}
      </div>
    </form>
  );
}
