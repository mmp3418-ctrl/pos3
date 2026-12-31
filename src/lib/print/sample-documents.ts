import type { CustomerLedger, CustomerRow } from "@/lib/customers/types";
import { getCurrencyScale } from "@/lib/money";
import { roundingAdjustmentMinor, type RoundingRule } from "@/lib/pricing";
import {
  buildDebtDocument,
  buildRefundDocument,
  buildSaleDocument,
  buildSettlementDocument,
  buildStatementDocument,
  printContextOf,
  type PrintDocument,
  type PrintSettingsSource,
} from "@/lib/print/documents";

export const SAMPLE_KINDS = [
  { id: "sale", label: "فاتورة مبيعات" },
  { id: "refund", label: "إشعار مرتجع" },
  { id: "statement", label: "كشف حساب عميل" },
  { id: "debt", label: "سند دين" },
  { id: "settlement", label: "سند تسوية" },
] as const;

export type SampleKind = (typeof SAMPLE_KINDS)[number]["id"];

const ISSUED_AT = "2026-12-30T12:00:00.000Z";

/** Example data used only by the invoice preview in settings. */
export function buildSampleDocument(
  kind: SampleKind,
  settings: PrintSettingsSource & { invoice_prefix: string; rounding_rule: RoundingRule },
): PrintDocument {
  const currency = /^[A-Z]{3}$/.test(settings.currency_code) ? settings.currency_code : "LYD";
  const ctx = printContextOf({ ...settings, currency_code: currency });
  const scale = getCurrencyScale(currency, ctx.locale);
  const cents = (value: number) => Math.round((value * 10 ** scale) / 100);

  const invoiceNumber = `${settings.invoice_prefix}0001`;
  const items = [
    { product_id: "sample-1", name: "صنف تجريبي", barcode: "2000000000017", unit_price_minor: cents(2525), qty: 2 },
    { product_id: "sample-2", name: "صنف إضافي", barcode: "2000000000024", unit_price_minor: cents(1540), qty: 1 },
  ];
  const subtotal = items.reduce((sum, item) => sum + item.unit_price_minor * item.qty, 0);
  const baseDiscount = cents(500);
  const discount =
    baseDiscount +
    roundingAdjustmentMinor({ subtotalMinor: subtotal, discountMinor: baseDiscount, rule: settings.rounding_rule, scale });
  const total = subtotal - discount;
  const paid = cents(4000);
  const remaining = total - paid;

  const customer: CustomerRow = {
    id: "sample01",
    name: "عميل تجريبي",
    phone: "0910000000",
    address: null,
    notes: null,
    balance_minor: remaining,
    is_active: true,
    created_at: ISSUED_AT,
  };
  const ledger: CustomerLedger = {
    sales: [
      {
        id: "sample-sale",
        invoice_number: invoiceNumber,
        total_minor: total,
        paid_minor: paid,
        remaining_minor: remaining,
        payment_method: "cash",
        status: "partially_paid",
        created_at: ISSUED_AT,
      },
    ],
    payments: [
      { id: "sample02", amount_minor: paid, payment_method: "cash", notes: null, sale_id: "sample-sale", created_at: ISSUED_AT },
    ],
    payments_unavailable: false,
  };

  switch (kind) {
    case "refund":
      return buildRefundDocument(
        {
          id: "sample-refund",
          refund_number: "RF-0001",
          invoice_number: invoiceNumber,
          customer_name: customer.name,
          created_at: ISSUED_AT,
          subtotal_minor: items[1].unit_price_minor,
          discount_minor: 0,
          total_minor: items[1].unit_price_minor,
          cash_refund_minor: items[1].unit_price_minor,
          debt_reduction_minor: 0,
          notes: null,
          items: [
            {
              id: "sample-line",
              name: items[1].name,
              code: items[1].barcode,
              qty_milli: 1000,
              unit_price_minor: items[1].unit_price_minor,
              line_total_minor: items[1].unit_price_minor,
            },
          ],
        },
        ctx,
      );
    case "statement":
      return buildStatementDocument(customer, ledger, ISSUED_AT, ctx);
    case "debt":
      return buildDebtDocument(customer, ledger.sales[0], ISSUED_AT, ctx);
    case "settlement":
      return buildSettlementDocument(customer, ledger.payments[0], ctx, {
        invoiceNumber,
        balanceAfterMinor: remaining,
      });
    default:
      return buildSaleDocument(
        {
          invoice_number: invoiceNumber,
          created_at: ISSUED_AT,
          cashier_name: "المستخدم",
          customer_name: customer.name,
          items,
          subtotal_minor: subtotal,
          discount_minor: discount,
          total_minor: total,
          paid_minor: paid,
          tendered_minor: paid,
          change_minor: 0,
          remaining_minor: remaining,
          payment_method: "cash",
        },
        ctx,
      );
  }
}
