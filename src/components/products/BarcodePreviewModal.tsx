"use client";

import { useState } from "react";
import { Printer } from "lucide-react";

import {
  BarcodeGraphic,
  barcodeDisplayValue,
  type BarcodeFormat,
} from "@/components/products/BarcodeGraphic";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { formatCurrency } from "@/lib/format";
import { setPrintProfile } from "@/lib/hardware/printerManager";
import type { BarcodePreviewProduct } from "@/lib/products/add-product-ui";
import type { CatalogStore } from "@/lib/products/types";

type BarcodePreviewModalProps = {
  open: boolean;
  store: CatalogStore;
  product: BarcodePreviewProduct | null;
  onClose: () => void;
};

const FORMATS: Array<{ id: BarcodeFormat; label: string }> = [
  { id: "code128", label: "CODE128" },
  { id: "ean13", label: "EAN13" },
  { id: "qr", label: "QR" },
];

export function BarcodePreviewModal({
  open,
  store,
  product,
  onClose,
}: BarcodePreviewModalProps) {
  const [format, setFormat] = useState<BarcodeFormat>("code128");
  const [copies, setCopies] = useState(1);
  const [printItems, setPrintItems] = useState<number | null>(null);

  if (!open || !product) {
    return null;
  }

  const displayValue = barcodeDisplayValue(product.barcode, format);
  const priceLabel = formatCurrency(
    product.salePriceMinor,
    store.currency_code,
    store.locale,
  );

  function handlePrint() {
    const count = [1, 2, 5, 10].includes(copies) ? copies : 1;
    setPrintItems(count);
    window.setTimeout(() => {
      setPrintProfile("label_printer");
      window.print();
      window.setTimeout(() => setPrintProfile("idle"), 500);
    }, 50);
  }

  return (
    <>
      <div className="no-print">
        <Dialog title="معاينة الباركود" open={open} onClose={onClose}>
          <div className="space-y-5">
            <div className="rounded-xl bg-[#F7F8FA] p-6">
              <div className="print-paper mx-auto max-w-72 rounded-md bg-white p-4 text-center text-black shadow-xs">
                <p className="text-sm font-semibold">{product.name}</p>
                <p className="mt-1 text-sm tabular-nums font-medium">{priceLabel}</p>
                <div className="mt-3">
                  <BarcodeGraphic value={product.barcode} format={format} />
                </div>
                <p dir="ltr" className="mt-2 text-center text-sm tabular-nums font-medium">
                  {displayValue}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-medium">نوع الباركود</span>
              <div className="segmented" role="group" aria-label="نوع الباركود">
                {FORMATS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={format === item.id}
                    onClick={() => setFormat(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-medium">عدد الملصقات</span>
              <div className="segmented" role="group" aria-label="عدد الملصقات">
                {[1, 2, 5, 10].map((count) => (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={copies === count}
                    onClick={() => setCopies(count)}
                    className="tabular-nums font-medium"
                  >
                    {count}
                  </button>
                ))}
              </div>
            </div>

            <button type="button" onClick={handlePrint} className="btn-primary w-full">
              <Icon icon={Printer} />
              طباعة
            </button>
          </div>
        </Dialog>
      </div>

      {printItems ? (
        <div className="barcode-labels-layer hidden print:block">
          {Array.from({ length: printItems }, (_, index) => (
            <article key={`${displayValue}-${index}`} className="barcode-label">
              <p className="text-center text-sm font-semibold">{store.store_name}</p>
              <p className="mt-1 text-center text-sm font-bold">{product.name}</p>
              <p className="mt-1 text-center text-sm tabular-nums">{priceLabel}</p>
              <BarcodeGraphic value={product.barcode} format={format} />
              <p dir="ltr" className="mt-1 text-center text-sm">
                {displayValue}
              </p>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
}
