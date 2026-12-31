"use client";

import { FormEvent, useMemo, useState } from "react";

import { Dialog } from "@/components/ui/Dialog";
import { refundSale } from "@/lib/data/sales";
import { formatCurrency } from "@/lib/format";
import {
  allocateRefundDiscount,
  isRefundQtyValid,
  refundLineTotalMinor,
} from "@/lib/sales/refund-math";
import type { SaleDetails, SalesStore } from "@/lib/sales/types";
import { formatQty, milliToQtyString, parseQtyInput } from "@/lib/qty";
import { createClient } from "@/lib/supabase/client";

type RefundModalProps = {
  open: boolean;
  details: SaleDetails | null;
  store: SalesStore;
  onClose: () => void;
  onRefunded: () => void;
};

export function RefundModal({
  open,
  details,
  store,
  onClose,
  onRefunded,
}: RefundModalProps) {
  const [qtyByItem, setQtyByItem] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const refundableItems = useMemo(
    () => details?.items.filter((item) => item.remaining_qty_milli > 0) ?? [],
    [details],
  );

  const estimate = useMemo(() => {
    if (!details) {
      return { subtotalMinor: 0, discountMinor: 0, totalMinor: 0 };
    }

    let subtotalMinor = 0;
    for (const item of refundableItems) {
      const raw = qtyByItem[item.id]?.trim() ?? "";
      if (!raw) {
        continue;
      }

      const qtyMilli = parseQtyInput(raw);
      if (qtyMilli === null || !isRefundQtyValid(qtyMilli, item.remaining_qty_milli)) {
        continue;
      }

      subtotalMinor += refundLineTotalMinor(item.unit_price_minor, qtyMilli);
    }

    const discountMinor = allocateRefundDiscount(
      details.sale.subtotal_minor,
      details.sale.discount_minor,
      subtotalMinor,
    );

    return {
      subtotalMinor,
      discountMinor,
      totalMinor: Math.max(0, subtotalMinor - discountMinor),
    };
  }, [details, qtyByItem, refundableItems]);

  if (!open || !details) {
    return null;
  }

  function fillRemaining() {
    const next: Record<string, string> = {};
    for (const item of refundableItems) {
      next[item.id] = milliToQtyString(item.remaining_qty_milli);
    }
    setQtyByItem(next);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !details) {
      return;
    }

    const payload: Array<{ sale_item_id: string; qty: string }> = [];

    for (const item of refundableItems) {
      const raw = qtyByItem[item.id]?.trim() ?? "";
      if (!raw) {
        continue;
      }

      const qtyMilli = parseQtyInput(raw);
      if (qtyMilli === null || !isRefundQtyValid(qtyMilli, item.remaining_qty_milli)) {
        setError(`كمية المرتجع غير صالحة للصنف: ${item.name}`);
        return;
      }

      payload.push({
        sale_item_id: item.id,
        qty: milliToQtyString(qtyMilli),
      });
    }

    if (payload.length === 0) {
      setError("حدد كمية مرتجع لصنف واحد على الأقل.");
      return;
    }

    setPending(true);
    setError(null);

    const { error: rpcError } = await refundSale(createClient(), {
      p_sale_id: details.sale.id,
      p_items: payload,
      p_notes: notes.trim() || null,
    });

    setPending(false);

    if (rpcError) {
      setError(rpcError);
      return;
    }

    onRefunded();
    onClose();
  }

  return (
    <Dialog
      title={`مرتجع ${details.sale.invoice_number}`}
      open={open}
      onClose={pending ? () => undefined : onClose}
      wide
    >
      {refundableItems.length === 0 ? (
        <p className="text-sm text-muted">لا توجد كميات متبقية قابلة للإرجاع على هذه الفاتورة.</p>
      ) : (
        <form className="space-y-4" onSubmit={handleSubmit} noValidate>
          <p className="text-sm text-muted">
            أدخل كمية الإرجاع لكل صنف، أو أرجع المتبقي بالكامل. المخزون يُعاد بعد التأكيد.
          </p>

          <div className="space-y-3">
            {refundableItems.map((item) => (
              <label
                key={item.id}
                className="grid gap-2 rounded-md border border-border bg-surface-raised p-3 text-sm sm:grid-cols-[1fr_8rem]"
              >
                <span>
                  <span className="block font-medium">{item.name}</span>
                  <span className="text-muted">
                    المتبقي للإرجاع: {formatQty(item.remaining_qty_milli)} ·{" "}
                    {formatCurrency(
                      item.unit_price_minor,
                      store.currency_code,
                      store.locale,
                    )}
                  </span>
                </span>
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={qtyByItem[item.id] ?? ""}
                  placeholder="0"
                  aria-label={`كمية مرتجع ${item.name}`}
                  onChange={(event) =>
                    setQtyByItem((current) => ({
                      ...current,
                      [item.id]: event.target.value,
                    }))
                  }
                  className="app-field"
                />
              </label>
            ))}
          </div>

          <label className="block space-y-2 text-sm">
            <span className="font-medium">ملاحظة المرتجع</span>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="سبب المرتجع إن وجد"
              className="min-h-20 w-full rounded-md border border-border bg-background px-3 py-2"
            />
          </label>

          <dl className="grid gap-2 rounded-md border border-border bg-surface-raised p-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted">المجموع الفرعي</dt>
              <dd className="tabular-nums">
                {formatCurrency(
                  estimate.subtotalMinor,
                  store.currency_code,
                  store.locale,
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted">الخصم الموزّع</dt>
              <dd className="tabular-nums">
                {formatCurrency(
                  estimate.discountMinor,
                  store.currency_code,
                  store.locale,
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted">قيمة المرتجع التقديرية</dt>
              <dd className="tabular-nums">
                {formatCurrency(
                  estimate.totalMinor,
                  store.currency_code,
                  store.locale,
                )}
              </dd>
            </div>
          </dl>

          {error ? (
            <p role="alert" className="text-sm text-foreground font-medium">
              {error}
            </p>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={fillRemaining}
              disabled={pending}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-border px-4 text-sm font-medium disabled:opacity-60"
            >
              إرجاع المتبقي بالكامل
            </button>
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60"
            >
              {pending ? "جارٍ تنفيذ المرتجع..." : "تأكيد المرتجع"}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
