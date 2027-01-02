import { decimal, fixed, lineTotal, roundDiv } from "@/lib/offline/amounts";
import type { MirroredTable, Row } from "@/lib/offline/tables";

type Raw = Record<string, unknown>;

const pick = (row: Raw, ...keys: string[]) => {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) {
      return row[key];
    }
  }
  return null;
};

const amount = (value: unknown) => decimal(fixed(value));

/** Brings rows from either database layout into the shape the app's loaders read. */
export function normalizeRow(table: MirroredTable, raw: Raw): Row {
  const row = { ...raw, id: String(raw.id) } as Row;
  switch (table) {
    case "categories":
      return { ...row, is_active: raw.is_active !== false };
    case "products":
      return {
        ...row,
        category_id: raw.category_id ?? null,
        barcode: raw.barcode || null,
        sku: raw.sku || null,
        cost_price: amount(raw.cost_price),
        sale_price: amount(pick(raw, "sale_price", "sell_price", "price")),
        wholesale_price: amount(raw.wholesale_price),
        stock_qty: amount(pick(raw, "stock_qty", "stock", "quantity")),
        min_stock_alert: amount(raw.min_stock_alert),
        is_active: raw.is_active !== false,
        allow_backorder: raw.allow_backorder === true,
      };
    case "customers":
    case "suppliers":
      return {
        ...row,
        phone: raw.phone || null,
        address: raw.address ?? null,
        notes: raw.notes ?? null,
        balance: amount(raw.balance),
        is_active: raw.is_active !== false,
      };
    case "shifts": {
      const owner = pick(raw, "cashier_id", "user_id", "opened_by");
      return {
        ...row,
        cashier_id: owner,
        user_id: owner,
        opened_by: owner,
        opening_cash: amount(raw.opening_cash),
        closing_cash: pick(raw, "closing_cash", "actual_cash"),
        notes: raw.notes || null,
      };
    }
    case "sales": {
      const owner = pick(raw, "cashier_id", "created_by");
      const paid = "paid_amount" in raw ? raw.paid_amount : raw.total;
      const remaining = raw.remaining_amount ?? decimal(Math.max(0, fixed(raw.total) - fixed(paid)));
      return {
        ...row,
        ...("paid_amount" in raw ? {} : { paid_amount: amount(paid) }),
        status: raw.status ?? "paid",
        invoice_number: String(raw.invoice_number ?? ""),
        customer_id: raw.customer_id ?? null,
        shift_id: raw.shift_id ?? null,
        cashier_id: owner,
        created_by: owner,
        remaining_amount: amount(remaining),
      };
    }
    case "sale_items":
      return { ...row, line_total: amount(pick(raw, "line_total", "total")) };
    case "expenses":
      return { ...row, category: pick(raw, "category", "title") ?? "", notes: pick(raw, "notes", "note", "title") || null, shift_id: raw.shift_id ?? null };
    case "sale_refunds":
      return { ...row, total: amount(pick(raw, "total", "refund_total")), sale_id: raw.sale_id ?? null };
    case "purchases": {
      const paid = pick(raw, "paid_amount", "total");
      return {
        ...row,
        invoice_number: String(raw.invoice_number ?? ""),
        supplier_id: raw.supplier_id ?? null,
        supplier_name: raw.supplier_name ?? null,
        paid_amount: amount(paid),
        remaining_amount: amount(raw.remaining_amount ?? decimal(Math.max(0, fixed(raw.total) - fixed(paid)))),
        payment_method: raw.payment_method ?? "cash",
        status: raw.status ?? "paid",
      };
    }
    case "payments": {
      const linked = raw.entity_type === "customer" ? raw.entity_id : null;
      return {
        ...row,
        customer_id: raw.customer_id ?? linked ?? null,
        sale_id: raw.sale_id ?? null,
        payment_method: pick(raw, "payment_method", "method"),
        notes: pick(raw, "notes", "note"),
      };
    }
    case "stock_movements": {
      const type = pick(raw, "movement_type", "type", "reason");
      return {
        ...row,
        movement_type: type === "return" ? "sale_return" : type,
        qty: amount(pick(raw, "qty", "qty_change", "delta_qty")),
        notes: pick(raw, "notes", "note"),
      };
    }
    default:
      return row;
  }
}

/**
 * Some databases keep refunded quantities on sale_items and have no refund
 * tables. This rebuilds one refund per sale so those quantities stay visible.
 */
export function deriveRefunds(sales: Row[], items: Row[]): { refunds: Row[]; refundItems: Row[] } {
  const bySale = new Map<string, Row[]>();
  for (const item of items) {
    if (fixed(item.refunded_qty) > 0) {
      const key = String(item.sale_id);
      bySale.set(key, [...(bySale.get(key) ?? []), item]);
    }
  }
  const refunds: Row[] = [];
  const refundItems: Row[] = [];
  for (const sale of sales) {
    const returned = bySale.get(sale.id);
    if (!returned) {
      continue;
    }
    const id = `derived-${sale.id}`;
    let subtotal = 0;
    for (const item of returned) {
      const total = lineTotal(fixed(item.unit_price), fixed(item.refunded_qty));
      subtotal += total;
      refundItems.push({
        id: `derived-${item.id}`,
        refund_id: id,
        sale_item_id: item.id,
        product_id: item.product_id,
        qty: amount(item.refunded_qty),
        unit_price: amount(item.unit_price),
        line_total: decimal(total),
      });
    }
    const saleSubtotal = fixed(sale.subtotal);
    const full = sale.status === "refunded";
    const total = full
      ? Math.min(subtotal, fixed(sale.total))
      : subtotal - (saleSubtotal > 0 ? Math.min(subtotal, roundDiv(fixed(sale.discount) * subtotal, saleSubtotal)) : 0);
    const debt = Math.min(total, fixed(sale.remaining_amount));
    refunds.push({
      id,
      sale_id: sale.id,
      refund_number: `RF-${sale.invoice_number}`,
      subtotal: decimal(subtotal),
      discount: decimal(subtotal - total),
      total: decimal(total),
      cash_refund: decimal(total - debt),
      debt_reduction: decimal(debt),
      notes: null,
      created_at: sale.created_at,
    });
  }
  return { refunds, refundItems };
}
