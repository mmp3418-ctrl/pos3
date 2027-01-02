"use client";

import {
  AppWindow,
  BellOff,
  Bluetooth,
  CircleCheck,
  CircleHelp,
  FileText,
  Network,
  Printer,
  RefreshCw,
  Usb,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Field, fieldClass, primaryButton, secondaryButton, Switch } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";
import {
  registerPrinterName,
  saveConnectedPrinters,
  scanAndAutoBind,
  scanConnectedPrinters,
  selectConnectedPrinter,
  type PrinterScan,
  type SaveResult,
} from "@/lib/installed-printers";
import {
  activeReceiptPrinter,
  connectedStatus,
  DEFAULT_PRINT_BRIDGE_URL,
  isXprinter80,
  normalizeBridgeUrl,
  selectedOsPrinter,
  TRANSPORT_LABELS,
  upsertPrinter,
  type ConnectedPrinter,
  type PrinterProfile,
  type PrinterTransport,
} from "@/lib/printers";
import type { CafeSettings } from "@/lib/settings";
import { syncFailureText } from "@/lib/sync-logic";

const TRANSPORT_ICONS: Record<PrinterTransport, LucideIcon> = {
  usb: Usb,
  bluetooth: Bluetooth,
  network: Network,
  virtual: FileText,
  unknown: CircleHelp,
};

const TRANSPORT_CLASSES: Record<PrinterTransport, string> = {
  usb: "bg-emerald-50 text-emerald-800",
  bluetooth: "bg-sky-50 text-sky-800",
  network: "bg-violet-50 text-violet-800",
  virtual: "bg-canvas text-muted",
  unknown: "bg-canvas text-muted",
};

const STATUS_TONES = { ok: "text-emerald-800", warn: "text-warning", muted: "text-muted" };

export function ConnectedPrintersCard({
  settings,
  pending,
  testing,
  onPersist,
  onNotice,
  onTest,
}: {
  settings: CafeSettings;
  pending: boolean;
  testing: boolean;
  onPersist: (change: (current: CafeSettings) => CafeSettings) => Promise<void>;
  onNotice: (message: string) => void;
  onTest: (printer: PrinterProfile) => void;
}) {
  const active = activeReceiptPrinter(settings.printers, settings.active_printer_id);
  const bridgeUrl = active?.bridge_url ?? DEFAULT_PRINT_BRIDGE_URL;
  const selected = selectedOsPrinter(settings.printers, settings.active_printer_id)?.name ?? "";
  const [scan, setScan] = useState<PrinterScan | null>(null);
  const [busy, setBusy] = useState(true);
  const [manual, setManual] = useState("");

  function notify(result: SaveResult, success: string) {
    onNotice(result.synced ? success : syncFailureText(result.error));
  }
  const report = useEffectEvent(notify);

  // Opening the tab reads the list. It selects nothing unless the automatic Xprinter 80 rule allows it.
  useEffect(() => {
    let cancelled = false;
    void scanAndAutoBind().then(({ scan: result, bound }) => {
      if (cancelled) {
        return;
      }
      setScan(result);
      setBusy(false);
      if (bound) {
        report(bound, `تم التعرف على Xprinter 80: ${bound.name}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [bridgeUrl]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    const result = await scanConnectedPrinters();
    setScan(result);
    if (result.status === "listed") {
      notify(await saveConnectedPrinters(result.printers), `تم تحديث القائمة. عدد الطابعات: ${result.printers.length}`);
    }
  }

  async function select(printer: ConnectedPrinter, printers: ConnectedPrinter[]) {
    notify(await selectConnectedPrinter(printer, printers), `طابعة الإيصالات الآن: ${printer.name}`);
  }

  async function saveManual(name: string) {
    notify(await registerPrinterName({ name, transport: "unknown" }, "manual"), `طابعة الإيصالات الآن: ${name}`);
    setManual("");
  }

  const printers = scan?.status === "listed" ? scan.printers : [];
  const isSelected = (name: string) => selected !== "" && name.toLowerCase() === selected.toLowerCase();
  const selectedHere = printers.some((printer) => isSelected(printer.name));
  const locked = busy || pending;

  return (
    <section className="rounded-2xl border border-line bg-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
        <h2 className="text-base font-semibold">الطابعات المتصلة بالكمبيوتر</h2>
        <button type="button" disabled={locked} onClick={() => void run(refresh)} className={secondaryButton}>
          <Icon icon={RefreshCw} />
          {busy ? "جارٍ التحديث..." : "تحديث الطابعات المتصلة"}
        </button>
      </header>
      <div className="grid gap-4 px-4 py-4 sm:px-5">
        {selected ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="status">
              <p className={selectedHere ? "rounded-xl bg-emerald-50 px-3 py-2 font-medium text-emerald-800" : "font-medium"}>
                {selectedHere && isXprinter80(selected) ? "تم التعرف على Xprinter 80: " : "الطابعة المختارة: "}
                <bdi dir="ltr">{selected}</bdi>
              </p>
              {scan?.status === "listed" && !selectedHere ? (
                <p className="text-warning">هذه الطابعة غير موجودة على هذا الكمبيوتر. اختر طابعة من القائمة.</p>
              ) : null}
            </div>
            {active ? (
              <button type="button" disabled={locked || testing} onClick={() => onTest(active)} className={secondaryButton}>
                <Icon icon={Printer} />
                طباعة تجريبية
              </button>
            ) : null}
          </div>
        ) : null}

        {scan?.status === "listed" ? (
          printers.length === 0 ? (
            <p>الوكيل يعمل، لكن لا توجد طابعات على هذا الكمبيوتر. وصّل الطابعة ثم حدّث القائمة.</p>
          ) : (
            <div className="grid gap-2">
              {selected ? null : <p>اختر الطابعة التي تطبع عليها الإيصالات:</p>}
              <ul className="grid gap-2 sm:grid-cols-2">
                {printers.map((printer) => {
                  const current = isSelected(printer.name);
                  const status = connectedStatus(printer.status);
                  return (
                    <li key={printer.name}>
                      <button
                        type="button"
                        aria-pressed={current}
                        disabled={locked}
                        onClick={() => {
                          if (!current) {
                            void run(() => select(printer, printers));
                          }
                        }}
                        className={`flex h-full min-h-11 w-full items-start gap-3 rounded-xl border p-3 text-start disabled:opacity-60 ${
                          current ? "border-accent ring-1 ring-accent" : "border-line hover:border-zinc-400"
                        }`}
                      >
                        <Icon icon={TRANSPORT_ICONS[printer.transport]} size={20} />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium [overflow-wrap:anywhere]">
                            <bdi dir="ltr">{printer.name}</bdi>
                          </span>
                          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            <span className={`rounded-full px-2.5 py-0.5 font-medium ${TRANSPORT_CLASSES[printer.transport]}`}>
                              {TRANSPORT_LABELS[printer.transport]}
                            </span>
                            {printer.port ? (
                              <bdi dir="ltr" className="text-muted">
                                {printer.port}
                              </bdi>
                            ) : null}
                            <span className={STATUS_TONES[status.tone]}>{status.label}</span>
                            {printer.isDefault ? <span className="text-muted">الافتراضية في ويندوز</span> : null}
                          </span>
                        </span>
                        {current ? <Icon icon={CircleCheck} size={20} /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        ) : null}

        {scan && scan.status !== "listed" ? (
          <>
            <div role="status">
              <p className="font-medium">
                {scan.status === "unreachable" ? (
                  <>
                    وكيل الطباعة لا يعمل على هذا الجهاز (<bdi dir="ltr">{new URL(normalizeBridgeUrl(bridgeUrl)).host}</bdi>).
                  </>
                ) : (
                  "وكيل الطباعة يعمل، لكنه لا يعرض قائمة الطابعات."
                )}
              </p>
              <p className="mt-1 text-muted">
                المتصفح لا يستطيع قراءة طابعات USB أو البلوتوث مباشرة، بل يقرؤها الوكيل. شغّل الوكيل ثم حدّث القائمة، أو
                اكتب الاسم كما يظهر في إعدادات ويندوز ← الطابعات والماسحات الضوئية.
              </p>
            </div>
            <form
              className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"
              onSubmit={(event) => {
                event.preventDefault();
                const name = manual.trim();
                if (name) {
                  void run(() => saveManual(name));
                }
              }}
            >
              <Field label="اسم الطابعة في ويندوز">
                <input
                  dir="ltr"
                  value={manual}
                  placeholder={selected || "Xprinter XP-80C"}
                  onChange={(event) => setManual(event.target.value)}
                  className={fieldClass}
                />
              </Field>
              <button type="submit" disabled={locked || !manual.trim()} className={primaryButton}>
                حفظ الاسم
              </button>
            </form>
            {active ? (
              <div className="grid gap-2">
                <p className="text-muted">
                  أو اطبع بلا وكيل. يظهر مربع الطباعة من المتصفح، إلا إذا شُغّل Chrome بالخيار{" "}
                  <bdi dir="ltr">--kiosk-printing</bdi>.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={locked || active.connection_type === "browser_iframe"}
                    onClick={() =>
                      void onPersist((current) => ({
                        ...current,
                        printers: upsertPrinter(current.printers, { ...active, connection_type: "browser_iframe" }),
                      }))
                    }
                    className={secondaryButton}
                  >
                    <Icon icon={AppWindow} />
                    {active.connection_type === "browser_iframe" ? "طباعة المتصفح مفعّلة" : "استخدام طباعة المتصفح"}
                  </button>
                  <button
                    type="button"
                    disabled={locked || !settings.auto_print}
                    onClick={() => void onPersist((current) => ({ ...current, auto_print: false }))}
                    className={secondaryButton}
                  >
                    <Icon icon={BellOff} />
                    {settings.auto_print ? "إيقاف الطباعة التلقائية" : "الطباعة التلقائية متوقفة"}
                  </button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
        <Switch
          label="اختيار Xprinter 80 تلقائياً عند فتح الكاشير"
          checked={settings.auto_detect_installed_printer}
          disabled={pending}
          onChange={(auto_detect_installed_printer) =>
            void onPersist((current) => ({ ...current, auto_detect_installed_printer }))
          }
        />
      </div>
    </section>
  );
}
