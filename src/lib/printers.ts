export const DEFAULT_PRINT_BRIDGE_URL = "http://127.0.0.1:9100";
export const DEFAULT_PRINTER_PORT = 9100;

export type PrinterTechnology = "thermal" | "label_thermal";
export type PrinterConnection = "bluetooth" | "usb" | "network" | "bridge_silent" | "browser_iframe";
export type PrinterRole = "receipt" | "label";
export type PrinterCopies = 1 | 2 | 3;
export type PaperMm = 80 | 58;

export type PrinterProfile = {
  id: string;
  name: string;
  role: PrinterRole;
  technology: PrinterTechnology;
  connection_type: PrinterConnection;
  enabled: boolean;
  copies: PrinterCopies;
  auto_cut: boolean;
  open_drawer: boolean;
  paper_mm: PaperMm;
  usb: { port_name: string; vendor_id: string; product_id: string };
  network: { host: string; port: number };
  bluetooth: { device_id: string; device_name: string; service_uuid: string };
  bridge_url: string;
  health_url: string;
};

export type DeviceSupport = { bluetooth: boolean; usb: boolean; serial: boolean };
export type PrinterStatusKind = "checking" | "agent" | "browser" | "unsupported" | "disabled";

export const CONNECTION_LABELS: Record<PrinterConnection, string> = {
  bluetooth: "بلوتوث",
  usb: "USB",
  network: "شبكة / LAN",
  bridge_silent: "وكيل طباعة محلي",
  browser_iframe: "طباعة المتصفح",
};

export const TECHNOLOGY_LABELS: Record<PrinterTechnology, string> = {
  thermal: "حرارية",
  label_thermal: "ملصقات حرارية / باركود",
};

export const ROLE_LABELS: Record<PrinterRole, string> = {
  receipt: "إيصالات",
  label: "ملصقات",
};

export const STATUS_LABELS: Record<PrinterStatusKind, string> = {
  checking: "جارٍ الفحص",
  agent: "متصل عبر الوكيل",
  browser: "جاهز للمتصفح",
  unsupported: "غير مدعوم في هذا الجهاز",
  disabled: "موقوفة",
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return String(value ?? "").trim();
}

export function mapPort(value: unknown): number {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : DEFAULT_PRINTER_PORT;
}

export function mapCopies(value: unknown): PrinterCopies {
  const copies = Number(value);
  return copies === 2 || copies === 3 ? copies : 1;
}

export function normalizeBridgeUrl(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim() || DEFAULT_PRINT_BRIDGE_URL;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return DEFAULT_PRINT_BRIDGE_URL;
    }
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return `${url.origin}${path}`;
  } catch {
    return DEFAULT_PRINT_BRIDGE_URL;
  }
}

export function printEndpoint(raw: string | null | undefined): string {
  const url = normalizeBridgeUrl(raw);
  return /\/print$/i.test(url) ? url : `${url}/print`;
}

export function healthEndpoint(raw: string | null | undefined): string {
  return `${normalizeBridgeUrl(raw).replace(/\/print$/i, "")}/health`;
}

function mapConnection(value: unknown): PrinterConnection {
  const connection = text(value);
  return connection in CONNECTION_LABELS ? (connection as PrinterConnection) : "bridge_silent";
}

export function createPrinter(input: Partial<PrinterProfile> & { id: string }): PrinterProfile {
  return {
    name: "",
    role: "receipt",
    technology: "thermal",
    connection_type: "bridge_silent",
    enabled: true,
    copies: 1,
    auto_cut: true,
    open_drawer: false,
    paper_mm: 80,
    usb: { port_name: "", vendor_id: "", product_id: "" },
    network: { host: "", port: DEFAULT_PRINTER_PORT },
    bluetooth: { device_id: "", device_name: "", service_uuid: "" },
    bridge_url: printEndpoint(DEFAULT_PRINT_BRIDGE_URL),
    health_url: healthEndpoint(DEFAULT_PRINT_BRIDGE_URL),
    ...input,
  };
}

export function mapPrinter(value: unknown): PrinterProfile | null {
  const row = asRecord(value);
  const id = text(row.id);
  if (!id) {
    return null;
  }
  const usb = asRecord(row.usb);
  const network = asRecord(row.network);
  const bluetooth = asRecord(row.bluetooth);
  const technology: PrinterTechnology = row.technology === "label_thermal" ? "label_thermal" : "thermal";
  const bridge_url = printEndpoint(text(row.bridge_url));
  return createPrinter({
    id,
    name: text(row.name) || "طابعة",
    role: row.role === "label" || row.role === "receipt" ? row.role : technology === "label_thermal" ? "label" : "receipt",
    technology,
    connection_type: mapConnection(row.connection_type),
    enabled: row.enabled !== false,
    copies: mapCopies(row.copies),
    auto_cut: row.auto_cut !== false,
    open_drawer: row.open_drawer === true,
    paper_mm: Number(row.paper_mm) === 58 ? 58 : 80,
    usb: { port_name: text(usb.port_name), vendor_id: text(usb.vendor_id), product_id: text(usb.product_id) },
    network: { host: text(network.host), port: mapPort(network.port) },
    bluetooth: {
      device_id: text(bluetooth.device_id),
      device_name: text(bluetooth.device_name),
      service_uuid: text(bluetooth.service_uuid),
    },
    bridge_url,
    health_url: text(row.health_url) ? normalizeBridgeUrl(text(row.health_url)) : healthEndpoint(bridge_url),
  });
}

export function mapPrinters(value: unknown): PrinterProfile[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const map = new Map<string, PrinterProfile>();
  for (const row of value) {
    const printer = mapPrinter(row);
    if (printer) {
      map.set(printer.id, printer);
    }
  }
  return [...map.values()];
}

/** Builds the first printer from the flat settings used before `hardware_settings.printers`. */
export function legacyPrinters(source: {
  name: string;
  print_mode: string;
  bridge_url: string;
  host: string;
  port: number;
  copies: PrinterCopies;
  auto_cut: boolean;
  open_drawer: boolean;
  paper_mm: PaperMm;
}): PrinterProfile[] {
  const network = source.print_mode === "network_escpos";
  return [
    createPrinter({
      id: "default-thermal",
      name: source.name,
      connection_type: network
        ? "network"
        : source.print_mode === "browser_silent_iframe"
          ? "browser_iframe"
          : "bridge_silent",
      copies: source.copies,
      auto_cut: source.auto_cut,
      open_drawer: source.open_drawer,
      paper_mm: source.paper_mm,
      network: { host: network ? source.host : "", port: source.port },
      bridge_url: printEndpoint(source.bridge_url),
      health_url: healthEndpoint(source.bridge_url),
    }),
  ];
}

export function isReceiptPrinter(printer: PrinterProfile): boolean {
  return printer.enabled && printer.role === "receipt";
}

export function activeReceiptPrinter(printers: PrinterProfile[], activeId: string): PrinterProfile | null {
  const usable = printers.filter(isReceiptPrinter);
  return usable.find((printer) => printer.id === activeId) ?? usable[0] ?? null;
}

export function upsertPrinter(printers: PrinterProfile[], printer: PrinterProfile): PrinterProfile[] {
  return printers.some((row) => row.id === printer.id)
    ? printers.map((row) => (row.id === printer.id ? printer : row))
    : [...printers, printer];
}

export type PrinterErrors = Partial<
  Record<"name" | "host" | "port" | "bluetooth" | "vendor_id" | "product_id" | "bridge_url", string>
>;

function isHttpUrl(value: string): boolean {
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function validatePrinter(printer: PrinterProfile): PrinterErrors {
  const errors: PrinterErrors = {};
  if (!printer.name.trim()) {
    errors.name = "اسم الطابعة مطلوب.";
  }
  if (printer.connection_type === "network") {
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(printer.network.host.trim())) {
      errors.host = "أدخل عنوان IP أو اسم المضيف فقط، مثل 192.168.1.50";
    }
    if (!Number.isInteger(printer.network.port) || printer.network.port < 1 || printer.network.port > 65535) {
      errors.port = "المنفذ رقم بين 1 و65535.";
    }
  }
  if (
    printer.connection_type === "bluetooth" &&
    !printer.bluetooth.device_name.trim() &&
    !printer.bluetooth.device_id.trim()
  ) {
    errors.bluetooth = "أدخل اسم الجهاز أو معرّفه.";
  }
  if (printer.connection_type === "usb") {
    const hex = /^(0x)?[0-9a-f]{1,4}$/i;
    if (printer.usb.vendor_id.trim() && !hex.test(printer.usb.vendor_id.trim())) {
      errors.vendor_id = "رقم ست عشري من 4 خانات، مثل 04b8";
    }
    if (printer.usb.product_id.trim() && !hex.test(printer.usb.product_id.trim())) {
      errors.product_id = "رقم ست عشري من 4 خانات، مثل 0e15";
    }
  }
  if (printer.connection_type !== "browser_iframe" && !isHttpUrl(printer.bridge_url.trim())) {
    errors.bridge_url = "أدخل رابطاً يبدأ بـ http:// أو https://";
  }
  return errors;
}

export function printerTarget(printer: PrinterProfile): string {
  if (printer.connection_type === "network") {
    return printer.network.host ? `${printer.network.host}:${printer.network.port}` : "";
  }
  if (printer.connection_type === "usb") {
    return printer.usb.port_name;
  }
  if (printer.connection_type === "bluetooth") {
    return printer.bluetooth.device_name || printer.bluetooth.device_id;
  }
  return printer.connection_type === "bridge_silent" ? new URL(normalizeBridgeUrl(printer.bridge_url)).host : "";
}

/**
 * The badge describes this device only. `agentUp` is null until the local agent answered or failed.
 * Without an agent, manual printing falls back to the browser unless the device cannot use the connection at all.
 */
export function printerStatus(
  printer: PrinterProfile,
  agentUp: boolean | null,
  support: DeviceSupport,
): PrinterStatusKind {
  if (!printer.enabled) {
    return "disabled";
  }
  if (printer.connection_type === "browser_iframe") {
    return "browser";
  }
  if (agentUp === null) {
    return "checking";
  }
  if (agentUp) {
    return "agent";
  }
  if (printer.connection_type === "bluetooth" && !support.bluetooth) {
    return "unsupported";
  }
  if (printer.connection_type === "usb" && !support.usb && !support.serial) {
    return "unsupported";
  }
  return "browser";
}
