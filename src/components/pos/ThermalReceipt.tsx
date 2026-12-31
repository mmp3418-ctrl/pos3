"use client";

import { useEffect, useState } from "react";

import { PrintPreview, withSnapshotTimeout } from "@/components/print/PrintPreview";
import { resolveInvoiceSnapshot } from "@/lib/data/invoice-snapshot";
import { loadProductCodes } from "@/lib/data/print-documents";
import type { CompletedReceipt, PosStore } from "@/lib/pos/types";
import { buildSaleDocument, printContextOf } from "@/lib/print/documents";
import { captureStoreSnapshot, type StoreSnapshot } from "@/lib/print/store-snapshot";
import { createClient } from "@/lib/supabase/client";
import { useAppSync } from "@/providers/AppSyncProvider";

type ThermalReceiptProps = {
  store: PosStore;
  receipt: CompletedReceipt;
  onPrint?: () => void;
  onNewSale?: () => void;
  onClose?: () => void;
  secondaryLabel?: string;
  autoPrint?: boolean;
};

type Loaded = {
  invoiceNumber: string;
  snapshot: StoreSnapshot;
  codes: Record<string, string>;
};

export function ThermalReceipt({
  store,
  receipt,
  onPrint,
  onNewSale,
  onClose,
  secondaryLabel = "بيع جديد",
  autoPrint = false,
}: ThermalReceiptProps) {
  const { storeSettings } = useAppSync();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const invoiceNumber = receipt.invoice_number;
  const frozen = receipt.store_snapshot ?? null;
  const missingCodes = storeSettings.show_sku_on_receipt
    ? receipt.items
        .filter((item) => !item.barcode)
        .map((item) => item.product_id)
        .join(",")
    : "";
  const [fallback] = useState(() =>
    captureStoreSnapshot(storeSettings.store_name ? storeSettings : { ...storeSettings, ...store }),
  );

  useEffect(() => {
    if (frozen && !missingCodes) {
      return;
    }

    let cancelled = false;
    const db = createClient();
    void Promise.all([
      frozen ?? withSnapshotTimeout(resolveInvoiceSnapshot(db, invoiceNumber, fallback), fallback),
      missingCodes ? withSnapshotTimeout(loadProductCodes(db, missingCodes.split(",")), {}) : {},
    ]).then(([snapshot, codes]) => {
      if (!cancelled) {
        setLoaded({ invoiceNumber, snapshot, codes });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fallback, frozen, invoiceNumber, missingCodes]);

  const current = loaded?.invoiceNumber === invoiceNumber ? loaded : null;
  const snapshot = current?.snapshot ?? (missingCodes ? null : frozen);

  return (
    <PrintPreview
      doc={
        snapshot
          ? buildSaleDocument(
              receipt,
              printContextOf(
                {
                  ...storeSettings,
                  currency_code: storeSettings.currency_code || store.currency_code,
                },
                snapshot.tax_rate,
              ),
              current?.codes,
            )
          : null
      }
      snapshot={snapshot ?? fallback}
      initialFormat="thermal"
      notice={receipt.pending_sync ? "الفاتورة محفوظة على هذا الجهاز وبانتظار المزامنة." : null}
      autoPrint={autoPrint}
      onPrint={onPrint}
      onClose={onNewSale ?? onClose}
      closeLabel={secondaryLabel}
      closeIcon={onNewSale ? "new" : "close"}
    />
  );
}
