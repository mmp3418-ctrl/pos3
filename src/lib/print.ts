import { bytesToBase64, buildEscPos, receiptText } from "@/lib/escpos";
import type { SalePayload } from "@/lib/pos/types";
import { DEFAULT_PRINT_BRIDGE_URL, type CafeSettings, type PrintMode } from "@/lib/settings";

export { DEFAULT_PRINT_BRIDGE_URL };
export const PRINT_BRIDGE_NOTICE = "تعذر الاتصال بالطابعة المحلية";

export function receiptWidthPx(settings: CafeSettings): number {
  return settings.paper_width === "58mm" ? 220 : 302;
}

export function resolvePrintMode(settings: Pick<CafeSettings, "print_mode" | "silent_print">): PrintMode {
  if (settings.print_mode === "disabled") {
    return "disabled";
  }
  if (settings.print_mode === "network_escpos") {
    return "network_escpos";
  }
  if (settings.print_mode === "browser_silent_iframe") {
    return "browser_silent_iframe";
  }
  if (settings.print_mode === "silent_bridge") {
    return "silent_bridge";
  }
  return settings.silent_print ? "silent_bridge" : "browser_silent_iframe";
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
  const url = normalizeBridgeUrl(raw).replace(/\/print$/i, "");
  return `${url}/health`;
}

export function printPageCss(paper: CafeSettings["paper_width"]): string {
  const width = paper === "58mm" ? "58mm" : "80mm";
  return `
    @page { size: ${width} auto; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; color: #111; }
    * { box-sizing: border-box; }
    .receipt-preview { width: ${width}; max-width: ${width}; margin: 0 auto; padding: 4mm 3mm; }
  `;
}

export function printNode(node: HTMLElement, paper: CafeSettings["paper_width"] = "80mm"): void {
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
  doc.open();
  doc.write(`<!doctype html><html lang="ar" dir="rtl"><head><title>طباعة</title>
    <style>${printPageCss(paper)}</style>
  </head><body>${node.innerHTML}</body></html>`);
  doc.close();
  const run = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    window.setTimeout(() => frame.remove(), 400);
  };
  window.setTimeout(run, 80);
}

export async function postPrintBridge(
  url: string,
  payload: Record<string, unknown>,
  timeoutMs = 1500,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(printEndpoint(url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return response.ok;
  } catch (caught) {
    console.error("[print-bridge]", caught instanceof Error ? caught.message : "offline");
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function testPrinterConnection(
  settings: CafeSettings,
  timeoutMs = 1500,
): Promise<{ ok: boolean; latency_ms: number | null; message: string }> {
  const mode = resolvePrintMode(settings);
  if (mode === "disabled") {
    return { ok: true, latency_ms: null, message: "الطباعة التلقائية متوقفة." };
  }
  if (mode === "browser_silent_iframe") {
    return { ok: true, latency_ms: null, message: "الطباعة عبر إطار المتصفح جاهزة." };
  }
  const started = Date.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(healthEndpoint(settings.print_bridge_url), {
      method: "GET",
      signal: controller.signal,
    });
    const latency_ms = Date.now() - started;
    if (!response.ok) {
      return { ok: false, latency_ms, message: `الوكيل رد بالحالة ${response.status}` };
    }
    if (mode === "network_escpos") {
      return {
        ok: true,
        latency_ms,
        message: `الوكيل متصل خلال ${latency_ms} مللي ثانية. الطابعة ${settings.printer_host}:${settings.printer_port}`,
      };
    }
    return { ok: true, latency_ms, message: `الوكيل متصل خلال ${latency_ms} مللي ثانية.` };
  } catch (caught) {
    const latency_ms = Date.now() - started;
    const raw = caught instanceof Error ? caught.message : "تعذر الوصول";
    const reason = /abort|timeout/i.test(raw) ? "انتهت مهلة الاتصال" : raw;
    return { ok: false, latency_ms, message: `فشل الاتصال خلال ${latency_ms} مللي ثانية: ${reason}` };
  } finally {
    window.clearTimeout(timer);
  }
}

async function printOnce(input: {
  sale: SalePayload;
  settings: CafeSettings;
  node?: HTMLElement | null;
}): Promise<{ ok: boolean; notice: string | null }> {
  const mode = resolvePrintMode(input.settings);
  if (mode === "disabled") {
    return { ok: true, notice: null };
  }
  if (mode === "silent_bridge" || mode === "network_escpos") {
    const raw = buildEscPos(input.sale, input.settings);
    const ok = await postPrintBridge(input.settings.print_bridge_url, {
      type: "escpos",
      encoding: "utf-8",
      paper_width: input.settings.paper_width,
      copies: input.settings.print_copies,
      auto_cut: input.settings.auto_cut,
      printer_host: mode === "network_escpos" ? input.settings.printer_host : undefined,
      printer_port: mode === "network_escpos" ? input.settings.printer_port : undefined,
      text: receiptText(input.sale, input.settings),
      raw_base64: bytesToBase64(raw),
      open_drawer: input.settings.cash_drawer && input.sale.payment_method !== "card",
    });
    return ok ? { ok: true, notice: null } : { ok: false, notice: PRINT_BRIDGE_NOTICE };
  }
  if (input.node instanceof HTMLElement) {
    printNode(input.node, input.settings.paper_width);
    return { ok: true, notice: null };
  }
  return { ok: false, notice: null };
}

export async function printSaleReceipt(input: {
  sale: SalePayload;
  settings: CafeSettings;
  node?: HTMLElement | null;
}): Promise<{ ok: boolean; notice: string | null }> {
  const copies = input.settings.print_copies;
  let last: { ok: boolean; notice: string | null } = { ok: true, notice: null };
  for (let index = 0; index < copies; index += 1) {
    last = await printOnce(input);
    if (!last.ok) {
      return last;
    }
  }
  return last;
}
