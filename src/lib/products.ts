import {
  readCachedProducts,
  removeCachedProduct,
  upsertCachedProduct,
} from "@/lib/catalog";
import { fromMinor } from "@/lib/money";
import type { CafeProduct } from "@/lib/pos/types";
import { callRpc } from "@/lib/rpc";
import { enqueueOp } from "@/lib/syncEngine";

export const PRODUCTS_OUTBOX_KEY = "cafe7070.products-outbox";

export async function sendProductUpsert(
  product: CafeProduct,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  const row = {
    id: product.id,
    name: product.name,
    price: fromMinor(product.price_minor),
    wholesale_price: fromMinor(product.wholesale_price_minor),
    stock: product.stock,
  };
  return callRpc("cafe_upsert_product", [
    {
      p_id: row.id,
      p_name: row.name,
      p_price: row.price,
      p_wholesale_price: row.wholesale_price,
      p_stock: row.stock,
      p_idempotency_key: meta?.op_key ?? product.id,
      p_device_id: meta?.device_id ?? "",
    },
    { p_payload: { ...row, op_key: meta?.op_key, device_id: meta?.device_id } },
    row,
  ]);
}

export async function sendProductDelete(
  id: string,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  const result = await callRpc("cafe_delete_product", [
    { p_id: id, p_op_key: meta?.op_key, p_device_id: meta?.device_id },
    { p_payload: { id, op_key: meta?.op_key, device_id: meta?.device_id } },
    { id },
  ]);
  if (!result.ok && /not found|p0002|no rows/i.test(result.error ?? "")) {
    return { ok: true, error: null };
  }
  return result;
}

export function saveProductLocally(input: {
  id?: string;
  name: string;
  price_minor: number;
  wholesale_price_minor: number;
  stock: number;
  category?: string;
}): CafeProduct[] {
  const existing = input.id ? readCachedProducts().find((row) => row.id === input.id) : undefined;
  const product: CafeProduct = {
    id: input.id?.trim() || crypto.randomUUID(),
    name: input.name,
    price_minor: input.price_minor,
    wholesale_price_minor: input.wholesale_price_minor,
    stock: input.stock,
    category: input.category?.trim() || existing?.category || "عام",
  };
  const next = upsertCachedProduct(product);
  enqueueOp({
    type: "product_upsert",
    payload: product,
    op_key: crypto.randomUUID(),
    entity_id: product.id,
  });
  return next;
}

export function deleteProductLocally(id: string): CafeProduct[] {
  const next = removeCachedProduct(id);
  enqueueOp({
    type: "product_delete",
    payload: { id },
    op_key: crypto.randomUUID(),
    entity_id: id,
  });
  return next;
}
