"use client";

import { useState } from "react";
import { Archive, FileText, Printer, ReceiptText, ScanBarcode, X, type LucideIcon } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { simulateBarcodeScan } from "@/lib/hardware/barcodeScanner";
import { openCashDrawer } from "@/lib/hardware/cashDrawer";
import { printLargeDocument, printThermalReceipt } from "@/lib/hardware/printerManager";

export function HardwareTestTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="btn-ghost w-full justify-start px-3 lg:min-h-10"
    >
      <Icon icon={Printer} className="text-zinc-500" />
      اختبار الأجهزة
    </button>
  );
}

export function HardwareTestPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);

  if (!open) {
    return null;
  }

  const checks: Array<{ label: string; icon: LucideIcon; run: () => void }> = [
    {
      label: "طباعة إيصال",
      icon: ReceiptText,
      run: () => {
        void printThermalReceipt(["اختبار إيصال", "إيصال حراري"]).then((result) => setMessage(result.message));
      },
    },
    {
      label: "طباعة مستند",
      icon: FileText,
      run: () => {
        void printLargeDocument().then((result) => setMessage(result.message));
      },
    },
    {
      label: "فتح الدرج",
      icon: Archive,
      run: () => {
        void openCashDrawer().then((result) => setMessage(result.message));
      },
    },
    {
      label: "محاكاة باركود",
      icon: ScanBarcode,
      run: () => {
        simulateBarcodeScan("1234567890123");
        setMessage("تمت محاكاة مسح الباركود.");
      },
    },
  ];

  return (
    <>
      <aside
        aria-label="اختبار الأجهزة"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onClose();
          }
        }}
        className="app-overlay no-print fixed bottom-[max(1rem,env(safe-area-inset-bottom))] start-4 z-40 w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-zinc-200/80 bg-white p-3 lg:start-68"
      >
        <div className="mb-1 flex items-center justify-between gap-2 ps-3">
          <h2 className="text-base font-semibold">اختبار الأجهزة</h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="btn-icon" autoFocus>
            <Icon icon={X} />
          </button>
        </div>
        <div className="grid gap-0.5">
          {checks.map((check) => (
            <button
              key={check.label}
              type="button"
              className="btn-ghost justify-start text-zinc-900"
              onClick={check.run}
            >
              <Icon icon={check.icon} className="text-zinc-500" />
              {check.label}
            </button>
          ))}
        </div>
        {message ? (
          <p role="status" className="mt-2 border-t border-zinc-200/80 px-3 pt-3 pb-1 text-sm text-zinc-500">
            {message}
          </p>
        ) : null}
      </aside>
      <article className="large-invoice hidden print:block">
        <h1>تقرير اختبار المستند</h1>
        <p>منظومة المتجر</p>
      </article>
    </>
  );
}
