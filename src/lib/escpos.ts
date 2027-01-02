import { formatDateTime } from "@/lib/dates";
import { formatLyd, toMinor } from "@/lib/money";
import type { SalePayload } from "@/lib/pos/types";
import { PAYMENT_LABELS } from "@/lib/reports";
import type { CafeSettings } from "@/lib/settings";
import { invoiceCode } from "@/lib/dashboard";

const ESC = 0x1b;
const GS = 0x1d;

/** The header line, unless it only repeats the business name printed above it. */
export function receiptHeader(settings: CafeSettings): string {
  const header = settings.header_text.trim();
  return header === settings.business_name.trim() ? "" : header;
}

export function receiptText(sale: SalePayload, settings: CafeSettings): string {
  const lines: string[] = [settings.business_name || "كافيه 7070"];
  if (settings.show_address) {
    lines.push(settings.address || "ورشفانة");
  }
  if (receiptHeader(settings)) {
    lines.push(receiptHeader(settings));
  }
  if (settings.show_phone && settings.phone) {
    lines.push(settings.phone);
  }
  if (settings.show_tax && settings.tax_id) {
    lines.push(`س.ت: ${settings.tax_id}`);
  }
  lines.push("----------------");
  lines.push(`فاتورة ${sale.invoice_number ?? invoiceCode(sale.idempotency_key)}`);
  lines.push(formatDateTime(sale.created_at));
  if (settings.show_cashier && sale.cashier) {
    lines.push(`الكاشير: ${sale.cashier}`);
  }
  lines.push(PAYMENT_LABELS[sale.payment_method]);
  lines.push("----------------");
  for (const item of sale.items) {
    lines.push(item.name);
    lines.push(`${item.qty} x ${item.unit_price}    ${item.line_total}`);
  }
  lines.push("----------------");
  lines.push(`المجموع ${formatLyd(toMinor(sale.subtotal) ?? 0)}`);
  if ((toMinor(sale.discount) ?? 0) > 0) {
    lines.push(`الخصم ${formatLyd(toMinor(sale.discount) ?? 0)}`);
  }
  lines.push(`الصافي ${formatLyd(toMinor(sale.total) ?? 0).replace("د.ل", settings.currency)}`);
  if (settings.footer_text) {
    lines.push(settings.footer_text);
  } else {
    lines.push("شكراً لزيارتكم");
  }
  return lines.join("\n");
}

export function buildEscPos(sale: SalePayload, settings: CafeSettings): Uint8Array {
  const text = receiptText(sale, settings);
  const body = new TextEncoder().encode(`${text}\n\n\n`);
  const openDrawer = settings.cash_drawer && (toMinor(sale.cash_amount) ?? 0) > 0;
  const prefix = new Uint8Array([ESC, 0x40]);
  const drawer = openDrawer ? new Uint8Array([ESC, 0x70, 0x00, 0x19, 0xfa]) : new Uint8Array();
  const cut = settings.auto_cut ? new Uint8Array([GS, 0x56, 0x41, 0x03]) : new Uint8Array();
  const out = new Uint8Array(prefix.length + body.length + drawer.length + cut.length);
  out.set(prefix, 0);
  out.set(body, prefix.length);
  out.set(drawer, prefix.length + body.length);
  out.set(cut, prefix.length + body.length + drawer.length);
  return out;
}

export const LABEL_SAMPLE = { title: "CAFE 7070", code: "7070" };

/** Trial label in TSPL (Xprinter and similar). Built-in TSPL fonts have no Arabic, so the sample is Latin. */
export function buildLabelTspl(paperMm: number): Uint8Array {
  return new TextEncoder().encode(
    [
      `SIZE ${paperMm} mm,30 mm`,
      "GAP 2 mm,0",
      "DIRECTION 1",
      "CLS",
      `TEXT 24,20,"3",0,1,1,"${LABEL_SAMPLE.title}"`,
      `BARCODE 24,70,"39",90,1,0,2,4,"${LABEL_SAMPLE.code}"`,
      "PRINT 1",
      "",
    ].join("\r\n"),
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}
