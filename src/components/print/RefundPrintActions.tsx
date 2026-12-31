"use client";

import { useCallback, useEffect, useState } from "react";

import { DocumentPrintPreview, PrintButton, type PrintRequest } from "@/components/print/PrintPreview";
import { loadProductCodes, loadSaleRefunds, refundFromSale } from "@/lib/data/print-documents";
import { formatCurrency } from "@/lib/format";
import { buildRefundDocument, type RefundRecord } from "@/lib/print/documents";
import type { SaleDetails, SalesStore } from "@/lib/sales/types";
import { createClient } from "@/lib/supabase/client";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";

function refundRequest(refund: RefundRecord): PrintRequest {
  return {
    snapshotRef: { type: "refund", key: refund.id },
    build: (ctx) => buildRefundDocument(refund, ctx),
  };
}

async function loadRefunds(details: SaleDetails, store: SalesStore, withCodes: boolean) {
  const db = createClient();
  const refunds = await loadSaleRefunds(db, details, store, withCodes);
  if (refunds && refunds.length > 0) {
    return refunds;
  }
  const codes = withCodes ? await loadProductCodes(db, details.items.map((item) => item.product_id)) : {};
  return [refundFromSale(details, codes)];
}

/** Lists the refund notices recorded against a sale. */
export function RefundPrintActions({ details, store }: { details: SaleDetails; store: SalesStore }) {
  const { storeSettings } = useAppSync();
  const withCodes = storeSettings.show_sku_on_receipt;
  const [refunds, setRefunds] = useState<RefundRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<PrintRequest | null>(null);

  const hasRefund =
    details.sale.refunded_minor > 0 ||
    details.sale.status === "refunded" ||
    details.sale.status === "partial_refund" ||
    details.items.some((item) => item.refunded_qty_milli > 0);

  const load = useCallback(async () => {
    if (!hasRefund) {
      return;
    }
    try {
      setRefunds(await loadRefunds(details, store, withCodes));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل إشعارات المرتجع.");
    }
  }, [details, hasRefund, store, withCodes]);

  useDomainSync(["sales"], load);

  if (!hasRefund) {
    return null;
  }

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">إشعارات المرتجع</h3>
      {error ? (
        <p role="alert" className="font-medium">
          {error}
        </p>
      ) : !refunds ? (
        <p className="text-muted">جارٍ تحميل إشعارات المرتجع...</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {refunds.map((refund) => (
            <li key={refund.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
              <bdi dir="ltr" className="tabular-nums">
                {refund.refund_number}
              </bdi>
              <span className="flex items-center gap-2">
                <span className="tabular-nums">
                  {formatCurrency(refund.total_minor, store.currency_code, store.locale)}
                </span>
                <PrintButton
                  compact
                  label={`طباعة إشعار المرتجع ${refund.refund_number}`}
                  onClick={() => setRequest(refundRequest(refund))}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      {request ? <DocumentPrintPreview request={request} onClose={() => setRequest(null)} /> : null}
    </section>
  );
}

/** Opens the newest refund notice right after a refund is recorded. */
export function LatestRefundPrint({
  details,
  store,
  onClose,
}: {
  details: SaleDetails;
  store: SalesStore;
  onClose: () => void;
}) {
  const { storeSettings } = useAppSync();
  const withCodes = storeSettings.show_sku_on_receipt;
  const [request, setRequest] = useState<PrintRequest | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadSaleRefunds(createClient(), details, store, withCodes)
      .then((refunds) => {
        if (!cancelled && refunds?.[0]) {
          setRequest(refundRequest(refunds[0]));
        }
      })
      .catch((cause: unknown) => console.warn("refund notice unavailable", cause));
    return () => {
      cancelled = true;
    };
  }, [details, store, withCodes]);

  return request ? <DocumentPrintPreview request={request} onClose={onClose} /> : null;
}
