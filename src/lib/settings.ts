import { CAFE_ADDRESS, CAFE_NAME } from "@/lib/cafe";
import { readJson, writeJson } from "@/lib/json-store";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { pickRemoteOrCache } from "@/lib/sync-logic";
import { commitOp, deviceId, pendingOf } from "@/lib/syncEngine";

export const SETTINGS_KEY = "cafe7070.settings";
export const SETTINGS_CHANGED_EVENT = "cafe7070-settings-changed";

export type PaperWidth = "80mm" | "58mm";
export type PrintMode = "silent_bridge" | "network_escpos" | "browser_silent_iframe" | "disabled";
export type PrintCopies = 1 | 2 | 3;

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
  printer_host: string;
  printer_port: number;
  print_copies: PrintCopies;
  auto_cut: boolean;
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
  print_mode: "silent_bridge",
  print_bridge_url: DEFAULT_PRINT_BRIDGE_URL,
  printer_host: "192.168.1.50",
  printer_port: 9100,
  print_copies: 1,
  auto_cut: true,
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

function nestedFlag(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  const row = asRecord(value);
  if (typeof row.enabled === "boolean") {
    return row.enabled;
  }
  return fallback;
}

function nestedName(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  const name = String(asRecord(value).name ?? "").trim();
  return name || fallback;
}

export function mapPrintMode(source: Record<string, unknown>): PrintMode {
  const mode = String(source.print_mode ?? "");
  if (mode === "disabled") {
    return "disabled";
  }
  if (mode === "network_escpos") {
    return "network_escpos";
  }
  if (mode === "browser_silent_iframe" || mode === "iframe") {
    return "browser_silent_iframe";
  }
  if (mode === "silent_bridge" || mode === "silent_print") {
    return "silent_bridge";
  }
  return source.silent_print === false ? "browser_silent_iframe" : "silent_bridge";
}

function mapCopies(value: unknown): PrintCopies {
  const copies = Number(value);
  if (copies === 2 || copies === 3) {
    return copies;
  }
  return 1;
}

function mapPort(value: unknown): number {
  const port = Number(value);
  if (Number.isInteger(port) && port > 0 && port <= 65535) {
    return port;
  }
  return 9100;
}

export function mapSettings(row: unknown): CafeSettings {
  const data = asRecord(row);
  const nested = asRecord(data.settings ?? data.payload ?? data.value);
  const invoice = asRecord(data.invoice_settings ?? nested.invoice_settings);
  const hardware = asRecord(data.hardware_settings ?? nested.hardware_settings);
  const source = { ...DEFAULT_SETTINGS, ...data, ...nested, ...invoice, ...hardware } as Record<string, unknown>;
  const print_mode = mapPrintMode(source);
  return {
    business_name: String(source.business_name ?? DEFAULT_SETTINGS.business_name).trim() || DEFAULT_SETTINGS.business_name,
    address: String(source.address ?? DEFAULT_SETTINGS.address).trim() || DEFAULT_SETTINGS.address,
    phone: String(source.phone ?? ""),
    tax_id: String(source.tax_id ?? source.tax_number ?? ""),
    currency: String(source.currency ?? DEFAULT_SETTINGS.currency).trim() || DEFAULT_SETTINGS.currency,
    receipt_printer: nestedName(source.receipt_printer, DEFAULT_SETTINGS.receipt_printer),
    label_printer: nestedName(source.label_printer, DEFAULT_SETTINGS.label_printer),
    barcode_scanner: nestedFlag(source.barcode_scanner, true),
    cash_drawer: nestedFlag(source.cash_drawer, true),
    silent_print: print_mode === "silent_bridge" || print_mode === "network_escpos",
    print_mode,
    print_bridge_url:
      String(source.print_bridge_url ?? DEFAULT_PRINT_BRIDGE_URL).trim() || DEFAULT_PRINT_BRIDGE_URL,
    printer_host: String(source.printer_host ?? DEFAULT_SETTINGS.printer_host).trim() || DEFAULT_SETTINGS.printer_host,
    printer_port: mapPort(source.printer_port),
    print_copies: mapCopies(source.print_copies),
    auto_cut: source.auto_cut !== false,
    header_text: String(source.header_text ?? DEFAULT_SETTINGS.header_text),
    footer_text: String(source.footer_text ?? DEFAULT_SETTINGS.footer_text),
    paper_width: source.paper_width === "58mm" ? "58mm" : "80mm",
    show_address: source.show_address !== false,
    show_phone: source.show_phone !== false,
    show_tax: source.show_tax !== false,
    show_cashier: source.show_cashier !== false,
    show_payment_breakdown: source.show_payment_breakdown !== false,
    auto_print: source.auto_print !== false && print_mode !== "disabled",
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
  const op_key = meta?.op_key?.trim() || crypto.randomUUID();
  const device_id = meta?.device_id?.trim() || deviceId();
  return callRpc("cafe_save_settings", [
    { p_payload: { ...settings, idempotency_key: op_key, op_key, device_id } },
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

export async function saveSettings(settings: CafeSettings): Promise<{ settings: CafeSettings; synced: boolean; error: string | null }> {
  const next = writeSettings(settings, true);
  const result = await commitOp({
    type: "settings",
    payload: next,
    op_key: crypto.randomUUID(),
    entity_id: "settings",
  });
  return { settings: next, synced: result.synced, error: result.error };
}

export function subscribeSettings(onChange: () => void): () => void {
  return subscribeEvent(SETTINGS_CHANGED_EVENT, onChange);
}
