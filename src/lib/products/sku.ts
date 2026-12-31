import type { AppDb } from "@/lib/data/db";

/** SKU by product id. Empty where the database keeps no SKU. */
export async function loadProductSkus(db: AppDb): Promise<Map<string, string>> {
  const { data, error } = await db.from("products").select("id, sku").order("name").limit(5000);
  const skus = new Map<string, string>();
  if (error) {
    return skus;
  }
  for (const row of data ?? []) {
    if (row.sku) {
      skus.set(row.id, row.sku);
    }
  }
  return skus;
}
