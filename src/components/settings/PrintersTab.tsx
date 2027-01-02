"use client";

import { AppWindow, Bluetooth, MonitorCheck, Network, Pencil, PlugZap, Plus, Printer, Server, Trash2, Usb } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/pos/ConfirmDialog";
import { LabelPreview } from "@/components/receipt/LabelPreview";
import { ReceiptPreview, sampleSale } from "@/components/receipt/ReceiptPreview";
import { ConnectedPrintersCard } from "@/components/settings/ConnectedPrintersCard";
import { PrinterDrawer } from "@/components/settings/PrinterDrawer";
import { dangerButton, Field, fieldClass, primaryButton, secondaryButton, Switch } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";
import { readDeviceSupport } from "@/lib/device-support";
import { pingPrintAgent, printLabelSample, printSaleReceipt, testPrinterConnection } from "@/lib/print";
import {
  CONNECTION_LABELS,
  createPrinter,
  isReceiptPrinter,
  printerStatus,
  printerTarget,
  ROLE_LABELS,
  STATUS_LABELS,
  TECHNOLOGY_LABELS,
  upsertPrinter,
  type PrinterConnection,
  type PrinterProfile,
  type PrinterStatusKind,
} from "@/lib/printers";
import { applyPrinter, type CafeSettings } from "@/lib/settings";

const CONNECTION_ICONS: Record<PrinterConnection, typeof Usb> = {
  os_agent: MonitorCheck,
  bluetooth: Bluetooth,
  usb: Usb,
  network: Network,
  bridge_silent: Server,
  browser_iframe: AppWindow,
};

const STATUS_CLASSES: Record<PrinterStatusKind, string> = {
  agent: "bg-emerald-50 text-emerald-800",
  browser: "bg-sky-50 text-sky-800",
  unsupported: "bg-warning-soft text-warning",
  checking: "bg-canvas text-muted",
  disabled: "bg-canvas text-muted",
};

export function PrintersTab({
  settings,
  username,
  pending,
  onPersist,
  onNotice,
}: {
  settings: CafeSettings;
  username: string;
  pending: boolean;
  onPersist: (change: (current: CafeSettings) => CafeSettings) => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const { printers, active_printer_id } = settings;
  const [editing, setEditing] = useState<{ printer: PrinterProfile; isNew: boolean } | null>(null);
  const [deleting, setDeleting] = useState<PrinterProfile | null>(null);
  const [agents, setAgents] = useState<Record<string, boolean>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sample, setSample] = useState<PrinterProfile | null>(null);
  const sampleRef = useRef<HTMLDivElement>(null);
  const support = readDeviceSupport();
  const receiptPrinters = printers.filter(isReceiptPrinter);
  const agentUrls = [
    ...new Set(
      printers
        .filter((printer) => printer.enabled && printer.connection_type !== "browser_iframe")
        .map((printer) => printer.health_url),
    ),
  ].join("\n");

  useEffect(() => {
    let cancelled = false;
    for (const url of agentUrls.split("\n").filter(Boolean)) {
      void pingPrintAgent(url).then((result) => {
        if (!cancelled) {
          setAgents((current) => ({ ...current, [url]: result.ok }));
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [agentUrls]);

  useEffect(() => {
    if (!sample) {
      return;
    }
    const job =
      sample.technology === "label_thermal"
        ? printLabelSample({ settings, printer: sample, node: sampleRef.current })
        : printSaleReceipt({ sale: sampleSale(username), settings, printer: sample, node: sampleRef.current });
    void job.then((result) => {
      onNotice(
        result.notice ??
          (sample.connection_type === "browser_iframe"
            ? "فُتحت الطباعة من المتصفح."
            : "استلم الوكيل المهمة. تحقق من خروج الورقة."),
      );
      setSample(null);
      setBusyId(null);
    });
    // One job per click: `sample` is the click, the rest is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sample]);

  function printSample(printer: PrinterProfile) {
    setBusyId(printer.id);
    setSample(printer);
  }

  async function test(printer: PrinterProfile) {
    setBusyId(printer.id);
    const result = await testPrinterConnection(printer);
    const { agentUp } = result;
    if (agentUp !== null) {
      setAgents((current) => ({ ...current, [printer.health_url]: agentUp }));
    }
    setMessages((current) => ({ ...current, [printer.id]: result.message }));
    setBusyId(null);
  }

  return (
    <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid content-start gap-4">
        <ConnectedPrintersCard
          settings={settings}
          pending={pending}
          testing={busyId !== null}
          onPersist={onPersist}
          onNotice={onNotice}
          onTest={printSample}
        />
        <section className="rounded-2xl border border-line bg-card">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
            <h2 className="text-base font-semibold">الطابعات</h2>
            <button
              type="button"
              onClick={() => setEditing({ printer: createPrinter({ id: crypto.randomUUID() }), isNew: true })}
              className={primaryButton}
            >
              <Icon icon={Plus} />
              إضافة طابعة
            </button>
          </header>
          {printers.length === 0 ? (
            <p className="px-5 py-12 text-center text-muted">لا توجد طابعات. أضف طابعة لطباعة الإيصالات.</p>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {printers.map((printer) => {
                const status = printerStatus(printer, agents[printer.health_url] ?? null, support);
                const target = printerTarget(printer);
                const busy = busyId === printer.id;
                return (
                  <li key={printer.id} className="px-4 py-4 sm:px-5">
                    <div className="flex items-start gap-3">
                      <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-canvas">
                        <Icon icon={CONNECTION_ICONS[printer.connection_type]} size={20} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold">{printer.name}</h3>
                          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_CLASSES[status]}`}>
                            {STATUS_LABELS[status]}
                          </span>
                          {printer.id === active_printer_id ? (
                            <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-white">النشطة</span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-muted">
                          {TECHNOLOGY_LABELS[printer.technology]} · {CONNECTION_LABELS[printer.connection_type]} ·{" "}
                          {ROLE_LABELS[printer.role]}
                        </p>
                        <p className="mt-0.5 tabular-nums text-muted">
                          <span dir="ltr">{printer.paper_mm}mm</span> · النسخ {printer.copies}
                          {target ? (
                            <>
                              {" · "}
                              <bdi dir="ltr">{target}</bdi>
                            </>
                          ) : null}
                        </p>
                        {messages[printer.id] ? (
                          <p role="status" className="mt-2">
                            {messages[printer.id]}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:ps-14">
                      <button type="button" disabled={busy} onClick={() => void test(printer)} className={secondaryButton}>
                        <Icon icon={PlugZap} />
                        اختبار الاتصال
                      </button>
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => printSample(printer)}
                        className={secondaryButton}
                      >
                        <Icon icon={Printer} />
                        طباعة تجريبية
                      </button>
                      <button
                        type="button"
                        aria-label={`تعديل ${printer.name}`}
                        onClick={() => setEditing({ printer, isNew: false })}
                        className={secondaryButton}
                      >
                        <Icon icon={Pencil} />
                        تعديل
                      </button>
                      <button
                        type="button"
                        aria-label={`حذف ${printer.name}`}
                        onClick={() => setDeleting(printer)}
                        className={dangerButton}
                      >
                        <Icon icon={Trash2} />
                        حذف
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="divide-y divide-zinc-100 rounded-2xl border border-line bg-card px-4 py-2 sm:px-5">
          <Switch
            label="طباعة الإيصال بعد كل بيع"
            checked={settings.auto_print}
            disabled={pending || receiptPrinters.length === 0}
            onChange={(auto_print) => void onPersist((current) => ({ ...current, auto_print }))}
          />
          <Switch
            label="قارئ الباركود"
            checked={settings.barcode_scanner}
            disabled={pending}
            onChange={(barcode_scanner) => void onPersist((current) => ({ ...current, barcode_scanner }))}
          />
        </section>
      </div>

      <section className="grid content-start gap-4 rounded-2xl border border-line bg-card p-4 sm:p-5">
        <Field label="الطابعة النشطة">
          <select
            value={active_printer_id}
            disabled={pending || receiptPrinters.length === 0}
            onChange={(event) => {
              const id = event.target.value;
              void onPersist((current) => ({ ...current, active_printer_id: id }));
            }}
            className={fieldClass}
          >
            {receiptPrinters.length === 0 ? <option value="">لا توجد طابعة إيصالات</option> : null}
            {receiptPrinters.map((printer) => (
              <option key={printer.id} value={printer.id}>
                {printer.name}
              </option>
            ))}
          </select>
        </Field>
        <div>
          <h2 className="mb-2 flex justify-between font-medium">
            معاينة الإيصال
            <span dir="ltr" className="tabular-nums text-muted">
              {settings.paper_width}
            </span>
          </h2>
          <div className="flex justify-center overflow-x-auto rounded-xl bg-canvas px-2 py-4">
            <ReceiptPreview settings={settings} sale={sampleSale(username)} />
          </div>
        </div>
      </section>

      <div className="hidden">
        <div ref={sampleRef}>
          {sample?.technology === "label_thermal" ? (
            <LabelPreview paperMm={sample.paper_mm} />
          ) : sample ? (
            <ReceiptPreview settings={applyPrinter(settings, sample)} sale={sampleSale(username)} />
          ) : null}
        </div>
      </div>
      {editing ? (
        <PrinterDrawer
          initial={editing.printer}
          isNew={editing.isNew}
          isActive={editing.isNew ? receiptPrinters.length === 0 : editing.printer.id === active_printer_id}
          settings={settings}
          username={username}
          pending={pending}
          onClose={() => setEditing(null)}
          onSave={(printer, makeActive) => {
            void onPersist((current) => ({
              ...current,
              printers: upsertPrinter(current.printers, printer),
              active_printer_id:
                makeActive && isReceiptPrinter(printer) ? printer.id : current.active_printer_id,
            })).then(() => setEditing(null));
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title="حذف الطابعة"
          message={`سيتم حذف «${deleting.name}» من كل الأجهزة. هل تريد المتابعة؟`}
          confirmLabel="حذف"
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const { id } = deleting;
            setDeleting(null);
            void onPersist((current) => ({
              ...current,
              printers: current.printers.filter((printer) => printer.id !== id),
            }));
          }}
        />
      ) : null}
    </div>
  );
}
