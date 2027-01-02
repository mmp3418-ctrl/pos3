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
import { callRpc } from "@/lib/rpc";
import { fetchSettings, readSettings, saveSettings, type CafeSettings } from "@/lib/settings";
import { deviceId, pendingOf } from "@/lib/syncEngine";

/** `unsupported`: an agent answered, but without a readable printer list. */
export type PrinterScan =
  | { status: "listed"; printers: ConnectedPrinter[] }
  | { status: "unsupported" }
  | { status: "unreachable" };

export type SaveResult = { synced: boolean; error: string | null };
type OsPrinter = Pick<ConnectedPrinter, "name" | "transport">;

/** Asks the agent on this machine for its printers. Browsers cannot read USB or Bluetooth printers directly. */
export async function scanConnectedPrinters(timeoutMs = 2500): Promise<PrinterScan> {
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

/** Scans, then links a matching Xprinter 80 only when the active printer was never linked to a Windows printer. */
export async function scanAndAutoBind(): Promise<{
  scan: PrinterScan;
  bound: (SaveResult & { name: string }) | null;
}> {
  const scan = await scanConnectedPrinters();
  const settings = readSettings();
  const active = activeReceiptPrinter(settings.printers, settings.active_printer_id);
  if (scan.status !== "listed" || !settings.auto_detect_installed_printer || !active || !canAutoBind(active)) {
    return { scan, bound: null };
  }
  const name = matchXprinter80(scan.printers.map((printer) => printer.name));
  const match = scan.printers.find((printer) => printer.name === name);
  return match
    ? { scan, bound: { name: match.name, ...(await registerPrinterName(match, "os_agent")) } }
    : { scan, bound: null };
}

/** Runs when the cashier opens. Returns the name only when it was linked just now. */
export async function autoDetectInstalledPrinter(): Promise<string | null> {
  // Phones cannot run the agent, so they skip the request.
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) {
    return null;
  }
  const settings = await fetchSettings();
  const active = activeReceiptPrinter(settings.printers, settings.active_printer_id);
  if (!settings.auto_detect_installed_printer || !active || !canAutoBind(active)) {
    return null;
  }
  return (await scanAndAutoBind()).bound?.name ?? null;
}
