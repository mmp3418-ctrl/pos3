import {
  activeReceiptPrinter,
  canAutoBind,
  createPrinter,
  DEFAULT_PRINT_BRIDGE_URL,
  installedPrintersEndpoint,
  isReceiptPrinter,
  matchXprinter80,
  parseConnectedPrinters,
  selectedOsPrinter,
  upsertPrinter,
  type ConnectedPrinter,
  type PrinterProfile,
} from "@/lib/printers";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc } from "@/lib/rpc";
import { fetchSettings, hasServerSettings, readSettings, saveSettings, type CafeSettings } from "@/lib/settings";
import { deviceId, pendingOf } from "@/lib/syncEngine";

/** `unsupported`: an agent answered, but without a readable printer list. */
export type PrinterScan =
  | { status: "listed"; printers: ConnectedPrinter[] }
  | { status: "unsupported" }
  | { status: "unreachable" };

export type SaveResult = { synced: boolean; error: string | null };
type OsPrinter = Pick<ConnectedPrinter, "name" | "transport">;

/** Asks the agent on this machine for its printers. Browsers cannot read USB or Bluetooth printers directly. */
async function scanConnectedPrinters(timeoutMs = 2500): Promise<PrinterScan> {
  const settings = readSettings();
  const active = activeReceiptPrinter(settings.printers, settings.active_printer_id);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(installedPrintersEndpoint(active?.bridge_url ?? DEFAULT_PRINT_BRIDGE_URL), {
      signal: controller.signal,
    });
    if (!response.ok) {
      return { status: "unsupported" };
    }
    const printers = parseConnectedPrinters(await response.json().catch(() => null));
    return printers ? { status: "listed", printers } : { status: "unsupported" };
  } catch {
    return { status: "unreachable" };
  } finally {
    window.clearTimeout(timer);
  }
}

async function sendConnectedPrinters(
  printers: ConnectedPrinter[],
  selected: { name: string; transport: string } | null,
): Promise<boolean> {
  const result = await callRpc(
    "cafe_set_connected_printers",
    [
      {
        p_printers: printers,
        p_selected_name: selected?.name ?? null,
        p_selected_transport: selected?.transport ?? null,
        p_device_id: deviceId(),
      },
    ],
    5000,
    true,
  );
  return result.ok;
}

/** Stores the list after a manual refresh, keeping the current selection. */
export async function saveConnectedPrinters(printers: ConnectedPrinter[]): Promise<SaveResult> {
  const current = readSettings();
  if (
    pendingOf("settings").length === 0 &&
    (await sendConnectedPrinters(printers, selectedOsPrinter(current.printers, current.active_printer_id)))
  ) {
    await fetchSettings();
    return { synced: true, error: null };
  }
  return saveSettings({ ...readSettings(), connected_printers: printers });
}

/** The profile a Windows printer belongs to: one already linked to it, otherwise the active receipt printer. */
function profileFor(settings: CafeSettings, osName: string): PrinterProfile | null {
  const linked = settings.printers.find(
    (row) => isReceiptPrinter(row) && row.connection_type === "os_agent" && row.detected_os_name === osName,
  );
  return linked ?? activeReceiptPrinter(settings.printers, settings.active_printer_id);
}

/**
 * Makes a Windows printer the active receipt printer. `send` is the dedicated RPC. Anything short of a confirmed
 * result goes through `cafe_save_settings` and the outbox, so the choice is kept offline and retried.
 */
async function bind(
  printer: OsPrinter,
  send: (profileId: string) => Promise<boolean>,
  extra: Partial<CafeSettings> = {},
): Promise<SaveResult> {
  const current = readSettings();
  const target = profileFor(current, printer.name);
  // Queued settings would overwrite what the RPC wrote, so in that case the choice joins the queue.
  // The RPC acts on the active profile, so switching to another profile is saved as settings.
  if (target && target.id === current.active_printer_id && pendingOf("settings").length === 0) {
    if (await send(target.id)) {
      const stored = await fetchSettings();
      const selected = selectedOsPrinter(stored.printers, stored.active_printer_id);
      if (selected?.name === printer.name && selected.transport === printer.transport) {
        return { synced: true, error: null };
      }
    }
  }
  const latest = readSettings();
  const profile: PrinterProfile = {
    ...(profileFor(latest, printer.name) ?? createPrinter({ id: crypto.randomUUID(), name: printer.name })),
    connection_type: "os_agent",
    detected_os_name: printer.name,
    os_transport: printer.transport,
  };
  return saveSettings({
    ...latest,
    ...extra,
    printers: upsertPrinter(latest.printers, profile),
    active_printer_id: profile.id,
  });
}

/** The user picked one printer from the list the agent returned. */
export function selectConnectedPrinter(printer: ConnectedPrinter, printers: ConnectedPrinter[]): Promise<SaveResult> {
  return bind(printer, () => sendConnectedPrinters(printers, printer), { connected_printers: printers });
}

/** Registers a name without a list choice: typed by hand, or matched by the automatic scan. */
export function registerPrinterName(printer: OsPrinter, source: "os_agent" | "manual"): Promise<SaveResult> {
  return bind(printer, async (profileId) => {
    const result = await callRpc(
      "cafe_register_detected_printer",
      [{ p_detected_name: printer.name, p_detection_source: source, p_printer_id: profileId }],
      5000,
      true,
    );
    return result.ok;
  });
}

export type Discovery = { scan: PrinterScan; bound: (SaveResult & { name: string }) | null };

const SCAN_CHANGED_EVENT = "cafe7070-printers-scanned";
const RESCAN_AFTER_MS = 5000;
let lastScan: PrinterScan | null = null;
let lastScanAt = 0;
let running: Promise<Discovery> | null = null;

/** Latest scan on this device, or null before the first one ends. */
export function readPrinterScan(): PrinterScan | null {
  return lastScan;
}

export function subscribePrinterScan(onChange: () => void): () => void {
  return subscribeEvent(SCAN_CHANGED_EVENT, onChange);
}

/** One scan at a time for the whole app. The list is published before anything is saved. */
export function discoverPrinters(): Promise<Discovery> {
  running ??= runDiscovery().finally(() => {
    running = null;
  });
  return running;
}

async function runDiscovery(): Promise<Discovery> {
  const scan = await scanConnectedPrinters();
  lastScan = scan;
  lastScanAt = Date.now();
  emitEvent(SCAN_CHANGED_EVENT);
  return { scan, bound: scan.status === "listed" ? await bindXprinter80(scan.printers) : null };
}

function mayAutoBind(settings: CafeSettings): boolean {
  const active = activeReceiptPrinter(settings.printers, settings.active_printer_id);
  return settings.auto_detect_installed_printer && active !== null && canAutoBind(active);
}

/** Links a matching Xprinter 80 only when the active printer was never linked to a Windows printer. */
async function bindXprinter80(printers: ConnectedPrinter[]): Promise<Discovery["bound"]> {
  const name = matchXprinter80(printers.map((printer) => printer.name));
  const match = printers.find((printer) => printer.name === name);
  if (!match || !mayAutoBind(readSettings())) {
    return null;
  }
  // The cached settings can be old, so the server copy is checked before anything is changed.
  const settings = await fetchSettings();
  if (!hasServerSettings() || !mayAutoBind(settings)) {
    return null;
  }
  return { name: match.name, ...(await registerPrinterName(match, "os_agent")) };
}

/** Scans when the app opens, then again when the window or the connection comes back. A missing agent stays silent. */
export function startPrinterDiscovery(onBound: (name: string) => void): () => void {
  // Phones cannot run the agent, so they skip the request.
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) {
    return () => undefined;
  }
  let stopped = false;
  const discover = () => {
    void discoverPrinters().then(({ bound }) => {
      if (bound && !stopped) {
        onBound(bound.name);
      }
    });
  };
  const rescan = () => {
    if (Date.now() - lastScanAt > RESCAN_AFTER_MS) {
      discover();
    }
  };
  discover();
  window.addEventListener("focus", rescan);
  window.addEventListener("online", rescan);
  return () => {
    stopped = true;
    window.removeEventListener("focus", rescan);
    window.removeEventListener("online", rescan);
  };
}
