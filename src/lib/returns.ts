import { readCachedProducts, writeCachedProducts } from "@/lib/catalog";
import { fromMinor, toMinor } from "@/lib/money";
import { incrementStock } from "@/lib/pos/product-fields";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { readList, writeJson } from "@/lib/json-store";
import type { SalePayload } from "@/lib/pos/types";
import { toReturnRpcPayload } from "@/lib/return-rpc";
import { markSaleRefunded, readSales } from "@/lib/sales";
import { mergeByKey, pickRemoteOrCache } from "@/lib/sync-logic";
import { commitOp, deviceId, pendingOf } from "@/lib/syncEngine";

export const RETURNS_KEY = "cafe7070.returns";
export const RETURNS_OUTBOX_KEY = "cafe7070.returns-outbox";
export const RETURNS_CHANGED_EVENT = "cafe7070-returns-changed";

export type ReturnLine = {
  product_id: string;
  name: string;
  qty: number;
  unit_price: string;
  line_total: string;
};

export type ReturnPayload = {
  idempotency_key: string;
  sale_id: string;
  invoice_number?: number | null;
  cashier: string;
  reason: string;
  items: ReturnLine[];
  total: string;
  created_at: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function mapReturn(row: unknown): ReturnPayload | null {
  const data = asRecord(row) ?? asRecord(asRecord(row)?.payload);
  if (!data) {
    return null;
  }
  const items = (Array.isArray(data.items) ? data.items : [])
    .map((item) => {
      const line = asRecord(item);
      if (!line) {
        return null;
      }
      const qty = Number(line.qty ?? 0);
      const unit = toMinor(line.unit_price as string | number | undefined) ?? 0;
      const name = String(line.name ?? "").trim();
      if (!name || qty <= 0) {
        return null;
      }
      return {
        product_id: String(line.product_id ?? ""),
        name,
        qty,
        unit_price: fromMinor(unit),
        line_total: fromMinor(unit * qty),
      };
    })
    .filter((item): item is ReturnLine => Boolean(item));
  const id = String(data.idempotency_key ?? data.id ?? "").trim();
  const sale_id = String(data.sale_id ?? data.sale_idempotency_key ?? "").trim();
  const invoiceNumber = Number(data.invoice_number);
  if (!id || (!sale_id && !(Number.isInteger(invoiceNumber) && invoiceNumber > 0))) {
    return null;
  }
  const total =
    toMinor((data.refund_total ?? data.total) as string | number | undefined) ??
    items.reduce((sum, line) => sum + (toMinor(line.line_total) ?? 0), 0);
  return {
    idempotency_key: id,
    sale_id,
    invoice_number: Number.isInteger(invoiceNumber) && invoiceNumber > 0 ? invoiceNumber : null,
    cashier: String(data.cashier_username ?? data.cashier ?? ""),
    reason: String(data.reason ?? data.notes ?? ""),
    items,
    total: fromMinor(total),
    created_at: String(data.created_at ?? new Date().toISOString()),
  };
}

export function readReturns(): ReturnPayload[] {
  return readList(RETURNS_KEY)
    .map(mapReturn)
    .filter((row): row is ReturnPayload => Boolean(row))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function writeReturns(rows: ReturnPayload[]): ReturnPayload[] {
  writeJson(RETURNS_KEY, rows);
  emitEvent(RETURNS_CHANGED_EVENT);
  return rows;
}

export function returnedQtyForSale(sale: SalePayload | string, productId: string): number {
  const saleId = typeof sale === "string" ? sale : sale.idempotency_key;
  const invoice = typeof sale === "string" ? null : sale.invoice_number;
  const uuid = typeof sale === "string" ? "" : sale.id ?? "";
  return readReturns()
    .filter((row) => row.sale_id === saleId || row.sale_id === uuid || (invoice != null && row.invoice_number === invoice))
    .reduce((sum, row) => {
      return sum + row.items.filter((item) => item.product_id === productId).reduce((lineSum, item) => lineSum + item.qty, 0);
    }, 0);
}

export function remainingReturnQty(sale: SalePayload, productId: string): number {
  const sold = sale.items.filter((item) => item.product_id === productId).reduce((sum, item) => sum + item.qty, 0);
  return Math.max(0, sold - returnedQtyForSale(sale, productId));
}

export async function sendReturn(
  payload: ReturnPayload,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  const sale = readSales().find(
    (row) =>
      row.idempotency_key === payload.sale_id ||
      row.id === payload.sale_id ||
      (payload.invoice_number != null && row.invoice_number === payload.invoice_number),
  );
  const device_id = meta?.device_id?.trim() || deviceId();
  if (!payload.idempotency_key.trim() || payload.items.length === 0) {
    return { ok: false, error: "بيانات المرتجع غير مكتملة" };
  }
  const result = await callRpc("cafe_create_return", [{ p_payload: toReturnRpcPayload(payload, device_id, sale) }]);
  if (!result.ok) {
    console.error("[cafe_create_return]", result.error, payload.idempotency_key);
  }
  return result;
}

export async function saveReturnLocally(input: {
  sale: SalePayload;
  cashier: string;
  reason: string;
  items: Array<{ product_id: string; name: string; qty: number; unit_price_minor: number }>;
}): Promise<{ payload: ReturnPayload; synced: boolean; error: string | null }> {
  const items: ReturnLine[] = input.items
    .filter((item) => item.qty > 0)
    .map((item) => ({
      product_id: item.product_id,
      name: item.name,
      qty: item.qty,
      unit_price: fromMinor(item.unit_price_minor),
      line_total: fromMinor(item.unit_price_minor * item.qty),
    }));
  const total = items.reduce((sum, line) => sum + (toMinor(line.line_total) ?? 0), 0);
  const payload: ReturnPayload = {
    idempotency_key: crypto.randomUUID(),
    sale_id: input.sale.id?.trim() || input.sale.idempotency_key,
    invoice_number: input.sale.invoice_number ?? null,
    cashier: input.cashier,
    reason: input.reason.trim(),
    items,
    total: fromMinor(total),
    created_at: new Date().toISOString(),
  };
  writeReturns([payload, ...readReturns()]);
  markSaleRefunded(input.sale);
  writeCachedProducts(
    incrementStock(
      readCachedProducts(),
      items.map((item) => ({ product_id: item.product_id, qty: item.qty })),
    ),
    true,
  );
  const result = await commitOp({
    type: "return",
    payload,
    op_key: payload.idempotency_key,
    entity_id: payload.idempotency_key,
  });
  return { payload, synced: result.synced, error: result.error };
}

export async function fetchReturns(): Promise<ReturnPayload[]> {
  const cached = readReturns();
  const result = await fetchTable("cafe_returns");
  const remote = pickRemoteOrCache(result, cached, mapReturn);
  const pending = pendingOf("return")
    .map((item) => mapReturn(item.payload))
    .filter((row): row is ReturnPayload => Boolean(row));
  const next = writeReturns(
    mergeByKey(remote, pending, (row) => row.idempotency_key).sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );
  for (const sale of readSales()) {
    if (next.some((row) => row.sale_id === sale.id || row.sale_id === sale.idempotency_key || (row.invoice_number != null && row.invoice_number === sale.invoice_number))) {
      markSaleRefunded(sale);
    }
  }
  return next;
}

export function subscribeReturns(onChange: () => void): () => void {
  return subscribeEvent(RETURNS_CHANGED_EVENT, onChange);
}
