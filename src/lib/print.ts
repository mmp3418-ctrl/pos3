import { bytesToBase64, buildEscPos, receiptText } from "@/lib/escpos";
import type { SalePayload } from "@/lib/pos/types";
import { DEFAULT_PRINT_BRIDGE_URL, type CafeSettings, type PrintMode } from "@/lib/settings";

export { DEFAULT_PRINT_BRIDGE_URL };
export const PRINT_BRIDGE_NOTICE = "تعذر الاتصال بالطابعة المحلية";

export function receiptWidthPx(settings: CafeSettings): number {
  return settings.paper_width === "58mm" ? 220 : 302;
}

export function resolvePrintMode(settings: Pick<CafeSettings, "print_mode" | "silent_print">): PrintMode {
  if (settings.print_mode === "iframe") {
    return "iframe";
  }
  if (settings.print_mode === "silent_print") {
    return "silent_print";
  }
  return settings.silent_print ? "silent_print" : "iframe";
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

export function printNode(node: HTMLElement, _silent = true): void {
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
    <style>
      body { margin: 0; font-family: inherit; color: #18181b; }
      * { box-sizing: border-box; }
    </style>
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
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function printSaleReceipt(input: {
  sale: SalePayload;
  settings: CafeSettings;
  node?: HTMLElement | null;
}): Promise<{ ok: boolean; notice: string | null }> {
  const mode = resolvePrintMode(input.settings);
  if (mode === "silent_print") {
    const raw = buildEscPos(input.sale, input.settings);
    const ok = await postPrintBridge(input.settings.print_bridge_url, {
      type: "escpos",
      encoding: "utf-8",
      paper_width: input.settings.paper_width,
      text: receiptText(input.sale, input.settings),
      raw_base64: bytesToBase64(raw),
      open_drawer: input.settings.cash_drawer && input.sale.payment_method !== "card",
    });
    return ok ? { ok: true, notice: null } : { ok: false, notice: PRINT_BRIDGE_NOTICE };
  }
  if (input.node instanceof HTMLElement) {
    printNode(input.node, true);
    return { ok: true, notice: null };
  }
  return { ok: false, notice: null };
}
