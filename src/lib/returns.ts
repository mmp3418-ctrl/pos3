import { readCachedProducts, writeCachedProducts } from "@/lib/catalog";
import { fromMinor, toMinor } from "@/lib/money";
import { incrementStock } from "@/lib/pos/product-fields";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { readList, writeJson } from "@/lib/json-store";
import type { SalePayload } from "@/lib/pos/types";
import { mergeByKey, pickRemoteOrCache } from "@/lib/sync-logic";
import { enqueueOp, pendingOf } from "@/lib/syncEngine";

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
  if (!id || !sale_id || items.length === 0) {
    return null;
  }
  const total =
    toMinor(data.total as string | number | undefined) ??
    items.reduce((sum, line) => sum + (toMinor(line.line_total) ?? 0), 0);
  return {
    idempotency_key: id,
    sale_id,
    cashier: String(data.cashier ?? ""),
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

export function returnedQtyForSale(saleId: string, productId: string): number {
  return readReturns()
    .filter((row) => row.sale_id === saleId)
    .reduce((sum, row) => {
      return sum + row.items.filter((item) => item.product_id === productId).reduce((lineSum, item) => lineSum + item.qty, 0);
    }, 0);
}

export function remainingReturnQty(sale: SalePayload, productId: string): number {
  const sold = sale.items.filter((item) => item.product_id === productId).reduce((sum, item) => sum + item.qty, 0);
  return Math.max(0, sold - returnedQtyForSale(sale.idempotency_key, productId));
}

export async function sendReturn(
  payload: ReturnPayload,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  return callRpc("cafe_create_return", [
    {
      p_idempotency_key: payload.idempotency_key,
      p_op_key: meta?.op_key ?? payload.idempotency_key,
      p_device_id: meta?.device_id ?? "",
      p_sale_id: payload.sale_id,
      p_cashier: payload.cashier,
      p_reason: payload.reason,
      p_items: payload.items,
      p_total: payload.total,
      p_created_at: payload.created_at,
    },
    { p_payload: { ...payload, op_key: meta?.op_key, device_id: meta?.device_id } },
  ]);
}

export function saveReturnLocally(input: {
  sale: SalePayload;
  cashier: string;
  reason: string;
  items: Array<{ product_id: string; name: string; qty: number; unit_price_minor: number }>;
}): ReturnPayload {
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
    sale_id: input.sale.idempotency_key,
    cashier: input.cashier,
    reason: input.reason.trim(),
    items,
    total: fromMinor(total),
    created_at: new Date().toISOString(),
  };
  writeReturns([payload, ...readReturns()]);
  writeCachedProducts(
    incrementStock(
      readCachedProducts(),
      items.map((item) => ({ product_id: item.product_id, qty: item.qty })),
    ),
    true,
  );
  enqueueOp({
    type: "return",
    payload,
    op_key: payload.idempotency_key,
    entity_id: payload.idempotency_key,
  });
  return payload;
}

export async function fetchReturns(): Promise<ReturnPayload[]> {
  const cached = readReturns();
  const result = await fetchTable("cafe_returns");
  const remote = pickRemoteOrCache(result, cached, mapReturn);
  const pending = pendingOf("return")
    .map((item) => mapReturn(item.payload))
    .filter((row): row is ReturnPayload => Boolean(row));
  return writeReturns(
    mergeByKey(remote, pending, (row) => row.idempotency_key).sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );
}

export function subscribeReturns(onChange: () => void): () => void {
  return subscribeEvent(RETURNS_CHANGED_EVENT, onChange);
}
