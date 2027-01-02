"use client";

import { AppWindow, Bluetooth, MonitorCheck, Network, PlugZap, Printer, Receipt, Server, Tags, Usb } from "lucide-react";
import { useRef, useState } from "react";

import { LabelPreview } from "@/components/receipt/LabelPreview";
import { ReceiptPreview, sampleSale } from "@/components/receipt/ReceiptPreview";
import { ChoiceCards, Field, fieldClass, primaryButton, secondaryButton, Segmented, Switch } from "@/components/ui/controls";
import { Drawer } from "@/components/ui/Drawer";
import { Icon } from "@/components/ui/Icon";
import { pickBluetoothDevice, pickUsbPrinter, readDeviceSupport } from "@/lib/device-support";
import { printLabelSample, printSaleReceipt, testPrinterConnection } from "@/lib/print";
import {
  healthEndpoint,
  printEndpoint,
  validatePrinter,
  type PrinterConnection,
  type PrinterErrors,
  type PrinterProfile,
  type PrinterTechnology,
} from "@/lib/printers";
import { applyPrinter, type CafeSettings } from "@/lib/settings";

const TECHNOLOGIES: Array<{ value: PrinterTechnology; title: string; hint: string; icon: typeof Receipt }> = [
  { value: "thermal", title: "حرارية", hint: "إيصالات الكاشير", icon: Receipt },
  { value: "label_thermal", title: "ملصقات حرارية", hint: "ملصقات وباركود", icon: Tags },
];

const CONNECTIONS: Array<{ value: PrinterConnection; title: string; hint: string; icon: typeof Receipt }> = [
  { value: "os_agent", title: "مثبتة في ويندوز", hint: "عبر تعريف الطابعة والوكيل", icon: MonitorCheck },
  { value: "usb", title: "USB", hint: "طابعة موصولة بهذا الجهاز", icon: Usb },
  { value: "bluetooth", title: "بلوتوث", hint: "طابعة مقترنة لاسلكياً", icon: Bluetooth },
  { value: "network", title: "شبكة / LAN", hint: "عنوان IP ومنفذ 9100", icon: Network },
  { value: "bridge_silent", title: "وكيل طباعة محلي", hint: "طباعة صامتة بلا نوافذ", icon: Server },
  { value: "browser_iframe", title: "طباعة المتصفح", hint: "بلا برامج إضافية", icon: AppWindow },
];

export function PrinterDrawer({
  initial,
  isNew,
  isActive,
  settings,
  username,
  pending,
  onClose,
  onSave,
}: {
  initial: PrinterProfile;
  isNew: boolean;
  isActive: boolean;
  settings: CafeSettings;
  username: string;
  pending: boolean;
  onClose: () => void;
  onSave: (printer: PrinterProfile, makeActive: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [makeActive, setMakeActive] = useState(isActive);
  const [errors, setErrors] = useState<PrinterErrors>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sampleRef = useRef<HTMLDivElement>(null);
  const support = readDeviceSupport();
  const connection = draft.connection_type;
  const viaAgent = connection !== "browser_iframe";

  function patch(changes: Partial<PrinterProfile>) {
    setDraft((current) => ({ ...current, ...changes }));
    setErrors({});
    setStatus(null);
  }

  function checked(): PrinterProfile | null {
    const found = validatePrinter(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setStatus("راجع الحقول المحددة.");
      return null;
    }
    return {
      ...draft,
      name: draft.name.trim(),
      detected_os_name: draft.detected_os_name.trim(),
      network: { ...draft.network, host: draft.network.host.trim() },
      bridge_url: printEndpoint(draft.bridge_url),
      health_url: draft.bridge_url === initial.bridge_url ? draft.health_url : healthEndpoint(draft.bridge_url),
    };
  }

  async function run(action: (printer: PrinterProfile) => Promise<string>) {
    const printer = checked();
    if (!printer || busy) {
      return;
    }
    setBusy(true);
    setStatus("جارٍ التنفيذ...");
    try {
      setStatus(await action(printer));
    } finally {
      setBusy(false);
    }
  }

  async function trial(printer: PrinterProfile): Promise<string> {
    const result =
      printer.technology === "label_thermal"
        ? await printLabelSample({ settings, printer, node: sampleRef.current })
        : await printSaleReceipt({ sale: sampleSale(username), settings, printer, node: sampleRef.current });
    return result.notice ?? (viaAgent ? "استلم الوكيل المهمة. تحقق من خروج الورقة." : "فُتحت الطباعة من المتصفح.");
  }

  async function scanBluetooth() {
    const result = await pickBluetoothDevice();
    if (!result.ok) {
      setStatus(result.error);
      return;
    }
    patch({ bluetooth: { ...draft.bluetooth, device_id: result.id, device_name: result.name || draft.bluetooth.device_name } });
  }

  async function scanUsb() {
    const result = await pickUsbPrinter();
    if (!result.ok) {
      setStatus(result.error);
      return;
    }
    patch({
      usb: {
        port_name: draft.usb.port_name || result.name,
        vendor_id: result.vendor_id,
        product_id: result.product_id,
      },
    });
  }

  return (
    <Drawer
      title={isNew ? "إضافة طابعة" : "تعديل الطابعة"}
      onClose={onClose}
      footer={
        <div className="grid gap-3">
          <p role="status" className={status ? "text-sm text-muted" : "sr-only"}>
            {status}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(async (printer) => (await testPrinterConnection(printer)).message)}
              className={secondaryButton}
            >
              <Icon icon={PlugZap} />
              اختبار الاتصال
            </button>
            <button type="button" disabled={busy} onClick={() => void run(trial)} className={secondaryButton}>
              <Icon icon={Printer} />
              طباعة تجريبية
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                const printer = checked();
                if (printer) {
                  onSave(printer, makeActive);
                }
              }}
              className={`${primaryButton} col-span-2`}
            >
              {pending ? "جارٍ الحفظ..." : "حفظ الطابعة"}
            </button>
          </div>
        </div>
      }
    >
      <div className="grid gap-6">
        <Field label="اسم الطابعة" error={errors.name}>
          <input
            value={draft.name}
            aria-invalid={Boolean(errors.name)}
            placeholder="مثال: طابعة الكاشير"
            onChange={(event) => patch({ name: event.target.value })}
            className={fieldClass}
          />
        </Field>
        <ChoiceCards
          label="نوع الطباعة"
          name="technology"
          value={draft.technology}
          options={TECHNOLOGIES}
          onChange={(technology) => patch({ technology, role: technology === "label_thermal" ? "label" : "receipt" })}
        />
        <ChoiceCards
          label="طريقة الاتصال"
          name="connection"
          value={connection}
          options={CONNECTIONS}
          onChange={(connection_type) => patch({ connection_type })}
        />

        {connection === "os_agent" ? (
          <Field
            label="اسم الطابعة في ويندوز"
            error={errors.detected_os_name}
            hint="مطابق تماماً لما يظهر في إعدادات ويندوز."
          >
            <input
              dir="ltr"
              value={draft.detected_os_name}
              aria-invalid={Boolean(errors.detected_os_name)}
              placeholder="Xprinter XP-80C"
              onChange={(event) => patch({ detected_os_name: event.target.value, os_transport: "unknown" })}
              className={fieldClass}
            />
          </Field>
        ) : null}

        {connection === "bluetooth" ? (
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="اسم الجهاز" error={errors.bluetooth}>
                <input
                  dir="ltr"
                  value={draft.bluetooth.device_name}
                  aria-invalid={Boolean(errors.bluetooth)}
                  onChange={(event) => patch({ bluetooth: { ...draft.bluetooth, device_name: event.target.value } })}
                  className={fieldClass}
                />
              </Field>
              <Field label="معرّف الجهاز أو MAC">
                <input
                  dir="ltr"
                  value={draft.bluetooth.device_id}
                  onChange={(event) => patch({ bluetooth: { ...draft.bluetooth, device_id: event.target.value } })}
                  className={fieldClass}
                />
              </Field>
            </div>
            {support.bluetooth ? (
              <button type="button" onClick={() => void scanBluetooth()} className={`${secondaryButton} justify-self-start`}>
                <Icon icon={Bluetooth} />
                البحث عن جهاز
              </button>
            ) : (
              <p className="text-muted">البحث عبر البلوتوث يحتاج Chrome أو Edge مع HTTPS. أدخل البيانات يدوياً.</p>
            )}
          </div>
        ) : null}

        {connection === "usb" ? (
          <div className="grid gap-4">
            <Field label="اسم الطابعة في النظام أو المنفذ" hint="اتركه فارغاً لاستخدام الطابعة الافتراضية في الوكيل.">
              <input
                dir="ltr"
                value={draft.usb.port_name}
                placeholder="XP-80 / USB001"
                onChange={(event) => patch({ usb: { ...draft.usb, port_name: event.target.value } })}
                className={fieldClass}
              />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="VID (اختياري)" error={errors.vendor_id}>
                <input
                  dir="ltr"
                  value={draft.usb.vendor_id}
                  aria-invalid={Boolean(errors.vendor_id)}
                  onChange={(event) => patch({ usb: { ...draft.usb, vendor_id: event.target.value } })}
                  className={fieldClass}
                />
              </Field>
              <Field label="PID (اختياري)" error={errors.product_id}>
                <input
                  dir="ltr"
                  value={draft.usb.product_id}
                  aria-invalid={Boolean(errors.product_id)}
                  onChange={(event) => patch({ usb: { ...draft.usb, product_id: event.target.value } })}
                  className={fieldClass}
                />
              </Field>
            </div>
            {support.usb ? (
              <button type="button" onClick={() => void scanUsb()} className={`${secondaryButton} justify-self-start`}>
                <Icon icon={Usb} />
                قراءة بيانات طابعة USB
              </button>
            ) : (
              <p className="text-muted">
                {support.serial
                  ? "هذا المتصفح يدعم المنافذ التسلسلية فقط. أدخل بيانات USB يدوياً."
                  : "هذا المتصفح لا يدعم WebUSB. أدخل البيانات يدوياً."}
              </p>
            )}
          </div>
        ) : null}

        {connection === "network" ? (
          <div className="grid grid-cols-[1fr_7rem] gap-4">
            <Field label="عنوان IP أو المضيف" error={errors.host}>
              <input
                dir="ltr"
                value={draft.network.host}
                aria-invalid={Boolean(errors.host)}
                placeholder="192.168.1.50"
                onChange={(event) => patch({ network: { ...draft.network, host: event.target.value } })}
                className={fieldClass}
              />
            </Field>
            <Field label="المنفذ" error={errors.port}>
              <input
                dir="ltr"
                inputMode="numeric"
                value={draft.network.port || ""}
                aria-invalid={Boolean(errors.port)}
                onChange={(event) =>
                  patch({ network: { ...draft.network, port: Number(event.target.value.replace(/\D/g, "")) } })
                }
                className={`${fieldClass} tabular-nums`}
              />
            </Field>
          </div>
        ) : null}

        {viaAgent ? (
          <Field
            label="رابط وكيل الطباعة"
            error={errors.bridge_url}
            hint={
              connection === "bridge_silent"
                ? "برنامج يعمل على جهاز الكاشير ويستقبل المهام."
                : "المتصفح لا يرسل إلى هذه الطابعة مباشرة، فيمررها الوكيل على هذا الجهاز."
            }
          >
            <input
              dir="ltr"
              value={draft.bridge_url}
              aria-invalid={Boolean(errors.bridge_url)}
              onChange={(event) => patch({ bridge_url: event.target.value })}
              className={fieldClass}
            />
          </Field>
        ) : (
          <p className="text-muted">يظهر مربع الطباعة في المتصفح قبل كل إيصال، إلا إذا شُغّل Chrome بوضع kiosk-printing.</p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Segmented
            label="عرض الورق"
            name="paper"
            value={draft.paper_mm}
            options={[
              [80, "80mm"],
              [58, "58mm"],
            ]}
            onChange={(paper_mm) => patch({ paper_mm })}
          />
          <Segmented
            label="عدد النسخ"
            name="copies"
            value={draft.copies}
            options={[
              [1, "1"],
              [2, "2"],
              [3, "3"],
            ]}
            onChange={(copies) => patch({ copies })}
          />
        </div>
        <Segmented
          label="الاستخدام الافتراضي"
          name="role"
          value={draft.role}
          options={[
            ["receipt", "إيصالات"],
            ["label", "ملصقات"],
          ]}
          onChange={(role) => patch({ role })}
        />
        <div className="divide-y divide-zinc-100">
          <Switch label="الطابعة مفعّلة" checked={draft.enabled} onChange={(enabled) => patch({ enabled })} />
          {draft.role === "receipt" ? (
            <Switch
              label="الطابعة النشطة للكاشير"
              checked={makeActive && draft.enabled}
              disabled={isActive || !draft.enabled}
              onChange={setMakeActive}
            />
          ) : null}
          {viaAgent ? (
            <Switch label="قص الورق تلقائياً" checked={draft.auto_cut} onChange={(auto_cut) => patch({ auto_cut })} />
          ) : null}
          {viaAgent && draft.role === "receipt" ? (
            <Switch
              label="فتح درج النقد"
              hint="عند البيع النقدي فقط"
              checked={draft.open_drawer}
              onChange={(open_drawer) => patch({ open_drawer })}
            />
          ) : null}
        </div>
      </div>
      <div className="hidden">
        <div ref={sampleRef}>
          {draft.technology === "label_thermal" ? (
            <LabelPreview paperMm={draft.paper_mm} />
          ) : (
            <ReceiptPreview settings={applyPrinter(settings, draft)} sale={sampleSale(username)} />
          )}
        </div>
      </div>
    </Drawer>
  );
}
