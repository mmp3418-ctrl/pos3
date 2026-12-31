import { includedTaxMinor } from "@/lib/pricing";
import type { CartItem, CompletedReceipt } from "@/lib/pos/types";
import { qtyToMilli } from "@/lib/qty";
import { refundLineTotalMinor } from "@/lib/sales/refund-math";

export function receiptItemLineMinor(item: CartItem): number {
  if (Number.isInteger(item.line_total_minor)) {
    return item.line_total_minor as number;
  }

  return refundLineTotalMinor(item.unit_price_minor, qtyToMilli(item.qty));
}

export type InvoiceLineView = {
  product_id: string;
  name: string;
  qty: number;
  unit_price_minor: number;
  discount_minor: number;
  line_total_minor: number;
};

export function allocateInvoiceDiscount(
  lineTotals: number[],
  discountMinor: number,
): number[] {
  const subtotal = lineTotals.reduce((sum, value) => sum + value, 0);
  if (discountMinor <= 0 || subtotal <= 0) {
    return lineTotals.map(() => 0);
  }

  const allocated = lineTotals.map((line) =>
    Math.trunc((line * discountMinor) / subtotal),
  );
  let remainder = discountMinor - allocated.reduce((sum, value) => sum + value, 0);

  for (let index = allocated.length - 1; index >= 0 && remainder > 0; index -= 1) {
    const room = lineTotals[index] - allocated[index];
    const take = Math.min(room, remainder);
    allocated[index] += take;
    remainder -= take;
  }

  return allocated;
}

export function buildInvoiceLines(receipt: CompletedReceipt): InvoiceLineView[] {
  const lineTotals = receipt.items.map((item) => receiptItemLineMinor(item));
  const discounts = allocateInvoiceDiscount(lineTotals, receipt.discount_minor);

  return receipt.items.map((item, index) => ({
    product_id: item.product_id,
    name: item.name,
    qty: item.qty,
    unit_price_minor: item.unit_price_minor,
    discount_minor: discounts[index] ?? 0,
    line_total_minor: (lineTotals[index] ?? 0) - (discounts[index] ?? 0),
  }));
}

/** Prices include tax, so this is the share of the total that is tax. */
export function invoiceTaxMinor(receipt: CompletedReceipt, taxRate: number): number {
  return includedTaxMinor(receipt.total_minor, taxRate);
}

export function assertInvoiceParity(receipt: CompletedReceipt): {
  ok: boolean;
  error: string | null;
} {
  const lines = receipt.items.map((item) => receiptItemLineMinor(item));
  const subtotal = lines.reduce((sum, value) => sum + value, 0);

  if (subtotal !== receipt.subtotal_minor) {
    return { ok: false, error: "مجموع البنود لا يطابق المجموع الفرعي المسجّل." };
  }

  if (receipt.subtotal_minor - receipt.discount_minor !== receipt.total_minor) {
    return { ok: false, error: "الإجمالي لا يطابق المجموع الفرعي بعد الخصم." };
  }

  if (receipt.paid_minor + receipt.remaining_minor !== receipt.total_minor) {
    return { ok: false, error: "المدفوع والمتبقي لا يطابقان إجمالي الفاتورة." };
  }

  return { ok: true, error: null };
}
