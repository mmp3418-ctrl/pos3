import { CAFE_ADDRESS, CAFE_NAME } from "@/lib/cafe";
import { readJson, writeJson } from "@/lib/json-store";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { pickRemoteOrCache } from "@/lib/sync-logic";
import { enqueueOp, pendingOf } from "@/lib/syncEngine";

export const SETTINGS_KEY = "cafe7070.settings";
export const SETTINGS_CHANGED_EVENT = "cafe7070-settings-changed";

export type PaperWidth = "80mm" | "58mm";
export type PrintMode = "silent_print" | "iframe";

export const DEFAULT_PRINT_BRIDGE_URL = "http://127.0.0.1:9100";

export type CafeSettings = {
  business_name: string;
  address: string;
  phone: string;
  tax_id: string;
  currency: string;
  receipt_printer: string;
  label_printer: string;
  barcode_scanner: boolean;
  cash_drawer: boolean;
  silent_print: boolean;
  print_mode: PrintMode;
  print_bridge_url: string;
  header_text: string;
  footer_text: string;
  paper_width: PaperWidth;
  show_address: boolean;
  show_phone: boolean;
  show_tax: boolean;
  show_cashier: boolean;
  show_payment_breakdown: boolean;
  auto_print: boolean;
};

export const DEFAULT_SETTINGS: CafeSettings = {
  business_name: CAFE_NAME,
  address: CAFE_ADDRESS,
  phone: "",
  tax_id: "",
  currency: "د.ل",
  receipt_printer: "طابعة إيصالات 80mm",
  label_printer: "Xprinter XP-246B",
  barcode_scanner: true,
  cash_drawer: true,
  silent_print: true,
  print_mode: "silent_print",
  print_bridge_url: DEFAULT_PRINT_BRIDGE_URL,
  header_text: "أهلاً بكم في كافيه 7070",
  footer_text: "شكراً لزيارتكم",
  paper_width: "80mm",
  show_address: true,
  show_phone: true,
  show_tax: true,
  show_cashier: true,
  show_payment_breakdown: true,
  auto_print: true,
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function mapPrintMode(source: Record<string, unknown>): PrintMode {
  if (source.print_mode === "iframe") {
    return "iframe";
  }
  if (source.print_mode === "silent_print") {
    return "silent_print";
  }
  return source.silent_print === false ? "iframe" : "silent_print";
}

export function mapSettings(row: unknown): CafeSettings {
  const data = asRecord(row);
  const nested = asRecord(data.settings ?? data.payload ?? data.value);
  const source = { ...DEFAULT_SETTINGS, ...data, ...nested } as Record<string, unknown>;
  return {
    business_name: String(source.business_name ?? DEFAULT_SETTINGS.business_name).trim() || DEFAULT_SETTINGS.business_name,
    address: String(source.address ?? DEFAULT_SETTINGS.address).trim() || DEFAULT_SETTINGS.address,
    phone: String(source.phone ?? ""),
    tax_id: String(source.tax_id ?? ""),
    currency: String(source.currency ?? DEFAULT_SETTINGS.currency).trim() || DEFAULT_SETTINGS.currency,
    receipt_printer: String(source.receipt_printer ?? DEFAULT_SETTINGS.receipt_printer),
    label_printer: String(source.label_printer ?? DEFAULT_SETTINGS.label_printer),
    barcode_scanner: source.barcode_scanner !== false,
    cash_drawer: source.cash_drawer !== false,
    silent_print: mapPrintMode(source) === "silent_print",
    print_mode: mapPrintMode(source),
    print_bridge_url:
      String(source.print_bridge_url ?? DEFAULT_PRINT_BRIDGE_URL).trim() || DEFAULT_PRINT_BRIDGE_URL,
    header_text: String(source.header_text ?? DEFAULT_SETTINGS.header_text),
    footer_text: String(source.footer_text ?? DEFAULT_SETTINGS.footer_text),
    paper_width: source.paper_width === "58mm" ? "58mm" : "80mm",
    show_address: source.show_address !== false,
    show_phone: source.show_phone !== false,
    show_tax: source.show_tax !== false,
    show_cashier: source.show_cashier !== false,
    show_payment_breakdown: source.show_payment_breakdown !== false,
    auto_print: source.auto_print === true,
  };
}

export function readSettings(): CafeSettings {
  return mapSettings(readJson(SETTINGS_KEY, DEFAULT_SETTINGS));
}

export function writeSettings(settings: CafeSettings, broadcast = true): CafeSettings {
  const next = mapSettings(settings);
  writeJson(SETTINGS_KEY, next);
  if (broadcast) {
    emitEvent(SETTINGS_CHANGED_EVENT);
  }
  return next;
}

export async function sendSettings(
  settings: CafeSettings,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  return callRpc("cafe_save_settings", [
    {
      p_business_name: settings.business_name,
      p_address: settings.address,
      p_phone: settings.phone,
      p_tax_id: settings.tax_id,
      p_currency: settings.currency,
      p_op_key: meta?.op_key,
      p_device_id: meta?.device_id,
      p_payload: settings,
    },
    { p_payload: { ...settings, op_key: meta?.op_key, device_id: meta?.device_id } },
    settings,
  ]);
}

export async function fetchSettings(): Promise<CafeSettings> {
  const cached = readSettings();
  const pending = pendingOf("settings");
  const result = await fetchTable("cafe_settings");
  const remoteRows = pickRemoteOrCache(result, [cached], (row) => mapSettings(row));
  const remote = remoteRows[0] ?? cached;
  const next = pending.length ? mapSettings(pending[pending.length - 1]?.payload) : remote;
  return writeSettings(next, true);
}

export function saveSettings(settings: CafeSettings): CafeSettings {
  const next = writeSettings(settings, true);
  enqueueOp({
    type: "settings",
    payload: next,
    op_key: crypto.randomUUID(),
    entity_id: "settings",
  });
  return next;
}

export function subscribeSettings(onChange: () => void): () => void {
  return subscribeEvent(SETTINGS_CHANGED_EVENT, onChange);
}
