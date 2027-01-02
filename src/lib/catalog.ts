import { readList, writeJson } from "@/lib/json-store";
import { toMinor } from "@/lib/money";
import type { CafeProduct } from "@/lib/pos/types";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { fetchTable } from "@/lib/rpc";
import { decrementStock, incrementStock } from "@/lib/pos/product-fields";
import { pendingOf } from "@/lib/syncEngine";

export const PRODUCTS_CACHE_KEY = "cafe7070.products";
export const PRODUCTS_CHANGED_EVENT = "cafe7070-products-changed";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function mapMinor(cached: unknown, fallback: string | number | undefined): number {
  if (typeof cached === "number" && Number.isInteger(cached) && cached >= 0) {
    return cached;
  }
  return toMinor(fallback) ?? 0;
}

function mapStock(value: unknown): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return 0;
}

export function mapProduct(row: unknown): CafeProduct | null {
  const data = asRecord(row);
  if (!data) {
    return null;
  }
  const id = String(data.id ?? "").trim();
  const name = String(data.name ?? "").trim();
  const price = mapMinor(
    data.price_minor,
    (data.price as string | number | undefined) ??
      (data.sale_price as string | number | undefined) ??
      (data.unit_price as string | number | undefined),
  );
  if (!id || !name) {
    return null;
  }
  const category = String(data.category ?? data.category_name ?? "").trim() || "عام";
  return {
    id,
    name,
    price_minor: price,
    wholesale_price_minor: mapMinor(
      data.wholesale_price_minor,
      (data.wholesale_price as string | number | undefined) ?? (data.wholesale as string | number | undefined),
    ),
    stock: mapStock(data.stock ?? data.quantity ?? data.qty_on_hand),
    category,
  };
}

function sortProducts(products: CafeProduct[]): CafeProduct[] {
  return [...products].sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

export function readCachedProducts(): CafeProduct[] {
  return readList(PRODUCTS_CACHE_KEY)
    .map(mapProduct)
    .filter((product): product is CafeProduct => Boolean(product));
}

export function notifyProductsChanged(): void {
  emitEvent(PRODUCTS_CHANGED_EVENT);
}

export function writeCachedProducts(products: CafeProduct[], broadcast = false): void {
  writeJson(PRODUCTS_CACHE_KEY, products);
  if (broadcast) {
    notifyProductsChanged();
  }
}

export function upsertCachedProduct(product: CafeProduct): CafeProduct[] {
  const current = readCachedProducts();
  const next = sortProducts(
    current.some((entry) => entry.id === product.id)
      ? current.map((entry) => (entry.id === product.id ? product : entry))
      : [...current, product],
  );
  writeCachedProducts(next, true);
  return next;
}

export function removeCachedProduct(id: string): CafeProduct[] {
  const next = readCachedProducts().filter((product) => product.id !== id);
  writeCachedProducts(next, true);
  return next;
}

function payloadLines(payload: unknown): Array<{ product_id: string; qty: number }> {
  const data = asRecord(payload);
  const items = Array.isArray(data?.items) ? data.items : [];
  return items
    .map((item) => {
      const line = asRecord(item);
      const product_id = String(line?.product_id ?? "");
      const qty = Number(line?.qty ?? 0);
      if (!product_id || !Number.isFinite(qty) || qty <= 0) {
        return null;
      }
      return { product_id, qty };
    })
    .filter((line): line is { product_id: string; qty: number } => Boolean(line));
}

export function overlayPendingInventory(products: CafeProduct[]): CafeProduct[] {
  let next = products;
  for (const item of pendingOf("sale")) {
    next = decrementStock(next, payloadLines(item.payload));
  }
  for (const item of pendingOf("return")) {
    next = incrementStock(next, payloadLines(item.payload));
  }
  for (const item of pendingOf("purchase")) {
    next = incrementStock(next, payloadLines(item.payload));
  }
  return next;
}

function overlayProductOutbox(base: CafeProduct[]): CafeProduct[] {
  let next = [...base];
  for (const item of pendingOf("product_upsert")) {
    const product = mapProduct(item.payload);
    if (!product) {
      continue;
    }
    next = next.some((row) => row.id === product.id)
      ? next.map((row) => (row.id === product.id ? product : row))
      : [...next, product];
  }
  const deleted = new Set(
    pendingOf("product_delete").map((item) => {
      const data = asRecord(item.payload);
      return String(data?.id ?? item.entity_id ?? "");
    }),
  );
  if (deleted.size > 0) {
    next = next.filter((product) => !deleted.has(product.id));
  }
  return sortProducts(next);
}

export async function fetchProducts(): Promise<CafeProduct[]> {
  const cached = readCachedProducts();
  const result = await fetchTable("cafe_products");
  if (result.rows === null || result.missing) {
    const merged = overlayProductOutbox(cached);
    writeCachedProducts(merged, true);
    return merged;
  }
  const remote = result.rows.map(mapProduct).filter((row): row is CafeProduct => Boolean(row));
  if (remote.length === 0 && cached.length > 0) {
    const merged = overlayProductOutbox(cached);
    writeCachedProducts(merged, true);
    return merged;
  }
  const merged = overlayPendingInventory(overlayProductOutbox(remote));
  writeCachedProducts(merged, true);
  return merged;
}

export function subscribeProducts(onChange: () => void): () => void {
  return subscribeEvent(PRODUCTS_CHANGED_EVENT, onChange);
}
