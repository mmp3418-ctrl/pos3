import { readCachedProducts, writeCachedProducts } from "@/lib/catalog";
import { fromMinor, toMinor } from "@/lib/money";
import { incrementStock } from "@/lib/pos/product-fields";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { readList, writeJson } from "@/lib/json-store";
import { mergeByKey, pickRemoteOrCache } from "@/lib/sync-logic";
import { commitOp, deviceId, pendingOf } from "@/lib/syncEngine";

export const PURCHASES_KEY = "cafe7070.purchases";
export const PURCHASES_OUTBOX_KEY = "cafe7070.purchases-outbox";
export const PURCHASES_CHANGED_EVENT = "cafe7070-purchases-changed";

export type PurchaseStatus = "paid" | "partial" | "credit";

export type PurchaseLine = {
  product_id: string;
  name: string;
  qty: number;
  unit_cost: string;
  line_total: string;
};

export type PurchasePayload = {
  idempotency_key: string;
  supplier_name: string;
  supplier_phone: string;
  payment_status: PurchaseStatus;
  notes: string;
  items: PurchaseLine[];
  total: string;
  created_at: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function mapStatus(value: unknown): PurchaseStatus {
  return value === "partial" || value === "credit" ? value : "paid";
}

export function mapPurchase(row: unknown): PurchasePayload | null {
  const data = asRecord(row) ?? asRecord(asRecord(row)?.payload);
  if (!data) {
    return null;
  }
  const supplier_name = String(data.supplier_name ?? data.supplier ?? "").trim();
  const items = (Array.isArray(data.items) ? data.items : [])
    .map((item) => {
      const line = asRecord(item);
      if (!line) {
        return null;
      }
      const name = String(line.name ?? "").trim();
      const qty = Number(line.qty ?? 0);
      const unit = toMinor(line.unit_cost as string | number | undefined) ?? 0;
      if (!name || qty <= 0) {
        return null;
      }
      return {
        product_id: String(line.product_id ?? ""),
        name,
        qty,
        unit_cost: fromMinor(unit),
        line_total: fromMinor(unit * qty),
      };
    })
    .filter((item): item is PurchaseLine => Boolean(item));
  const id = String(data.idempotency_key ?? data.id ?? "").trim();
  if (!id || !supplier_name || items.length === 0) {
    return null;
  }
  const total =
    toMinor(data.total as string | number | undefined) ??
    items.reduce((sum, line) => sum + (toMinor(line.line_total) ?? 0), 0);
  return {
    idempotency_key: id,
    supplier_name,
    supplier_phone: String(data.supplier_phone ?? data.phone ?? ""),
    payment_status: mapStatus(data.payment_status ?? data.status),
    notes: String(data.notes ?? ""),
    items,
    total: fromMinor(total),
    created_at: String(data.created_at ?? new Date().toISOString()),
  };
}

export function readPurchases(): PurchasePayload[] {
  return readList(PURCHASES_KEY)
    .map(mapPurchase)
    .filter((row): row is PurchasePayload => Boolean(row))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function writePurchases(rows: PurchasePayload[]): PurchasePayload[] {
  writeJson(PURCHASES_KEY, rows);
  emitEvent(PURCHASES_CHANGED_EVENT);
  return rows;
}

function applyPurchaseToStock(purchase: PurchasePayload): void {
  const lines = purchase.items.map((item) => ({
    product_id: item.product_id,
    qty: item.qty,
    unit_cost_minor: toMinor(item.unit_cost) ?? 0,
  }));
  writeCachedProducts(incrementStock(readCachedProducts(), lines), true);
}

export async function sendPurchase(
  payload: PurchasePayload,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  const op_key = meta?.op_key?.trim() || payload.idempotency_key;
  const device_id = meta?.device_id?.trim() || deviceId();
  if (!payload.idempotency_key.trim() || !payload.supplier_name.trim() || payload.items.length === 0) {
    return { ok: false, error: "بيانات المشتريات غير مكتملة" };
  }
  return callRpc("cafe_create_purchase", [
    { p_payload: { ...payload, idempotency_key: payload.idempotency_key, op_key, device_id } },
  ]);
}

export async function savePurchaseLocally(input: {
  supplier_name: string;
  supplier_phone: string;
  payment_status: PurchaseStatus;
  notes: string;
  items: Array<{ product_id: string; name: string; qty: number; unit_cost_minor: number }>;
}): Promise<{ payload: PurchasePayload; synced: boolean; error: string | null }> {
  const items: PurchaseLine[] = input.items.map((item) => ({
    product_id: item.product_id,
    name: item.name,
    qty: item.qty,
    unit_cost: fromMinor(item.unit_cost_minor),
    line_total: fromMinor(item.unit_cost_minor * item.qty),
  }));
  const total = items.reduce((sum, line) => sum + (toMinor(line.line_total) ?? 0), 0);
  const payload: PurchasePayload = {
    idempotency_key: crypto.randomUUID(),
    supplier_name: input.supplier_name.trim(),
    supplier_phone: input.supplier_phone.trim(),
    payment_status: input.payment_status,
    notes: input.notes.trim(),
    items,
    total: fromMinor(total),
    created_at: new Date().toISOString(),
  };
  writePurchases([payload, ...readPurchases()]);
  applyPurchaseToStock(payload);
  const result = await commitOp({
    type: "purchase",
    payload,
    op_key: payload.idempotency_key,
    entity_id: payload.idempotency_key,
  });
  return { payload, synced: result.synced, error: result.error };
}

export async function fetchPurchases(): Promise<PurchasePayload[]> {
  const cached = readPurchases();
  const result = await fetchTable("cafe_purchases");
  const remote = pickRemoteOrCache(result, cached, mapPurchase);
  const pending = pendingOf("purchase")
    .map((item) => mapPurchase(item.payload))
    .filter((row): row is PurchasePayload => Boolean(row));
  return writePurchases(
    mergeByKey(remote, pending, (row) => row.idempotency_key).sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );
}

export function subscribePurchases(onChange: () => void): () => void {
  return subscribeEvent(PURCHASES_CHANGED_EVENT, onChange);
}
