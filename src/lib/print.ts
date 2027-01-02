import { buildLabelTspl, buildEscPos, bytesToBase64, LABEL_SAMPLE, receiptText } from "@/lib/escpos";
import { toMinor } from "@/lib/money";
import type { SalePayload } from "@/lib/pos/types";
import {
  activeReceiptPrinter,
  DEFAULT_PRINT_BRIDGE_URL,
  healthEndpoint,
  normalizeBridgeUrl,
  printEndpoint,
  printerTarget,
  type PrinterProfile,
} from "@/lib/printers";
import { applyPrinter, type CafeSettings } from "@/lib/settings";

export { DEFAULT_PRINT_BRIDGE_URL, healthEndpoint, normalizeBridgeUrl, printEndpoint };
export const PRINT_BRIDGE_NOTICE = "تعذر الاتصال بالطابعة المحلية";
export const BROWSER_FALLBACK_NOTICE = "وكيل الطباعة لا يستجيب. فُتحت الطباعة من المتصفح.";

export type PrintResult = { ok: boolean; notice: string | null };
type BridgeResult = { status: "ok" | "timeout" | "unreachable" } | { status: "rejected"; reason: string };

export function receiptWidthPx(settings: CafeSettings): number {
  return settings.paper_width === "58mm" ? 220 : 302;
}

export function printPageCss(paper: CafeSettings["paper_width"]): string {
  const width = paper === "58mm" ? "58mm" : "80mm";
  return `
    @page { size: ${width} auto; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; color: #111; }
    * { box-sizing: border-box; }
    .receipt-preview { width: ${width}; max-width: ${width}; margin: 0 auto; padding: 4mm 3mm; }
    .print-copy + .print-copy { break-before: page; }
  `;
}

/** Prints through a hidden iframe that carries the app styles, one page per copy. */
export function printNode(node: HTMLElement, paper: CafeSettings["paper_width"] = "80mm", copies = 1): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.insetInlineEnd = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.style.opacity = "0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    return;
  }
  const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map((item) => item.outerHTML).join("");
  const pages = `<div class="print-copy">${node.innerHTML}</div>`.repeat(copies);
  let printed = false;
  const run = () => {
    const view = frame.contentWindow;
    if (printed || !view) {
      return;
    }
    printed = true;
    // Some mobile browsers return from print() before the sheet is ready, so the frame waits for afterprint.
    view.addEventListener("afterprint", () => window.setTimeout(() => frame.remove(), 400));
    window.setTimeout(() => frame.remove(), 60_000);
    view.focus();
    view.print();
  };
  frame.addEventListener("load", run);
  doc.open();
  doc.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>طباعة</title>${styles}
    <style>${printPageCss(paper)}</style>
  </head><body>${pages}</body></html>`);
  doc.close();
  window.setTimeout(run, 1500);
}

export async function postPrintBridge(
  url: string,
  payload: Record<string, unknown>,
  timeoutMs = 4000,
): Promise<BridgeResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(printEndpoint(url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (response.ok) {
      return { status: "ok" };
    }
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    return { status: "rejected", reason: typeof body?.error === "string" ? body.error.trim() : "" };
  } catch {
    return { status: controller.signal.aborted ? "timeout" : "unreachable" };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function pingPrintAgent(
  healthUrl: string,
  timeoutMs = 1500,
): Promise<{ ok: boolean; latency_ms: number; status: number | null }> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(healthUrl, { method: "GET", signal: controller.signal });
    return { ok: response.ok, latency_ms: Date.now() - started, status: response.status };
  } catch {
    return { ok: false, latency_ms: Date.now() - started, status: null };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function testPrinterConnection(
  printer: PrinterProfile,
): Promise<{ ok: boolean; agentUp: boolean | null; message: string }> {
  if (printer.connection_type === "browser_iframe") {
    return { ok: true, agentUp: null, message: "المتصفح جاهز. قد يظهر مربع الطباعة قبل الإرسال." };
  }
  const agent = new URL(normalizeBridgeUrl(printer.bridge_url)).host;
  const result = await pingPrintAgent(printer.health_url);
  if (!result.ok) {
    return {
      ok: false,
      agentUp: false,
      message:
        result.status === null
          ? `لا يستجيب وكيل الطباعة على ${agent} من هذا الجهاز. ستفتح الطباعة من المتصفح.`
          : `وكيل الطباعة على ${agent} رد بالحالة ${result.status}.`,
    };
  }
  const target = printerTarget(printer);
  return {
    ok: true,
    agentUp: true,
    message:
      printer.connection_type === "bridge_silent" || !target
        ? `الوكيل متصل خلال ${result.latency_ms} مللي ثانية. جرّب الطباعة للتأكد من الطابعة.`
        : `الوكيل متصل خلال ${result.latency_ms} مللي ثانية. جرّب الطباعة للتأكد من ${target}.`,
  };
}

/** Job body for a printer installed in Windows. The agent prints `receipt` through the driver named in `printerName`. */
function osAgentPayload(printer: PrinterProfile, receipt: Record<string, unknown>, openDrawer: boolean) {
  return {
    printerName: printer.detected_os_name || printer.name,
    paperMm: printer.paper_mm,
    autoCut: printer.auto_cut,
    openDrawer,
    copies: printer.copies,
    receipt,
  };
}

function bridgePayload(printer: PrinterProfile, settings: CafeSettings): Record<string, unknown> {
  const network = printer.connection_type === "network";
  return {
    encoding: "utf-8",
    paper_width: settings.paper_width,
    copies: printer.copies,
    auto_cut: printer.auto_cut,
    printer_host: network ? printer.network.host : undefined,
    printer_port: network ? printer.network.port : undefined,
    printer: {
      id: printer.id,
      name: printer.name,
      technology: printer.technology,
      connection_type: printer.connection_type,
      usb: printer.usb,
      bluetooth: printer.bluetooth,
      network: printer.network,
    },
  };
}

/**
 * Sends one job. The agent receives `copies` and repeats the job itself.
 * When no agent runs on this device the job goes to the hidden iframe instead. A timeout never falls back,
 * because the agent may already have printed.
 */
async function sendJob(input: {
  printer: PrinterProfile;
  settings: CafeSettings;
  payload: Record<string, unknown>;
  node?: HTMLElement | null;
}): Promise<PrintResult> {
  const { printer, settings } = input;
  // Copied now: the next sale may replace the receipt on the page while the agent is being tried.
  const node = input.node ? (input.node.cloneNode(true) as HTMLElement) : null;
  const printInBrowser = () => {
    if (!node) {
      return false;
    }
    printNode(node, settings.paper_width, printer.copies);
    return true;
  };
  if (printer.connection_type === "browser_iframe") {
    return printInBrowser() ? { ok: true, notice: null } : { ok: false, notice: "تعذر تجهيز الطباعة." };
  }
  // Any HTTP answer means an agent is running. Checking first keeps a dead agent from looking like a lost job.
  const agentUp = (await pingPrintAgent(printer.health_url)).status !== null;
  const result: BridgeResult = agentUp
    ? await postPrintBridge(printer.bridge_url, input.payload)
    : { status: "unreachable" };
  if (result.status === "ok") {
    return { ok: true, notice: null };
  }
  if (result.status === "timeout") {
    return { ok: false, notice: "لم يؤكد وكيل الطباعة وصول المهمة. تحقق من الطابعة قبل الإعادة." };
  }
  if (result.status === "rejected") {
    return { ok: false, notice: result.reason || "وكيل الطباعة رفض المهمة. تحقق من اسم الطابعة في الإعدادات." };
  }
  if (printInBrowser()) {
    return { ok: true, notice: BROWSER_FALLBACK_NOTICE };
  }
  return { ok: false, notice: PRINT_BRIDGE_NOTICE };
}

export async function printSaleReceipt(input: {
  sale: SalePayload;
  settings: CafeSettings;
  node?: HTMLElement | null;
  printer?: PrinterProfile;
}): Promise<PrintResult> {
  const printer =
    input.printer ?? activeReceiptPrinter(input.settings.printers, input.settings.active_printer_id);
  if (!printer) {
    return { ok: false, notice: "لا توجد طابعة إيصالات مفعّلة. أضفها من الإعدادات." };
  }
  const settings = applyPrinter(input.settings, printer);
  const text = receiptText(input.sale, settings);
  const openDrawer = settings.cash_drawer && (toMinor(input.sale.cash_amount) ?? 0) > 0;
  return sendJob({
    printer,
    settings,
    node: input.node,
    payload:
      printer.connection_type === "os_agent"
        ? osAgentPayload(printer, { text, sale: input.sale }, openDrawer)
        : {
            ...bridgePayload(printer, settings),
            type: "escpos",
            text,
            raw_base64: bytesToBase64(buildEscPos(input.sale, settings)),
            open_drawer: openDrawer,
          },
  });
}

export async function printLabelSample(input: {
  settings: CafeSettings;
  printer: PrinterProfile;
  node?: HTMLElement | null;
}): Promise<PrintResult> {
  const { printer } = input;
  const settings = applyPrinter(input.settings, printer);
  const text = `${LABEL_SAMPLE.title}\n${LABEL_SAMPLE.code}`;
  return sendJob({
    printer,
    settings,
    node: input.node,
    payload:
      printer.connection_type === "os_agent"
        ? osAgentPayload(printer, { text }, false)
        : {
            ...bridgePayload(printer, settings),
            type: "label",
            language: "tspl",
            text,
            raw_base64: bytesToBase64(buildLabelTspl(printer.paper_mm)),
            open_drawer: false,
          },
  });
}
