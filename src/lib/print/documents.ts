import type { CustomerLedger, CustomerPaymentRow, CustomerRow, CustomerSaleRow } from "@/lib/customers/types";
import {
  formatCurrency,
  formatDateOnly,
  formatDateTime,
  getPaymentMethodLabel,
  getSaleStatusLabel,
} from "@/lib/format";
import type { CompletedReceipt } from "@/lib/pos/types";
import { formatTaxPercent, includedTaxMinor } from "@/lib/pricing";
import { assertInvoiceParity, buildInvoiceLines, receiptItemLineMinor } from "@/lib/print/invoice-math";
import { formatQty, qtyToMilli } from "@/lib/qty";
import { effectiveTaxRate } from "@/lib/settings/options";
import type { DocumentSnapshotType } from "@/types/database";

export type PrintFormat = "thermal" | "a4";
export type PrintDocumentKind = "sale" | "refund" | "statement" | "balances" | "debt" | "settlement";

export const DOCUMENT_TITLES: Record<PrintDocumentKind, string> = {
  sale: "فاتورة مبيعات",
  refund: "إشعار مرتجع",
  statement: "كشف حساب عميل",
  balances: "كشف أرصدة العملاء",
  debt: "سند دين",
  settlement: "سند تسوية",
};

export type DocRow = { label: string; value: string; ltr?: boolean; total?: boolean };
export type DocColumn = { label: string; align?: "end" | "center"; a4Only?: boolean };
export type DocCell = string | { text: string; code?: string | null; ltr?: boolean };
export type DocSection = {
  title?: string;
  columns: DocColumn[];
  rows: Array<{ key: string; cells: DocCell[] }>;
  empty?: string;
};

export type PrintDocument = {
  kind: PrintDocumentKind;
  title: string;
  number: string;
  issuedAt: string;
  meta: DocRow[];
  sections: DocSection[];
  summary: DocRow[];
  note?: string | null;
  signatures?: [string, string];
  warning?: string | null;
};

export type SnapshotRef = { type: DocumentSnapshotType; key: string };

export type PrintContext = {
  currency_code: string;
  locale: string;
  timezone: string;
  show_discount_on_invoice: boolean;
  show_tax_on_invoice: boolean;
  show_sku_on_receipt: boolean;
  taxRate: number;
};

export type PrintSettingsSource = Omit<PrintContext, "taxRate"> & {
  tax_enabled: boolean;
  tax_rate: number;
};

export function printContextOf(settings: PrintSettingsSource, frozenTaxRate?: number): PrintContext {
  return {
    currency_code: settings.currency_code,
    locale: settings.locale,
    timezone: settings.timezone,
    show_discount_on_invoice: settings.show_discount_on_invoice,
    show_tax_on_invoice: settings.show_tax_on_invoice,
    show_sku_on_receipt: settings.show_sku_on_receipt,
    taxRate: frozenTaxRate ?? effectiveTaxRate(settings),
  };
}

const LEDGER_LIMIT = 50;
const CUSTOMER_SIGNATURES: [string, string] = ["توقيع العميل", "توقيع المسؤول"];

function helpers(ctx: PrintContext) {
  const money = (minor: number) => formatCurrency(minor, ctx.currency_code, ctx.locale);
  const dateTime = (value: string) =>
    formatDateTime(value, { locale: ctx.locale, timeZone: ctx.timezone });
  const date = (value: string) => formatDateOnly(value, ctx.timezone);
  const amount = (label: string, minor: number, total = false): DocRow => ({
    label,
    value: money(minor),
    total,
  });
  const taxRows = (totalMinor: number): DocRow[] =>
    ctx.show_tax_on_invoice && ctx.taxRate > 0
      ? [amount(`شامل ضريبة ${formatTaxPercent(ctx.taxRate)}%`, includedTaxMinor(totalMinor, ctx.taxRate))]
      : [];
  const code = (value: string | null | undefined) => (ctx.show_sku_on_receipt ? value : null);
  return { money, dateTime, date, amount, taxRows, code };
}

function sum<T>(rows: T[], pick: (row: T) => number): number {
  return rows.reduce((total, row) => total + pick(row), 0);
}

function shortRef(prefix: string, id: string): string {
  return `${prefix}-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

function customerMeta(customer: Pick<CustomerRow, "name" | "phone">): DocRow[] {
  return [
    { label: "العميل", value: customer.name },
    ...(customer.phone ? [{ label: "هاتف العميل", value: customer.phone, ltr: true }] : []),
  ];
}

const ITEM_COLUMNS: DocColumn[] = [
  { label: "الصنف" },
  { label: "الكمية", align: "center" },
  { label: "سعر الوحدة", align: "end", a4Only: true },
  { label: "الإجمالي", align: "end" },
];

export function buildSaleDocument(
  receipt: CompletedReceipt,
  ctx: PrintContext,
  codes: Record<string, string> = {},
): PrintDocument {
  const { money, dateTime, amount, taxRows, code } = helpers(ctx);
  const parity = assertInvoiceParity(receipt);
  const showLineDiscount = ctx.show_discount_on_invoice && receipt.discount_minor > 0;
  const lines = buildInvoiceLines(receipt);

  return {
    kind: "sale",
    title: DOCUMENT_TITLES.sale,
    number: receipt.invoice_number,
    issuedAt: dateTime(receipt.created_at),
    meta: [
      ...(receipt.customer_name ? [{ label: "العميل", value: receipt.customer_name }] : []),
      { label: "الكاشير", value: receipt.cashier_name },
      { label: "طريقة الدفع", value: getPaymentMethodLabel(receipt.payment_method) },
    ],
    sections: [
      {
        columns: showLineDiscount
          ? [...ITEM_COLUMNS.slice(0, 3), { label: "الخصم", align: "end", a4Only: true }, ITEM_COLUMNS[3]]
          : ITEM_COLUMNS,
        rows: receipt.items.map((item, index) => ({
          key: `${item.product_id}-${index}`,
          cells: [
            { text: item.name, code: code(item.barcode ?? codes[item.product_id]) },
            formatQty(qtyToMilli(item.qty)),
            money(item.unit_price_minor),
            ...(showLineDiscount ? [money(lines[index].discount_minor)] : []),
            money(receiptItemLineMinor(item)),
          ],
        })),
      },
    ],
    summary: [
      amount("المجموع الفرعي", receipt.subtotal_minor),
      ...(ctx.show_discount_on_invoice ? [amount("الخصم", receipt.discount_minor)] : []),
      amount("الإجمالي", receipt.total_minor, true),
      ...taxRows(receipt.total_minor),
      amount("المدفوع", receipt.paid_minor),
      ...(receipt.change_minor > 0 ? [amount("الباقي", receipt.change_minor)] : []),
      ...(receipt.remaining_minor > 0 ? [amount("الدين المتبقي", receipt.remaining_minor)] : []),
    ],
    warning: parity.error,
  };
}

export type RefundRecord = {
  id: string;
  refund_number: string;
  invoice_number: string;
  customer_name: string | null;
  created_at: string;
  subtotal_minor: number;
  discount_minor: number;
  total_minor: number;
  cash_refund_minor: number;
  debt_reduction_minor: number;
  notes: string | null;
  items: Array<{
    id: string;
    name: string;
    code: string | null;
    qty_milli: number;
    unit_price_minor: number;
    line_total_minor: number;
  }>;
};

export function buildRefundDocument(refund: RefundRecord, ctx: PrintContext): PrintDocument {
  const { money, dateTime, amount, taxRows, code } = helpers(ctx);
  return {
    kind: "refund",
    title: DOCUMENT_TITLES.refund,
    number: refund.refund_number,
    issuedAt: dateTime(refund.created_at),
    meta: [
      { label: "الفاتورة الأصلية", value: refund.invoice_number, ltr: true },
      ...(refund.customer_name ? [{ label: "العميل", value: refund.customer_name }] : []),
    ],
    sections: [
      {
        columns: ITEM_COLUMNS,
        rows: refund.items.map((item) => ({
          key: item.id,
          cells: [
            { text: item.name, code: code(item.code) },
            formatQty(item.qty_milli),
            money(item.unit_price_minor),
            money(item.line_total_minor),
          ],
        })),
        empty: "تفاصيل الأصناف المرتجعة غير متاحة.",
      },
    ],
    summary: [
      amount("المجموع الفرعي", refund.subtotal_minor),
      ...(refund.discount_minor > 0 ? [amount("الخصم الموزّع", refund.discount_minor)] : []),
      amount("قيمة المرتجع", refund.total_minor, true),
      ...taxRows(refund.total_minor),
      amount("المردود للعميل", refund.cash_refund_minor),
      ...(refund.debt_reduction_minor > 0 ? [amount("تخفيض الدين", refund.debt_reduction_minor)] : []),
    ],
    note: refund.notes,
    signatures: CUSTOMER_SIGNATURES,
  };
}

type StatementCustomer = Pick<CustomerRow, "id" | "name" | "phone" | "balance_minor">;

export function statementSnapshotRef(customer: StatementCustomer, ledger: CustomerLedger): SnapshotRef {
  const latest = ledger.sales[0]?.id ?? ledger.payments[0]?.id ?? "empty";
  return {
    type: "statement",
    key: `${customer.id}:${customer.balance_minor}:${ledger.payments.length}:${latest}`.slice(0, 120),
  };
}

export function buildStatementDocument(
  customer: StatementCustomer,
  ledger: CustomerLedger,
  issuedAt: string,
  ctx: PrintContext,
): PrintDocument {
  const { money, dateTime, date, amount } = helpers(ctx);
  const active = ledger.sales.filter((sale) => sale.status !== "void" && sale.status !== "draft");
  const truncated = ledger.sales.length >= LEDGER_LIMIT || ledger.payments.length >= LEDGER_LIMIT;

  return {
    kind: "statement",
    title: DOCUMENT_TITLES.statement,
    number: shortRef("ST", customer.id),
    issuedAt: dateTime(issuedAt),
    meta: customerMeta(customer),
    sections: [
      {
        title: "الفواتير",
        columns: [
          { label: "الفاتورة" },
          { label: "التاريخ", a4Only: true },
          { label: "الحالة", a4Only: true },
          { label: "الإجمالي", align: "end" },
          { label: "المتبقي", align: "end" },
        ],
        rows: ledger.sales.map((sale) => ({
          key: sale.id,
          cells: [
            { text: sale.invoice_number, ltr: true },
            date(sale.created_at),
            getSaleStatusLabel(sale.status),
            money(sale.total_minor),
            money(sale.remaining_minor),
          ],
        })),
        empty: "لا توجد فواتير.",
      },
      {
        title: "المدفوعات",
        columns: [
          { label: "التاريخ" },
          { label: "الطريقة" },
          { label: "ملاحظة", a4Only: true },
          { label: "المبلغ", align: "end" },
        ],
        rows: ledger.payments.map((payment) => ({
          key: payment.id,
          cells: [
            date(payment.created_at),
            getPaymentMethodLabel(payment.payment_method),
            payment.notes ?? "—",
            money(payment.amount_minor),
          ],
        })),
        empty: ledger.payments_unavailable ? "سجل المدفوعات غير متاح." : "لا توجد مدفوعات.",
      },
    ],
    summary: [
      amount("إجمالي الفواتير", sum(active, (sale) => sale.total_minor)),
      ...(ledger.payments_unavailable
        ? []
        : [amount("إجمالي المدفوعات", sum(ledger.payments, (payment) => payment.amount_minor))]),
      amount("الرصيد المستحق", customer.balance_minor, true),
    ],
    note: truncated ? `يعرض الكشف أحدث ${LEDGER_LIMIT} حركة من كل نوع.` : null,
    signatures: CUSTOMER_SIGNATURES,
  };
}

export function buildBalancesDocument(
  customers: StatementCustomer[],
  issuedAt: string,
  ctx: PrintContext,
): PrintDocument {
  const { money, dateTime, amount } = helpers(ctx);
  return {
    kind: "balances",
    title: DOCUMENT_TITLES.balances,
    number: `BL-${issuedAt.slice(0, 10).replace(/-/g, "")}`,
    issuedAt: dateTime(issuedAt),
    meta: [],
    sections: [
      {
        columns: [{ label: "العميل" }, { label: "الهاتف", a4Only: true }, { label: "الرصيد", align: "end" }],
        rows: customers.map((customer) => ({
          key: customer.id,
          cells: [customer.name, { text: customer.phone ?? "—", ltr: true }, money(customer.balance_minor)],
        })),
        empty: "لا يوجد عملاء.",
      },
    ],
    summary: [
      { label: "عدد العملاء", value: String(customers.length) },
      amount(
        "إجمالي الذمم المدينة",
        sum(customers, (customer) => Math.max(0, customer.balance_minor)),
        true,
      ),
    ],
  };
}

export function buildDebtDocument(
  customer: StatementCustomer,
  sale: CustomerSaleRow | null,
  issuedAt: string,
  ctx: PrintContext,
): PrintDocument {
  const { dateTime, amount } = helpers(ctx);
  const due = sale ? sale.remaining_minor : customer.balance_minor;
  return {
    kind: "debt",
    title: DOCUMENT_TITLES.debt,
    number: sale ? sale.invoice_number : shortRef("DB", customer.id),
    issuedAt: dateTime(sale ? sale.created_at : issuedAt),
    meta: customerMeta(customer),
    sections: [],
    summary: [
      ...(sale
        ? [amount("إجمالي الفاتورة", sale.total_minor), amount("المدفوع", sale.paid_minor)]
        : []),
      amount("المبلغ المستحق", due, true),
    ],
    note: `يقر العميل ${customer.name} بأن المبلغ المستحق المبيّن أعلاه دين في ذمته لصالح المحل.`,
    signatures: CUSTOMER_SIGNATURES,
  };
}

export function buildSettlementDocument(
  customer: StatementCustomer,
  payment: CustomerPaymentRow,
  ctx: PrintContext,
  options: { invoiceNumber?: string | null; balanceAfterMinor?: number } = {},
): PrintDocument {
  const { dateTime, amount } = helpers(ctx);
  return {
    kind: "settlement",
    title: DOCUMENT_TITLES.settlement,
    number: shortRef("RC", payment.id),
    issuedAt: dateTime(payment.created_at),
    meta: [
      ...customerMeta(customer),
      { label: "طريقة الدفع", value: getPaymentMethodLabel(payment.payment_method) },
      ...(options.invoiceNumber
        ? [{ label: "عن الفاتورة", value: options.invoiceNumber, ltr: true }]
        : []),
    ],
    sections: [],
    summary: [
      amount("المبلغ المسدَّد", payment.amount_minor, true),
      ...(options.balanceAfterMinor !== undefined
        ? [amount("الرصيد بعد السداد", options.balanceAfterMinor)]
        : []),
    ],
    note: [`استلمنا من ${customer.name} المبلغ المبيّن أعلاه سدادًا من الحساب.`, payment.notes]
      .filter(Boolean)
      .join("\n"),
    signatures: ["توقيع المستلم", "توقيع العميل"],
  };
}
