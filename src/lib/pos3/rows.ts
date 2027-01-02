import { decimal, fixed } from "@/lib/offline/amounts";
import type { Row } from "@/lib/offline/tables";
import { liveTable } from "@/lib/pos3/schema";

type Fields = Record<string, unknown>;

function asRecord(value: unknown): Fields | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : null;
}

function pick(row: Fields, ...keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) {
      return row[key];
    }
  }
  return undefined;
}

function parseItems(value: unknown): Fields[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is Fields => Boolean(item) && typeof item === "object" && !Array.isArray(item));
  }
  if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parseItems(parsed) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function compact(row: Fields): Fields {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));
}

function stockOf(row: Fields): unknown {
  return pick(row, "stock", "quantity", "stock_qty");
}

/** Maps an internal write onto the live pos3_* columns. Unknown columns are dropped. */
export function toLiveWrite(table: string, row: Fields): Fields {
  const live = liveTable(table);
  if (live === "pos3_products") {
    const stock = stockOf(row);
    return compact({
      id: row.id,
      name: row.name,
      price: pick(row, "price", "sale_price", "sell_price"),
      wholesale_price: row.wholesale_price,
      stock,
      quantity: pick(row, "quantity", "stock", "stock_qty") ?? stock,
      updated_at: row.updated_at,
    });
  }
  if (live === "pos3_customers") {
    return compact({
      id: row.id,
      name: row.name,
      phone: row.phone ?? null,
      balance: row.balance,
      notes: pick(row, "notes", "note") ?? null,
      updated_at: row.updated_at,
    });
  }
  if (live === "pos3_sales") {
    return compact({
      id: row.id,
      invoice_number: row.invoice_number,
      customer_id: row.customer_id ?? null,
      shift_id: row.shift_id ?? null,
      total: row.total,
      subtotal: row.subtotal,
      discount: row.discount,
      paid_amount: pick(row, "paid_amount", "total"),
      payment_method: row.payment_method,
      items: row.items ?? [],
      created_at: row.created_at,
    });
  }
  if (live === "pos3_shifts") {
    return compact({
      id: row.id,
      opened_at: row.opened_at,
      closed_at: row.closed_at ?? null,
      opening_cash: row.opening_cash,
      expected_cash: pick(row, "expected_cash", "opening_cash"),
      closing_cash: pick(row, "closing_cash", "actual_cash") ?? null,
      status: row.status,
    });
  }
  if (live === "pos3_expenses") {
    return compact({
      id: row.id,
      shift_id: row.shift_id ?? null,
      amount: row.amount,
      category: pick(row, "category", "title") ?? "",
      title: pick(row, "title", "notes", "note", "category") ?? "",
      created_at: row.created_at,
    });
  }
  if (live === "pos3_purchases") {
    return compact({
      id: row.id,
      invoice_number: row.invoice_number,
      supplier_name: pick(row, "supplier_name", "name") ?? "",
      total: row.total,
      subtotal: pick(row, "subtotal", "total"),
      items: row.items ?? [],
      created_at: row.created_at,
    });
  }
  if (live === "pos3_returns") {
    return compact({
      id: row.id,
      sale_id: row.sale_id,
      items: row.items ?? [],
      refund_total: pick(row, "refund_total", "total"),
      created_at: row.created_at,
    });
  }
  if (live === "pos3_settings") {
    const invoice = asRecord(row.invoice_settings) ?? {};
    return compact({
      id: typeof row.id === "string" || typeof row.id === "boolean" ? row.id : "default",
      store_name: row.store_name,
      phone: row.phone ?? null,
      address: row.address ?? null,
      tax_number: row.tax_number ?? null,
      currency: pick(row, "currency", "currency_code"),
      pinned_product_ids: row.pinned_product_ids,
      invoice_settings: {
        show_tax: invoice.show_tax ?? row.show_tax_on_invoice ?? false,
        auto_print: invoice.auto_print ?? row.auto_print_receipt ?? true,
        footer_text: invoice.footer_text ?? row.receipt_footer ?? row.invoice_footer ?? "",
        header_text: invoice.header_text ?? row.receipt_header ?? row.invoice_header ?? "",
        paper_width: invoice.paper_width ?? "80mm",
        show_wholesale_note: invoice.show_wholesale_note ?? false,
      },
      updated_at: row.updated_at,
    });
  }
  if (live === "pos3_users") {
    return compact({
      id: row.id,
      username: row.username,
      password_hash: row.password_hash,
      role: row.role,
      is_active: row.is_active,
      created_at: row.created_at,
      updated_at: row.updated_at,
    });
  }
  return { ...row };
}

export function saleLinePayload(line: Fields): Fields {
  const qty = pick(line, "qty", "quantity") ?? 0;
  const unitPrice = pick(line, "unit_price", "price") ?? 0;
  const total = pick(line, "total", "line_total") ?? decimal(fixed(unitPrice) && fixed(qty) ? 0 : 0);
  return compact({
    product_id: line.product_id,
    name: line.name,
    qty,
    quantity: qty,
    unit_price: unitPrice,
    price: unitPrice,
    total: pick(line, "total", "line_total") ?? total,
    line_total: pick(line, "line_total", "total") ?? total,
  });
}

export function explodeSaleItems(sales: Row[]): Row[] {
  const items: Row[] = [];
  for (const sale of sales) {
    for (const [index, line] of parseItems(sale.items).entries()) {
      const productId = String(line.product_id ?? line.id ?? `${index}`);
      const qty = pick(line, "qty", "quantity") ?? 0;
      const unitPrice = pick(line, "unit_price", "price") ?? 0;
      const total = pick(line, "total", "line_total") ?? decimal(0);
      items.push({
        id: `${sale.id}:${productId}`,
        sale_id: sale.id,
        product_id: productId,
        qty: typeof qty === "number" || typeof qty === "string" ? decimal(fixed(qty)) : decimal(0),
        unit_price: typeof unitPrice === "number" || typeof unitPrice === "string" ? decimal(fixed(unitPrice)) : decimal(0),
        line_total: typeof total === "number" || typeof total === "string" ? decimal(fixed(total)) : decimal(0),
      });
    }
  }
  return items;
}

export function explodeReturnItems(returns: Row[]): { refunds: Row[]; refundItems: Row[] } {
  const refundItems: Row[] = [];
  const refunds = returns.map((row) => {
    const lines = parseItems(row.items);
    let subtotal = 0;
    for (const [index, line] of lines.entries()) {
      const productId = String(line.product_id ?? line.id ?? `${index}`);
      const qty = fixed(pick(line, "qty", "quantity") ?? 0);
      const unitPrice = fixed(pick(line, "unit_price", "price") ?? 0);
      const total = fixed(pick(line, "total", "line_total") ?? decimal(0));
      subtotal += total || 0;
      refundItems.push({
        id: `${row.id}:${productId}`,
        refund_id: row.id,
        sale_item_id: String(line.sale_item_id ?? `${row.sale_id}:${productId}`),
        product_id: productId,
        qty: decimal(qty),
        unit_price: decimal(unitPrice),
        line_total: decimal(total),
      });
    }
    return {
      ...row,
      total: row.total ?? row.refund_total ?? decimal(subtotal),
      refund_total: row.refund_total ?? row.total ?? decimal(subtotal),
    };
  });
  return { refunds, refundItems };
}

/** Flattens pos3_settings.invoice_settings into the names the rest of the app reads. */
export function expandSettingsRow(row: Fields): Fields {
  const invoice = asRecord(row.invoice_settings) ?? {};
  return {
    ...row,
    currency_code: row.currency_code ?? row.currency,
    receipt_header: row.receipt_header ?? invoice.header_text ?? null,
    receipt_footer: row.receipt_footer ?? invoice.footer_text ?? null,
    invoice_header: row.invoice_header ?? invoice.header_text ?? null,
    invoice_footer: row.invoice_footer ?? invoice.footer_text ?? null,
    auto_print_receipt: row.auto_print_receipt ?? invoice.auto_print ?? true,
    show_tax_on_invoice: row.show_tax_on_invoice ?? invoice.show_tax ?? false,
    pinned_product_ids: Array.isArray(row.pinned_product_ids) ? row.pinned_product_ids : [],
  };
}
