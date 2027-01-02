import { CAFE_ADDRESS, CAFE_NAME } from "@/lib/cafe";
import { readJson, writeJson } from "@/lib/json-store";
import {
  activeReceiptPrinter,
  DEFAULT_PRINT_BRIDGE_URL,
  legacyPrinters,
  mapCopies,
  mapPort,
  mapPrinters,
  parseConnectedPrinters,
  selectedOsPrinter,
  type ConnectedPrinter,
  type PrinterCopies,
  type PrinterProfile,
} from "@/lib/printers";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { pickRemoteOrCache } from "@/lib/sync-logic";
import { commitOp, deviceId, pendingOf } from "@/lib/syncEngine";

export const SETTINGS_KEY = "cafe7070.settings";
export const SETTINGS_CHANGED_EVENT = "cafe7070-settings-changed";
/** Last JSON columns read from the server, so a save keeps keys this client does not know. */
const SETTINGS_BASE_KEY = "cafe7070.settings.base";

export type PaperWidth = "80mm" | "58mm";
export type PrintMode = "silent_bridge" | "network_escpos" | "browser_silent_iframe" | "disabled";
export type PrintCopies = PrinterCopies;

export { DEFAULT_PRINT_BRIDGE_URL };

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
  printers: PrinterProfile[];
  active_printer_id: string;
  auto_detect_installed_printer: boolean;
  /** Last list an agent reported. It belongs to the computer that scanned, so screens never show it as live. */
  connected_printers: ConnectedPrinter[];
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
  printers: [],
  active_printer_id: "",
  auto_detect_installed_printer: true,
  connected_printers: [],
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

function printModeOf(printer: PrinterProfile): PrintMode {
  if (printer.connection_type === "browser_iframe") {
    return "browser_silent_iframe";
  }
  return printer.connection_type === "network" ? "network_escpos" : "silent_bridge";
}

/** Projects one printer onto the flat print fields that receipts and ESC/POS read. */
export function applyPrinter(settings: CafeSettings, printer: PrinterProfile | null): CafeSettings {
  if (!printer) {
    return { ...settings, print_mode: "disabled", silent_print: false };
  }
  const print_mode = printModeOf(printer);
  return {
    ...settings,
    print_mode,
    silent_print: print_mode !== "browser_silent_iframe",
    receipt_printer: printer.role === "receipt" ? printer.name : settings.receipt_printer,
    print_bridge_url: printer.bridge_url,
    printer_host: printer.network.host || settings.printer_host,
    printer_port: printer.network.port,
    print_copies: printer.copies,
    auto_cut: printer.auto_cut,
    cash_drawer: printer.open_drawer,
    paper_width: printer.paper_mm === 58 ? "58mm" : "80mm",
  };
}

export function mapSettings(row: unknown): CafeSettings {
  const data = asRecord(row);
  const nested = asRecord(data.settings ?? data.payload ?? data.value);
  const invoice = asRecord(data.invoice_settings ?? nested.invoice_settings);
  const hardware = asRecord(data.hardware_settings ?? nested.hardware_settings);
  const source = { ...DEFAULT_SETTINGS, ...data, ...nested, ...invoice, ...hardware } as Record<string, unknown>;
  const print_mode = mapPrintMode(source);
  const storedPrinters = hardware.printers ?? nested.printers ?? data.printers;
  const flat: CafeSettings = {
    business_name: String(source.business_name ?? DEFAULT_SETTINGS.business_name).trim() || DEFAULT_SETTINGS.business_name,
    address: String(source.address ?? DEFAULT_SETTINGS.address).trim() || DEFAULT_SETTINGS.address,
    phone: String(source.phone ?? ""),
    tax_id: String(source.tax_id || source.tax_number || ""),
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
    printers: [],
    active_printer_id: "",
    auto_detect_installed_printer: source.auto_detect_installed_printer !== false,
    connected_printers: parseConnectedPrinters(source.connected_printers) ?? [],
  };
  const printers = Array.isArray(storedPrinters)
    ? mapPrinters(storedPrinters)
    : legacyPrinters({
        name: flat.receipt_printer,
        print_mode: flat.print_mode,
        bridge_url: flat.print_bridge_url,
        host: flat.printer_host,
        port: flat.printer_port,
        copies: flat.print_copies,
        auto_cut: flat.auto_cut,
        open_drawer: flat.cash_drawer,
        paper_mm: flat.paper_width === "58mm" ? 58 : 80,
      });
  const active = activeReceiptPrinter(printers, String(source.active_printer_id ?? ""));
  const label = printers.find((printer) => printer.enabled && printer.role === "label");
  return {
    ...applyPrinter(flat, active),
    label_printer: label?.name ?? flat.label_printer,
    printers,
    active_printer_id: active?.id ?? "",
  };
}

/** The server stores `invoice_settings` and `hardware_settings` as JSON; flat keys stay for older clients. */
export function settingsPayload(settings: CafeSettings, base: unknown): Record<string, unknown> {
  const invoice = asRecord(asRecord(base).invoice_settings);
  const hardware = asRecord(asRecord(base).hardware_settings);
  const { printers, active_printer_id, auto_detect_installed_printer, connected_printers, ...flat } = settings;
  const selected = selectedOsPrinter(printers, active_printer_id);
  return {
    ...flat,
    tax_number: settings.tax_id,
    invoice_settings: {
      ...invoice,
      header_text: settings.header_text,
      footer_text: settings.footer_text,
      paper_width: settings.paper_width,
      show_address: settings.show_address,
      show_phone: settings.show_phone,
      show_tax: settings.show_tax,
      show_cashier: settings.show_cashier,
      show_payment_breakdown: settings.show_payment_breakdown,
      auto_print: settings.auto_print,
      print_mode: settings.auto_print ? settings.print_mode : "disabled",
    },
    hardware_settings: {
      ...hardware,
      printers,
      active_printer_id,
      auto_detect_installed_printer,
      selected_printer_name: selected?.name ?? null,
      selected_printer_transport: selected?.transport ?? null,
      // An empty list here can also mean a stored shape this client cannot read, so it never replaces one.
      ...(connected_printers.length > 0 ? { connected_printers } : {}),
      silent_print: settings.silent_print,
      print_bridge_url: settings.print_bridge_url,
      cash_drawer: { ...asRecord(hardware.cash_drawer), enabled: settings.cash_drawer },
      barcode_scanner: { ...asRecord(hardware.barcode_scanner), enabled: settings.barcode_scanner },
      receipt_printer: {
        ...asRecord(hardware.receipt_printer),
        name: settings.receipt_printer,
        enabled: Boolean(active_printer_id),
      },
      label_printer: {
        ...asRecord(hardware.label_printer),
        name: settings.label_printer,
        enabled: printers.some((printer) => printer.enabled && printer.role === "label"),
      },
    },
  };
}

export function readSettings(): CafeSettings {
  // A new device has no printer list yet. Leaving it out gives the default printer; an empty list would turn printing off.
  return mapSettings(readJson<unknown>(SETTINGS_KEY, { ...DEFAULT_SETTINGS, printers: undefined }));
}

/** False on a device that never read the shop settings, where saving would replace them with defaults. */
export function hasServerSettings(): boolean {
  return Boolean(readJson<unknown>(SETTINGS_BASE_KEY, null));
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
    {
      p_payload: {
        ...settingsPayload(mapSettings(settings), readJson(SETTINGS_BASE_KEY, {})),
        idempotency_key: op_key,
        op_key,
        device_id,
      },
    },
  ]);
}

export async function fetchSettings(): Promise<CafeSettings> {
  const cached = readSettings();
  const pending = pendingOf("settings");
  const result = await fetchTable("cafe_settings");
  const row = asRecord(result.rows?.[0]);
  if (row.id) {
    writeJson(SETTINGS_BASE_KEY, {
      invoice_settings: row.invoice_settings,
      hardware_settings: row.hardware_settings,
    });
  }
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
