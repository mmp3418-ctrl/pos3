"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";

import { PrintDocumentView } from "@/components/print/PrintDocumentView";
import { PrintCopies, PrintFormatSwitch, printDocument } from "@/components/print/PrintPreview";
import { Icon } from "@/components/ui/Icon";
import type { LiveStoreSettings } from "@/lib/data/settings";
import type { PrintFormat } from "@/lib/print/documents";
import { SAMPLE_KINDS, buildSampleDocument, type SampleKind } from "@/lib/print/sample-documents";
import { captureStoreSnapshot } from "@/lib/print/store-snapshot";

export function InvoicePreviewPanel({ settings }: { settings: LiveStoreSettings }) {
  const [format, setFormat] = useState<PrintFormat>("thermal");
  const [kind, setKind] = useState<SampleKind>("sale");
  const [printing, setPrinting] = useState(false);
  const doc = useMemo(() => buildSampleDocument(kind, settings), [kind, settings]);
  const snapshot = useMemo(() => captureStoreSnapshot(settings), [settings]);
  const copies = settings.receipt_copies;

  useEffect(() => {
    if (!printing) {
      return;
    }
    void printDocument(doc, snapshot, format, copies).finally(() => setPrinting(false));
  }, [copies, doc, format, printing, snapshot]);

  return (
    <section className="invoice-settings-preview app-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/80 px-5 py-4 sm:px-6">
        <div>
          <h2 className="text-base font-semibold">معاينة المستندات</h2>
          <p className="mt-0.5 text-muted">تتحدّث فور تعديل الإعدادات، ببيانات تجريبية.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="نوع المستند"
            value={kind}
            onChange={(event) => setKind(event.target.value as SampleKind)}
            className="app-field w-auto"
          >
            {SAMPLE_KINDS.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
          <PrintFormatSwitch format={format} onChange={setFormat} />
          <button type="button" disabled={printing} onClick={() => setPrinting(true)} className="btn-secondary">
            <Icon icon={Printer} />
            طباعة تجريبية
          </button>
        </div>
      </div>
      <div className="invoice-preview-stage overflow-x-auto bg-background px-4 py-8 sm:px-8">
        <PrintDocumentView doc={doc} snapshot={snapshot} format={format} />
      </div>
      {printing
        ? createPortal(
            <div className="print-layer hidden" dir="rtl">
              <PrintCopies doc={doc} snapshot={snapshot} format={format} copies={copies} includeFirst />
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
