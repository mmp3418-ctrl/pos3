"use client";

import { useState } from "react";

import { PrintButton } from "@/components/print/PrintPreview";
import { fetchSaleDetails } from "@/lib/data/sales";
import type { SaleDetails, SaleListRow, SalesStore } from "@/lib/sales/types";
import { createClient } from "@/lib/supabase/client";

export function SalePrintButton({
  sale,
  store,
  onReady,
}: {
  sale: SaleListRow;
  store: SalesStore;
  onReady: (details: SaleDetails) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setPending(true);
    setError(null);
    try {
      onReady(await fetchSaleDetails(sale, store, createClient(), { localOnly: true }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل الفاتورة.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <PrintButton
        compact
        label={`طباعة الفاتورة ${sale.invoice_number}`}
        disabled={pending}
        onClick={() => void open()}
      />
      {error ? (
        <span role="alert" className="text-xs font-medium">
          {error}
        </span>
      ) : null}
    </>
  );
}
