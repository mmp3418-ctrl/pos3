"use client";

import { FormEvent, useState } from "react";

import { Dialog } from "@/components/ui/Dialog";
import { adjustStock } from "@/lib/data/inventory";
import type { CatalogProduct } from "@/lib/products/types";
import { formatQty, milliToQtyString, parseQtyInput } from "@/lib/qty";
import { createClient } from "@/lib/supabase/client";

type StockAdjustmentModalProps = {
  open: boolean;
  product: CatalogProduct | null;
  onClose: () => void;
  onSaved: () => void;
};

export function StockAdjustmentModal({
  open,
  product,
  onClose,
  onSaved,
}: StockAdjustmentModalProps) {
  const [movementType, setMovementType] = useState<"adjustment" | "sale_return">(
    "adjustment",
  );
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [qtyInput, setQtyInput] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!open || !product) {
    return null;
  }

  const selectedProduct = product;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    const qtyMilli = parseQtyInput(qtyInput);
    if (qtyMilli === null || qtyMilli <= 0) {
      setError("أدخل كمية أكبر من صفر.");
      return;
    }

    const signedMilli =
      movementType === "sale_return" || direction === "in" ? qtyMilli : -qtyMilli;

    if (selectedProduct.stock_qty_milli + signedMilli < 0) {
      setError("لا يمكن أن يصبح المخزون سالبًا.");
      return;
    }

    if (!note.trim()) {
      setError("أدخل ملاحظة لحركة المخزون.");
      return;
    }

    setPending(true);
    setError(null);

    const { error: rpcError } = await adjustStock(createClient(), {
      p_product_id: selectedProduct.id,
      p_qty_delta: milliToQtyString(signedMilli),
      p_movement_type: movementType,
      p_notes: note.trim(),
    });

    setPending(false);

    if (rpcError) {
      setError(rpcError);
      return;
    }

    onSaved();
    onClose();
  }

  return (
    <Dialog title={`تسوية مخزون: ${product.name}`} open={open} onClose={onClose}>
      <p className="mb-4 text-sm text-muted">
        الرصيد الحالي:{" "}
        <span className="tabular-nums text-foreground">
          {formatQty(product.stock_qty_milli)}
        </span>
      </p>

      <form className="grid gap-4" onSubmit={handleSubmit} noValidate>
        <label className="space-y-2 text-sm">
          <span className="font-medium">نوع الحركة</span>
          <select
            value={movementType}
            onChange={(event) =>
              setMovementType(event.target.value as "adjustment" | "sale_return")
            }
            className="app-field"
          >
            <option value="adjustment">تسوية</option>
            <option value="sale_return">مرتجع</option>
          </select>
        </label>

        {movementType === "adjustment" ? (
          <label className="space-y-2 text-sm">
            <span className="font-medium">الاتجاه</span>
            <select
              value={direction}
              onChange={(event) => setDirection(event.target.value as "in" | "out")}
              className="app-field"
            >
              <option value="in">زيادة</option>
              <option value="out">نقص</option>
            </select>
          </label>
        ) : null}

        <label className="space-y-2 text-sm">
          <span className="font-medium">الكمية</span>
          <input
            dir="ltr"
            inputMode="decimal"
            value={qtyInput}
            onChange={(event) => setQtyInput(event.target.value)}
            className="app-field"
          />
        </label>

        <label className="space-y-2 text-sm">
          <span className="font-medium">الملاحظة</span>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="app-field min-h-24 py-2.5"
          />
        </label>

        {error ? (
          <p role="alert" className="text-sm text-foreground font-medium">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={pending}
          className="btn-primary mt-1"
        >
          {pending ? "جارٍ حفظ الحركة..." : "حفظ الحركة"}
        </button>
      </form>
    </Dialog>
  );
}
