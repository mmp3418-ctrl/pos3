"use client";

import { useState } from "react";
import { Barcode, Printer } from "lucide-react";

import {
  BarcodeGraphic,
  barcodeDisplayValue,
  type BarcodeFormat,
} from "@/components/products/BarcodeGraphic";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { setPrintProfile } from "@/lib/hardware/printerManager";
import { formatCurrency } from "@/lib/format";
import type { CatalogProduct, CatalogStore } from "@/lib/products/types";

type BarcodeLabelsModalProps = {
  open: boolean;
  store: CatalogStore;
  products: CatalogProduct[];
  initialSelectedIds?: string[];
  onClose: () => void;
};

export function BarcodeLabelsModal({
  open,
  store,
  products,
  initialSelectedIds = [],
  onClose,
}: BarcodeLabelsModalProps) {
  const printable = products.filter((product) => product.barcode);
  const [selectedIds, setSelectedIds] = useState<string[]>(initialSelectedIds);
  const [format, setFormat] = useState<BarcodeFormat>("code128");
  const [copies, setCopies] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [printItems, setPrintItems] = useState<CatalogProduct[] | null>(null);

  if (!open) {
    return null;
  }

  const copiesCount = Number.parseInt(copies, 10);

  function toggle(productId: string) {
    setSelectedIds((current) =>
      current.includes(productId)
        ? current.filter((id) => id !== productId)
        : [...current, productId],
    );
  }

  function handlePrint() {
    if (!Number.isInteger(copiesCount) || copiesCount < 1 || copiesCount > 50) {
      setError("أدخل عدد نسخ بين 1 و 50.");
      return;
    }

    const selected = printable.filter((product) => selectedIds.includes(product.id));
    if (selected.length === 0) {
      setError("اختر صنفًا واحدًا على الأقل له باركود.");
      return;
    }

    setError(null);
    setPrintItems(selected);
    window.setTimeout(() => {
      setPrintProfile("label_printer");
      window.print();
    }, 50);
  }

  const labels = (printItems ?? []).flatMap((product) =>
    Array.from({ length: copiesCount }, (_, index) => ({
      key: `${product.id}-${index}`,
      product,
    })),
  );

  return (
    <>
      <div className="no-print">
        <Dialog title="طباعة ملصقات الباركود" open={open} onClose={onClose} wide>
          {printable.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center text-zinc-500">
              <Icon icon={Barcode} className="text-zinc-400" />
              <p>لا توجد أصناف بباركود جاهزة للطباعة.</p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <p className="font-medium">نوع الباركود</p>
                  <div className="segmented" role="group" aria-label="نوع الباركود">
                    {(
                      [
                        ["code128", "CODE128"],
                        ["ean13", "EAN13"],
                        ["qr", "QR"],
                      ] as Array<[BarcodeFormat, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={format === id}
                        onClick={() => setFormat(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="font-medium">عدد النسخ لكل صنف</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="segmented" role="group" aria-label="عدد النسخ لكل صنف">
                      {[1, 2, 5, 10].map((count) => (
                        <button
                          key={count}
                          type="button"
                          aria-pressed={copies === String(count)}
                          onClick={() => setCopies(String(count))}
                          className="tabular-nums font-medium"
                        >
                          {count}
                        </button>
                      ))}
                    </div>
                    <input
                      dir="ltr"
                      inputMode="numeric"
                      value={copies}
                      onChange={(event) => setCopies(event.target.value)}
                      className="app-field w-20 text-center"
                      aria-label="عدد النسخ"
                    />
                  </div>
                </div>
              </div>

              <div className="max-h-72 divide-y divide-zinc-100 overflow-y-auto border-y border-zinc-200/80">
                {printable.map((product) => (
                  <label
                    key={product.id}
                    className="flex min-h-12 cursor-pointer items-center gap-3 px-2 transition-colors duration-150 hover:bg-zinc-50"
                  >
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(product.id)}
                      onChange={() => toggle(product.id)}
                    />
                    <span className="min-w-0 flex-1 truncate">{product.name}</span>
                    <span dir="ltr" className="text-zinc-500 tabular-nums font-medium">
                      {product.barcode}
                    </span>
                  </label>
                ))}
              </div>

              {error ? (
                <p role="alert" className="text-sm text-foreground font-medium">
                  {error}
                </p>
              ) : null}

              <button type="button" onClick={handlePrint} className="btn-primary w-full">
                <Icon icon={Printer} />
                طباعة الملصقات
              </button>
            </div>
          )}
        </Dialog>
      </div>

      {printItems ? (
        <div className="barcode-labels-layer hidden print:block">
          {labels.map(({ key, product }) => (
            <article key={key} className="barcode-label">
              <p className="text-center text-sm font-semibold">{store.store_name}</p>
              <p className="mt-1 text-center text-sm font-bold">{product.name}</p>
              <p className="mt-1 text-center text-sm tabular-nums">
                {formatCurrency(
                  product.sale_price_minor,
                  store.currency_code,
                  store.locale,
                )}
              </p>
              {product.barcode ? (
                <BarcodeGraphic value={product.barcode} format={format} />
              ) : null}
              <p dir="ltr" className="mt-1 text-center text-sm">
                {product.barcode ? barcodeDisplayValue(product.barcode, format) : ""}
              </p>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
}
