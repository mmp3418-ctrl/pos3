import type { AppDb } from "@/lib/data/db";
import { getCurrencyScale, majorToMinor } from "@/lib/money";
import { currentId, readerFor } from "@/lib/offline/reader";
import type { RefundRecord } from "@/lib/print/documents";
import { qtyToMilli } from "@/lib/qty";
import { refundLineTotalMinor } from "@/lib/sales/refund-math";
import { isMissingRelation } from "@/lib/sales/schema";
import type { SaleDetails, SalesStore } from "@/lib/sales/types";

type Row = Record<string, unknown>;

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function num(value: unknown): number | string {
  return typeof value === "number" || (typeof value === "string" && value.trim()) ? value : 0;
}

/** Looks up the SKU or barcode of each product. */
export async function loadProductCodes(remote: AppDb, productIds: string[]): Promise<Record<string, string>> {
  const ids = [...new Set(productIds)].filter(Boolean);
  if (ids.length === 0) {
    return {};
  }
  const db = await readerFor(remote, ["products"], { localOnly: true });

  const withSku = await db.from("products").select("id, sku, barcode").in("id", ids);
  const result = withSku.error
    ? await db.from("products").select("id, barcode").in("id", ids)
    : withSku;
  if (result.error) {
    console.warn("product codes unavailable", result.error.code);
    return {};
  }

  const codes: Record<string, string> = {};
  for (const row of (result.data ?? []) as Row[]) {
    const code = str(row.sku) ?? str(row.barcode);
    if (code) {
      codes[String(row.id)] = code;
    }
  }
  return codes;
}

/** Returns null when the database has no refund records table. */
export async function loadSaleRefunds(
  remote: AppDb,
  details: SaleDetails,
  store: Pick<SalesStore, "currency_code" | "locale">,
  withCodes: boolean,
): Promise<RefundRecord[] | null> {
  const db = await readerFor(remote, ["sale_refunds", "sale_refund_items"], { localOnly: true });
  const scale = getCurrencyScale(store.currency_code, store.locale);
  const minor = (value: unknown) => majorToMinor(num(value), scale);

  const refunds = await db
    .from("sale_refunds")
    .select("*")
    .eq("sale_id", db === remote ? details.sale.id : await currentId(details.sale.id))
    .order("created_at", { ascending: false })
    .limit(50);
  if (refunds.error) {
    if (isMissingRelation(refunds.error, "sale_refunds")) {
      return null;
    }
    throw new Error("تعذر تحميل إشعارات المرتجع.");
  }

  const rows = (refunds.data ?? []) as unknown as Row[];
  if (rows.length === 0) {
    return [];
  }

  const [items, codes] = await Promise.all([
    db
      .from("sale_refund_items")
      .select("*")
      .in("refund_id", rows.map((row) => String(row.id)))
      .limit(1000),
    withCodes ? loadProductCodes(db, details.items.map((item) => item.product_id)) : {},
  ]);
  if (items.error && !isMissingRelation(items.error, "sale_refund_items")) {
    throw new Error("تعذر تحميل أصناف المرتجع.");
  }
  const itemRows = (items.data ?? []) as unknown as Row[];
  const codeById: Record<string, string> = codes;

  return rows.map((row) => {
    const total = minor(row.total ?? row.amount);
    const debt = minor(row.debt_reduction);
    return {
      id: String(row.id),
      refund_number: str(row.refund_number) ?? `RF-${String(row.id).slice(0, 8).toUpperCase()}`,
      invoice_number: details.sale.invoice_number,
      customer_name: details.sale.customer_name,
      created_at: String(row.created_at),
      subtotal_minor: row.subtotal === undefined ? total : minor(row.subtotal),
      discount_minor: minor(row.discount),
      total_minor: total,
      cash_refund_minor: row.cash_refund === undefined ? total - debt : minor(row.cash_refund),
      debt_reduction_minor: debt,
      notes: str(row.notes) ?? str(row.note),
      items: itemRows
        .filter((item) => item.refund_id === row.id)
        .map((item) => {
          const source = details.items.find((entry) => entry.id === item.sale_item_id);
          const productId = str(item.product_id) ?? source?.product_id ?? "";
          const qty = qtyToMilli(num(item.qty));
          const price = item.unit_price === undefined ? (source?.unit_price_minor ?? 0) : minor(item.unit_price);
          const lineTotal = item.line_total ?? item.total;
          return {
            id: String(item.id),
            name: source?.name ?? "صنف غير متاح",
            code: codeById[productId] ?? null,
            qty_milli: qty,
            unit_price_minor: price,
            line_total_minor: lineTotal === undefined ? refundLineTotalMinor(price, qty) : minor(lineTotal),
          };
        }),
    };
  });
}

/** Rebuilds a refund notice from the sale when no separate refund records exist. */
export function refundFromSale(details: SaleDetails, codes: Record<string, string> = {}): RefundRecord {
  const items = details.items
    .filter((item) => item.refunded_qty_milli > 0)
    .map((item) => ({
      id: item.id,
      name: item.name,
      code: codes[item.product_id] ?? null,
      qty_milli: item.refunded_qty_milli,
      unit_price_minor: item.unit_price_minor,
      line_total_minor: refundLineTotalMinor(item.unit_price_minor, item.refunded_qty_milli),
    }));
  const total = details.sale.refunded_minor || details.sale.total_minor;
  const subtotal = Math.max(total, items.reduce((acc, item) => acc + item.line_total_minor, 0));
  return {
    id: `sale-${details.sale.id}`,
    refund_number: `RF-${details.sale.invoice_number}`,
    invoice_number: details.sale.invoice_number,
    customer_name: details.sale.customer_name,
    created_at: details.sale.created_at,
    subtotal_minor: subtotal,
    discount_minor: subtotal - total,
    total_minor: total,
    cash_refund_minor: total,
    debt_reduction_minor: 0,
    notes: null,
    items,
  };
}
