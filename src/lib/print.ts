import type { CafeSettings } from "@/lib/settings";

export function printNode(node: HTMLElement, silent: boolean): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.insetInlineEnd = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    window.print();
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
    window.setTimeout(() => frame.remove(), silent ? 400 : 800);
  };
  window.setTimeout(run, 80);
}

export function receiptWidthPx(settings: CafeSettings): number {
  return settings.paper_width === "58mm" ? 220 : 302;
}
