export const DEFAULT_PRINT_BRIDGE_URL = "http://127.0.0.1:9100";
export const DEFAULT_PRINTER_PORT = 9100;

export type PrinterTechnology = "thermal" | "label_thermal";
export type PrinterConnection = "os_agent" | "bluetooth" | "usb" | "network" | "bridge_silent" | "browser_iframe";
export type PrinterRole = "receipt" | "label";
export type PrinterCopies = 1 | 2 | 3;
export type PaperMm = 80 | 58;
export type PrinterTransport = "usb" | "bluetooth" | "network" | "virtual" | "unknown";

/** One printer as the local agent reports it. */
export type ConnectedPrinter = {
  name: string;
  transport: PrinterTransport;
  port: string;
  isDefault: boolean;
  status: string;
};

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
  /** Exact Windows printer name, as the agent lists it or as typed by hand. */
  detected_os_name: string;
  /** How that Windows printer is attached, when the agent said so. */
  os_transport: PrinterTransport;
};

export type DeviceSupport = { bluetooth: boolean; usb: boolean; serial: boolean };
export type PrinterStatusKind = "checking" | "agent" | "browser" | "unsupported" | "disabled";

export const CONNECTION_LABELS: Record<PrinterConnection, string> = {
  os_agent: "طابعة مثبتة في ويندوز",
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

export const TRANSPORT_LABELS: Record<PrinterTransport, string> = {
  usb: "USB",
  bluetooth: "بلوتوث",
  network: "شبكة",
  virtual: "طابعة برمجية",
  unknown: "اتصال غير معروف",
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

export function installedPrintersEndpoint(raw: string | null | undefined): string {
  return `${normalizeBridgeUrl(raw).replace(/\/print$/i, "")}/printers`;
}

const SIZE_80_TOKENS = ["xp-80", "xp80", "80mm", "pos-80"];

/** True for an 80mm Xprinter driver name. Other Xprinter models (XP-58, XP-246B labels) are not receipt printers here. */
export function isXprinter80(osName: string): boolean {
  const name = osName.toLowerCase();
  return SIZE_80_TOKENS.some((token) => name.includes(token)) || (name.includes("xprinter") && !/xp-?\d/.test(name));
}

/** Picks the receipt printer from the names Windows reports, preferring a name that states the 80mm size. */
export function matchXprinter80(osNames: string[]): string | null {
  const matches = osNames.filter(isXprinter80);
  return (
    matches.find((name) => SIZE_80_TOKENS.some((token) => name.toLowerCase().includes(token))) ?? matches[0] ?? null
  );
}

/** Trusts the transport the agent names, and reads the Windows port only when it names none. */
function mapTransport(value: unknown, port: string): PrinterTransport {
  const transport = text(value).toLowerCase();
  if (transport !== "unknown" && transport in TRANSPORT_LABELS) {
    return transport as PrinterTransport;
  }
  if (/^(usb|dot4)/i.test(port)) {
    return "usb";
  }
  if (/^bth|bluetooth/i.test(port)) {
    return "bluetooth";
  }
  if (/^(wsd|ip_|tcp|\\\\)|^\d{1,3}(\.\d{1,3}){3}/i.test(port)) {
    return "network";
  }
  return /^(portprompt|shrfax|nul|file|xpsport):?/i.test(port) ? "virtual" : "unknown";
}

const TRANSPORT_ORDER: PrinterTransport[] = ["usb", "bluetooth", "network", "unknown", "virtual"];

/**
 * Accepts `[{ name, transport, port, isDefault, status }]`, the same list under `printers`, or plain names.
 * Returns null for any other body. Physical printers come first.
 */
export function parseConnectedPrinters(body: unknown): ConnectedPrinter[] | null {
  const list = Array.isArray(body) ? body : asRecord(body).printers;
  if (!Array.isArray(list)) {
    return null;
  }
  const byName = new Map<string, ConnectedPrinter>();
  for (const row of list) {
    const data = asRecord(row);
    const name = typeof row === "string" ? row.trim() : text(data.name);
    if (name && !byName.has(name)) {
      const port = text(data.port);
      byName.set(name, {
        name,
        transport: mapTransport(data.transport, port),
        port,
        isDefault: data.isDefault === true,
        status: text(data.status),
      });
    }
  }
  return [...byName.values()].sort(
    (a, b) => TRANSPORT_ORDER.indexOf(a.transport) - TRANSPORT_ORDER.indexOf(b.transport),
  );
}

/** Arabic for the common Windows states. Any other state is shown as the agent wrote it. */
export function connectedStatus(status: string): { label: string; tone: "ok" | "warn" | "muted" } {
  const state = status.toLowerCase().replace(/[\s_-]/g, "");
  if (["ready", "normal", "idle", "online", "ok"].includes(state)) {
    return { label: "جاهزة", tone: "ok" };
  }
  if (["printing", "busy", "processing"].includes(state)) {
    return { label: "تطبع الآن", tone: "ok" };
  }
  if (["offline", "disconnected", "notavailable"].includes(state)) {
    return { label: "غير متصلة", tone: "warn" };
  }
  if (["paperout", "nopaper"].includes(state)) {
    return { label: "نفد الورق", tone: "warn" };
  }
  if (state === "paused") {
    return { label: "متوقفة مؤقتاً", tone: "warn" };
  }
  if (state === "error") {
    return { label: "خطأ في الطابعة", tone: "warn" };
  }
  return { label: !state || state === "unknown" ? "الحالة غير معروفة" : status, tone: "muted" };
}

/** A scan without a click never replaces a stored name or a connection that was chosen on purpose. */
export function canAutoBind(printer: PrinterProfile): boolean {
  return (
    !printer.detected_os_name &&
    (printer.connection_type === "usb" ||
      printer.connection_type === "bridge_silent" ||
      printer.connection_type === "os_agent")
  );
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
    detected_os_name: "",
    os_transport: "unknown",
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
    detected_os_name: text(row.detected_os_name),
    os_transport: mapTransport(row.os_transport, ""),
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

/** The Windows printer that receipts go to, or null when the active printer uses another connection. */
export function selectedOsPrinter(
  printers: PrinterProfile[],
  activeId: string,
): { name: string; transport: PrinterTransport } | null {
  const active = activeReceiptPrinter(printers, activeId);
  return active?.connection_type === "os_agent" && active.detected_os_name
    ? { name: active.detected_os_name, transport: active.os_transport }
    : null;
}

export function upsertPrinter(printers: PrinterProfile[], printer: PrinterProfile): PrinterProfile[] {
  return printers.some((row) => row.id === printer.id)
    ? printers.map((row) => (row.id === printer.id ? printer : row))
    : [...printers, printer];
}

export type PrinterErrors = Partial<
  Record<"name" | "detected_os_name" | "host" | "port" | "bluetooth" | "vendor_id" | "product_id" | "bridge_url", string>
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
  if (printer.connection_type === "os_agent" && !printer.detected_os_name.trim()) {
    errors.detected_os_name = "أدخل اسم الطابعة كما يظهر في ويندوز.";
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
  if (printer.connection_type === "os_agent") {
    return printer.detected_os_name;
  }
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
