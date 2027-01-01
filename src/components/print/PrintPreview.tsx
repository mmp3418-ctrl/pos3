"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, Plus, Printer, ReceiptText, X } from "lucide-react";

import { PrintDocumentView } from "@/components/print/PrintDocumentView";
import { Icon } from "@/components/ui/Icon";
import { resolveDocumentSnapshot, resolveInvoiceSnapshot } from "@/lib/data/invoice-snapshot";
import { printLargeDocument, printThermalReceipt } from "@/lib/hardware/printerManager";
import { loadHardwareRegistry } from "@/lib/hardware/storage";
import {
  printContextOf,
  type PrintContext,
  type PrintDocument,
  type PrintFormat,
  type SnapshotRef,
} from "@/lib/print/documents";
import { captureStoreSnapshot, type StoreSnapshot } from "@/lib/print/store-snapshot";
import { createClient } from "@/lib/supabase/client";
import { useAppSync } from "@/providers/AppSyncProvider";

const SNAPSHOT_WAIT_MS = 4000;

export type PrintRequest = {
  /** For sales, the key is the invoice number. */
  snapshotRef: SnapshotRef;
  build: (ctx: PrintContext) => PrintDocument;
  format?: PrintFormat;
};

export function defaultPrintFormat(): PrintFormat {
  const registry = loadHardwareRegistry();
  return registry.large_a4.device && !registry.thermal_80mm.device ? "a4" : "thermal";
}

export async function printDocument(
  doc: PrintDocument,
  snapshot: StoreSnapshot,
  format: PrintFormat,
  copies = 1,
): Promise<void> {
  if (format === "a4") {
    await printLargeDocument();
    return;
  }

  const lines = [snapshot.store_name, doc.number, doc.summary.find((row) => row.total)?.value ?? ""];
  // The browser path prints every copy in one job; a paired printer needs one job each.
  for (let copy = 0; copy < copies; copy += 1) {
    const result = await printThermalReceipt(lines);
    if (result.usedFallback) {
      return;
    }
  }
}

export function PrintCopies({
  doc,
  snapshot,
  format,
  copies,
  includeFirst = false,
}: {
  doc: PrintDocument;
  snapshot: StoreSnapshot;
  format: PrintFormat;
  copies: number;
  includeFirst?: boolean;
}) {
  const count = (format === "thermal" ? copies : 1) - (includeFirst ? 0 : 1);
  return Array.from({ length: Math.max(0, count) }, (_, index) =>
    includeFirst && index === 0 ? (
      <PrintDocumentView key={index} doc={doc} snapshot={snapshot} format={format} />
    ) : (
      <PrintDocumentView key={index} doc={doc} snapshot={snapshot} format={format} copy />
    ),
  );
}

export function PrintFormatSwitch({
  format,
  onChange,
}: {
  format: PrintFormat;
  onChange: (format: PrintFormat) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label="مقاس الطباعة">
      <button type="button" aria-pressed={format === "thermal"} onClick={() => onChange("thermal")}>
        <Icon icon={ReceiptText} size="sm" />
        إيصال 80 مم
      </button>
      <button type="button" aria-pressed={format === "a4"} onClick={() => onChange("a4")}>
        <Icon icon={FileText} size="sm" />
        A4
      </button>
    </div>
  );
}

type PrintPreviewProps = {
  doc: PrintDocument | null;
  snapshot: StoreSnapshot;
  initialFormat?: PrintFormat;
  notice?: string | null;
  autoPrint?: boolean;
  onPrint?: () => void;
  onClose?: () => void;
  closeLabel?: string;
  closeIcon?: "close" | "new";
};

export function PrintPreview({
  doc,
  snapshot,
  initialFormat,
  notice,
  autoPrint = false,
  onPrint,
  onClose,
  closeLabel = "إغلاق المعاينة",
  closeIcon = "close",
}: PrintPreviewProps) {
  const titleId = useId();
  const { storeSettings } = useAppSync();
  const [format, setFormat] = useState<PrintFormat>(() => initialFormat ?? defaultPrintFormat());
  const [printing, setPrinting] = useState(false);
  const printRef = useRef<HTMLButtonElement>(null);
  const printedRef = useRef(false);
  const closeRef = useRef(onClose);
  const copies = storeSettings.receipt_copies;

  const handlePrint = useCallback(async () => {
    if (!doc || printing) {
      return;
    }
    if (onPrint && format === "thermal") {
      onPrint();
      return;
    }
    setPrinting(true);
    try {
      await printDocument(doc, snapshot, format, copies);
    } finally {
      setPrinting(false);
    }
  }, [copies, doc, format, onPrint, printing, snapshot]);

  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    printRef.current?.focus();

    // Captured on window so Escape closes only this layer above another dialog.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && closeRef.current) {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      previous?.focus();
    };
  }, []);

  const ready = doc !== null;
  useEffect(() => {
    if (ready) {
      printRef.current?.focus();
    }
  }, [ready]);

  useEffect(() => {
    if (autoPrint && ready && !printedRef.current) {
      printedRef.current = true;
      void handlePrint();
    }
  }, [autoPrint, handlePrint, ready]);

  return createPortal(
    <div
      dir="rtl"
      className="print-layer fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-backdrop p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-6"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`print-frame app-overlay my-auto w-full overflow-hidden rounded-2xl border border-border bg-surface text-sm text-foreground ${
          format === "a4" ? "max-w-4xl" : "max-w-md"
        }`}
      >
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <h2 id={titleId} className="text-base font-semibold">
            {doc?.title ?? "معاينة الطباعة"}
          </h2>
          <PrintFormatSwitch format={format} onChange={setFormat} />
        </div>

        <div className="invoice-preview-stage overflow-x-auto bg-background p-4 sm:p-6">
          {doc ? (
            <>
              <PrintDocumentView doc={doc} snapshot={snapshot} format={format} />
              <PrintCopies doc={doc} snapshot={snapshot} format={format} copies={copies} />
            </>
          ) : (
            <p role="status" className="flex min-h-64 items-center justify-center text-muted">
              جارٍ تجهيز المستند...
            </p>
          )}
        </div>

        <div className="no-print space-y-3 border-t border-border p-5">
          {notice ? <p className="text-muted">{notice}</p> : null}
          {doc?.warning ? (
            <p role="alert" className="font-medium">
              {doc.warning}
            </p>
          ) : null}
          {format === "thermal" && copies > 1 ? (
            <p className="text-muted">
              عدد النسخ: <span className="tabular-nums">{copies}</span>
            </p>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              ref={printRef}
              type="button"
              disabled={!doc || printing}
              onClick={() => void handlePrint()}
              className="btn-primary flex-1"
            >
              <Icon icon={Printer} />
              {format === "a4" ? "طباعة A4" : "طباعة الإيصال"}
            </button>
            {onClose ? (
              <button type="button" onClick={onClose} className="btn-secondary flex-1">
                <Icon icon={closeIcon === "new" ? Plus : X} />
                {closeLabel}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Resolves a frozen snapshot without holding up printing on a slow network. */
export function withSnapshotTimeout<T>(task: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([
    task.catch((error: unknown) => {
      console.warn("document snapshot unavailable", error);
      return fallback;
    }),
    new Promise<T>((resolve) => window.setTimeout(() => resolve(fallback), SNAPSHOT_WAIT_MS)),
  ]);
}

export function DocumentPrintPreview({ request, onClose }: { request: PrintRequest; onClose: () => void }) {
  const { storeSettings } = useAppSync();
  const [snapshot, setSnapshot] = useState<StoreSnapshot | null>(null);
  const { type, key } = request.snapshotRef;
  const [fallback] = useState(() => captureStoreSnapshot(storeSettings));

  useEffect(() => {
    let cancelled = false;
    const db = createClient();
    const task =
      type === "sale"
        ? resolveInvoiceSnapshot(db, key, fallback)
        : resolveDocumentSnapshot(db, type, key, fallback);
    void withSnapshotTimeout(task, fallback).then((resolved) => {
      if (!cancelled) {
        setSnapshot(resolved);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fallback, key, type]);

  return (
    <PrintPreview
      doc={snapshot ? request.build(printContextOf(storeSettings, snapshot.tax_rate)) : null}
      snapshot={snapshot ?? fallback}
      initialFormat={request.format}
      onClose={onClose}
    />
  );
}

export function PrintButton({
  label,
  onClick,
  compact = false,
  disabled,
}: {
  label: string;
  onClick: () => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  if (compact) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        title={label}
        className="btn-icon size-9 min-h-9"
      >
        <Icon icon={Printer} size="sm" />
      </button>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="btn-secondary">
      <Icon icon={Printer} />
      {label}
    </button>
  );
}
