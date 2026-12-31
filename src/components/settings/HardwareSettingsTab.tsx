"use client";

import { useState } from "react";
import {
  Archive,
  FileText,
  Link2,
  Play,
  ReceiptText,
  ScanBarcode,
  Tag,
  Unlink,
  type LucideIcon,
} from "lucide-react";

import { SettingsFeedback, SettingsSection } from "@/components/settings/SettingsSection";
import { Icon } from "@/components/ui/Icon";
import { capabilityBadges } from "@/lib/hardware/capabilities";
import { openCashDrawer } from "@/lib/hardware/cashDrawer";
import {
  forgetConnectedRole,
  pairHardwareRole,
} from "@/lib/hardware/pairing";
import { persistHardwareConfig } from "@/lib/hardware/persist";
import { printBarcodeLabel, printLargeDocument, printThermalReceipt } from "@/lib/hardware/printerManager";
import { simulateBarcodeScan } from "@/lib/hardware/barcodeScanner";
import {
  forgetHardwareRole,
  loadHardwareLog,
  updateHardwareRole,
} from "@/lib/hardware/storage";
import type { HardwareRole, HardwareTransport } from "@/lib/hardware/types";
import { HARDWARE_ROLES, HARDWARE_TRANSPORTS } from "@/lib/hardware/types";
import { createClient } from "@/lib/supabase/client";
import { useHardware } from "@/providers/HardwareProvider";

const ROLE_LABELS: Record<HardwareRole, string> = {
  thermal_80mm: "طابعة حرارية",
  label_printer: "طابعة ملصقات",
  large_a4: "طابعة المستندات",
  cash_drawer: "درج النقد",
  barcode_scanner: "قارئ الباركود",
};

const ROLE_ICONS: Record<HardwareRole, LucideIcon> = {
  thermal_80mm: ReceiptText,
  label_printer: Tag,
  large_a4: FileText,
  cash_drawer: Archive,
  barcode_scanner: ScanBarcode,
};

const TRANSPORT_LABELS: Record<HardwareTransport, string> = {
  usb: "منفذ مباشر",
  bluetooth: "بلوتوث",
  serial: "منفذ تسلسلي",
  browser: "المتصفح",
};

export function HardwareSettingsTab() {
  const { registry, capabilities, refresh } = useHardware();
  const [message, setMessage] = useState<string | null>(null);
  const [pendingRole, setPendingRole] = useState<HardwareRole | null>(null);
  const badges = capabilityBadges(capabilities);
  const log = loadHardwareLog();

  async function handlePair(role: HardwareRole) {
    setPendingRole(role);
    const result = await pairHardwareRole(role, registry[role].transport);
    await persistHardwareConfig(createClient());
    setPendingRole(null);
    setMessage(result.message);
    refresh();
  }

  async function handleForget(role: HardwareRole) {
    forgetConnectedRole(role);
    forgetHardwareRole(role);
    await persistHardwareConfig(createClient());
    setMessage("تم إلغاء ربط الجهاز.");
    refresh();
  }

  async function handleTest(role: HardwareRole) {
    setPendingRole(role);
    if (role === "thermal_80mm") {
      const result = await printThermalReceipt(["اختبار طابعة حرارية", "منظومة"]);
      setMessage(result.message);
    } else if (role === "label_printer") {
      const result = await printBarcodeLabel({
        name: "صنف تجريبي",
        barcode: "1234567890123",
        priceLabel: "1.000",
      });
      setMessage(result.message);
    } else if (role === "large_a4") {
      const result = await printLargeDocument();
      setMessage(result.message);
    } else if (role === "cash_drawer") {
      const result = await openCashDrawer();
      setMessage(result.message);
    } else {
      simulateBarcodeScan("1234567890123");
      setMessage("تمت محاكاة مسح الباركود. جرّبه في نقطة البيع.");
    }
    setPendingRole(null);
  }

  return (
    <div className="space-y-6">
      <SettingsSection
        title="الأجهزة والطابعات"
        description="تُحفظ طريقة الاتصال على هذا الجهاز، وعند تعذّرها تُستخدم طباعة المتصفح."
        flush
      >
        <div className="table-scroll">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="py-3 text-start">الجهاز</th>
                <th className="py-3 text-start">طريقة الاتصال</th>
                <th className="py-3 text-end">
                  <span className="sr-only">إجراءات</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {HARDWARE_ROLES.map((role) => {
                const device = registry[role].device;
                return (
                  <tr key={role} className="border-t border-zinc-200/80">
                    <td className="py-3.5">
                      <div className="flex items-center gap-3">
                        <Icon icon={ROLE_ICONS[role]} className="text-zinc-500" />
                        <div className="min-w-0">
                          <p className="font-medium whitespace-nowrap">{ROLE_LABELS[role]}</p>
                          <p className="max-w-56 truncate text-zinc-500" title={device?.id}>
                            {device ? device.name || "جهاز مربوط" : "غير مربوط"}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5">
                      <select
                        aria-label={`طريقة اتصال ${ROLE_LABELS[role]}`}
                        value={registry[role].transport}
                        onChange={(event) => {
                          updateHardwareRole(role, {
                            transport: event.target.value as HardwareTransport,
                            device: registry[role].device,
                          });
                          refresh();
                        }}
                        className="app-field min-h-10 w-40"
                      >
                        {HARDWARE_TRANSPORTS.map((transport) => (
                          <option key={transport} value={transport}>
                            {TRANSPORT_LABELS[transport]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={pendingRole === role}
                          onClick={() => {
                            void handlePair(role);
                          }}
                          className="btn-secondary btn-row"
                        >
                          <Icon icon={Link2} size="sm" />
                          ربط
                        </button>
                        <button
                          type="button"
                          disabled={pendingRole === role}
                          onClick={() => {
                            void handleTest(role);
                          }}
                          className="btn-ghost btn-row"
                        >
                          <Icon icon={Play} size="sm" className="rtl:-scale-x-100" />
                          اختبار
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void handleForget(role);
                          }}
                          aria-label={`إلغاء ربط ${ROLE_LABELS[role]}`}
                          title="إلغاء الربط"
                          className="btn-icon size-10 min-h-10"
                        >
                          <Icon icon={Unlink} size="sm" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {message ? (
          <div className="border-t border-zinc-200/80 px-6 py-4">
            <SettingsFeedback success={message} />
          </div>
        ) : null}
      </SettingsSection>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <SettingsSection title="دعم المتصفح" flush>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-zinc-100">
              {badges.map((badge) => (
                <tr key={badge.id}>
                  <td className="py-3.5 text-zinc-500">{badge.label}</td>
                  <td
                    className={`py-3.5 text-end ${
                      badge.available ? "font-medium text-zinc-900" : "text-zinc-500"
                    }`}
                  >
                    {badge.available ? "متاح" : "غير متاح"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </SettingsSection>

        <SettingsSection title="آخر نشاط للأجهزة">
          {log.length > 0 ? (
            <ul className="-my-2 divide-y divide-zinc-100 text-zinc-600">
              {log.slice(0, 6).map((entry) => (
                <li key={`${entry.at}-${entry.message}`} className="py-2.5">
                  {entry.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-zinc-500">لا يوجد نشاط بعد.</p>
          )}
        </SettingsSection>
      </div>
    </div>
  );
}
