"use client";

import { useCallback, useState } from "react";

import { RefundPrintActions } from "@/components/print/RefundPrintActions";
import { Dialog } from "@/components/ui/Dialog";
import { fetchSaleDetails } from "@/lib/data/sales";
import { formatCurrency, getSaleStatusLabel } from "@/lib/format";
import type { SaleDetails, SaleListRow, SalesStore } from "@/lib/sales/types";
import { formatQty } from "@/lib/qty";
import { createClient } from "@/lib/supabase/client";
import { useDomainSync } from "@/providers/AppSyncProvider";

type SaleDetailsModalProps = {
  open: boolean;
  sale: SaleListRow | null;
  store: SalesStore;
  onClose: () => void;
  onRefund: (details: SaleDetails) => void;
  onReprint: (details: SaleDetails) => void;
};

function SaleDetailsDialog({
  sale,
  store,
  onClose,
  onRefund,
  onReprint,
}: {
  sale: SaleListRow;
  store: SalesStore;
  onClose: () => void;
  onRefund: (details: SaleDetails) => void;
  onReprint: (details: SaleDetails) => void;
}) {
  const [details, setDetails] = useState<SaleDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDetails = useCallback(async () => {
    try {
      const result = await fetchSaleDetails(sale, store, createClient());
      setDetails(result);
      setError(null);
    } catch (loadError: unknown) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "تعذر تحميل تفاصيل الفاتورة.",
      );
    } finally {
      setLoading(false);
    }
  }, [sale, store]);

  useDomainSync(["sales", "products", "settings"], loadDetails);

  const canRefund =
    details !== null &&
    sale.status !== "refunded" &&
    sale.status !== "void" &&
    details.items.some((item) => item.remaining_qty_milli > 0);

  return (
    <Dialog title={`فاتورة ${sale.invoice_number}`} open onClose={onClose} wide>
      {loading ? (
        <p className="text-sm text-muted">جارٍ تحميل تفاصيل الفاتورة...</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-foreground font-medium">
          {error}
        </p>
      ) : null}
      {!loading && !error && details && details.items.length === 0 ? (
        <p className="text-sm text-muted">لا توجد بنود مسجّلة على هذه الفاتورة.</p>
      ) : null}
      {details ? (
        <div className="space-y-4">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">الكاشير</dt>
              <dd>{details.sale.cashier_name}</dd>
            </div>
            <div>
              <dt className="text-muted">العميل</dt>
              <dd>{details.sale.customer_name ?? "بدون عميل"}</dd>
            </div>
            <div>
              <dt className="text-muted">الحالة</dt>
              <dd>{getSaleStatusLabel(details.sale.status)}</dd>
            </div>
            <div>
              <dt className="text-muted">الإجمالي</dt>
              <dd className="tabular-nums">
                {formatCurrency(
                  details.sale.total_minor,
                  store.currency_code,
                  store.locale,
                )}
              </dd>
            </div>
          </dl>

          <div className="overflow-x-auto rounded-md border border-border">
            <table className="min-w-full text-sm">
              <thead className="bg-surface-raised text-muted">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">الصنف</th>
                  <th className="px-3 py-2 text-end font-medium">الكمية</th>
                  <th className="px-3 py-2 text-end font-medium">المرتجع</th>
                  <th className="px-3 py-2 text-end font-medium">الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {details.items.map((item) => (
                  <tr key={item.id} className="border-t border-border">
                    <td className="px-3 py-2">{item.name}</td>
                    <td className="px-3 py-2 text-end tabular-nums">
                      {formatQty(item.qty_milli)}
                    </td>
                    <td className="px-3 py-2 text-end tabular-nums">
                      {formatQty(item.refunded_qty_milli)}
                    </td>
                    <td className="px-3 py-2 text-end tabular-nums">
                      {formatCurrency(
                        item.line_total_minor,
                        store.currency_code,
                        store.locale,
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <RefundPrintActions details={details} store={store} />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onReprint(details)}
              className="min-h-11 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              طباعة الفاتورة
            </button>
            {canRefund ? (
              <button
                type="button"
                onClick={() => onRefund(details)}
                className="min-h-11 rounded-md border border-border px-4 text-sm font-medium"
              >
                مرتجع
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

export function SaleDetailsModal({
  open,
  sale,
  store,
  onClose,
  onRefund,
  onReprint,
}: SaleDetailsModalProps) {
  if (!open || !sale) {
    return null;
  }

  return (
    <SaleDetailsDialog
      key={sale.id}
      sale={sale}
      store={store}
      onClose={onClose}
      onRefund={onRefund}
      onReprint={onReprint}
    />
  );
}
