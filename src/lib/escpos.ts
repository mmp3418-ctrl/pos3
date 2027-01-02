import { formatLyd, toMinor } from "@/lib/money";
import type { SalePayload } from "@/lib/pos/types";
import { PAYMENT_LABELS } from "@/lib/reports";
import type { CafeSettings } from "@/lib/settings";

const ESC = 0x1b;
const GS = 0x1d;

export function receiptText(sale: SalePayload, settings: CafeSettings): string {
  const lines: string[] = [settings.business_name];
  if (settings.header_text) {
    lines.push(settings.header_text);
  }
  if (settings.show_address && settings.address) {
    lines.push(settings.address);
  }
  if (settings.show_phone && settings.phone) {
    lines.push(settings.phone);
  }
  if (settings.show_tax && settings.tax_id) {
    lines.push(`الرقم الضريبي: ${settings.tax_id}`);
  }
  lines.push("----------------");
  lines.push(
    new Intl.DateTimeFormat("ar-LY", { dateStyle: "medium", timeStyle: "short" }).format(new Date(sale.created_at)),
  );
  if (settings.show_cashier && sale.cashier) {
    lines.push(`الكاشير: ${sale.cashier}`);
  }
  for (const item of sale.items) {
    lines.push(`${item.name} x ${item.qty}`);
    lines.push(formatLyd(toMinor(item.line_total) ?? 0));
  }
  lines.push("----------------");
  lines.push(`المجموع ${formatLyd(toMinor(sale.subtotal) ?? 0)}`);
  lines.push(`الخصم ${formatLyd(toMinor(sale.discount) ?? 0)}`);
  lines.push(`الإجمالي ${formatLyd(toMinor(sale.total) ?? 0).replace("د.ل", settings.currency)}`);
  if (settings.show_payment_breakdown) {
    lines.push(PAYMENT_LABELS[sale.payment_method]);
    lines.push(`نقداً ${formatLyd(toMinor(sale.cash_amount) ?? 0)}`);
    lines.push(`بطاقة ${formatLyd(toMinor(sale.card_amount) ?? 0)}`);
    lines.push(`تحويل ${formatLyd(toMinor(sale.bank_transfer_amount) ?? 0)}`);
  }
  if (settings.footer_text) {
    lines.push(settings.footer_text);
  }
  return lines.join("\n");
}

export function buildEscPos(sale: SalePayload, settings: CafeSettings): Uint8Array {
  const text = receiptText(sale, settings);
  const body = new TextEncoder().encode(`${text}\n\n\n`);
  const openDrawer = settings.cash_drawer && (toMinor(sale.cash_amount) ?? 0) > 0;
  const prefix = new Uint8Array([ESC, 0x40]);
  const drawer = openDrawer ? new Uint8Array([ESC, 0x70, 0x00, 0x19, 0xfa]) : new Uint8Array();
  const cut = new Uint8Array([GS, 0x56, 0x41, 0x03]);
  const out = new Uint8Array(prefix.length + body.length + drawer.length + cut.length);
  out.set(prefix, 0);
  out.set(body, prefix.length);
  out.set(drawer, prefix.length + body.length);
  out.set(cut, prefix.length + body.length + drawer.length);
  return out;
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
