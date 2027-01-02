import type { AppDb } from "@/lib/data/db";
import { loadStoreSettings } from "@/lib/data/settings";
import { getCurrencyScale, majorToMinor } from "@/lib/money";
import { qtyToMilli } from "@/lib/qty";
import type { UserRole } from "@/types/database";

import { isMissingRelation } from "@/lib/sales/schema";

import { loadProductSkus } from "./sku";
import type { CatalogCategory, CatalogProduct, CatalogStore } from "./types";

function asNumber(value: string | number | null | undefined): number {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    return Number(value);
  }

  return 0;
}

function isMissingColumn(message: string | undefined, column: string): boolean {
  if (!message?.includes(column)) {
    return false;
  }

  return (
    message.includes("does not exist") ||
    message.includes("Could not find") ||
    message.includes("schema cache")
  );
}

export async function loadProductsModule(
  supabase: AppDb,
  role: UserRole,
): Promise<{
  store: CatalogStore;
  categories: CatalogCategory[];
  products: CatalogProduct[];
}> {
  const isAdmin = role === "admin";

  const skusLoading = loadProductSkus(supabase);
  const storeSettings = await loadStoreSettings(supabase);

  const categoriesWithStatus = await supabase
    .from("categories")
    .select("id, name, is_active")
    .order("name");

  const categoriesFallback = isMissingColumn(
    categoriesWithStatus.error?.message,
    "is_active",
  )
    ? await supabase.from("categories").select("id, name").order("name")
    : null;

  const categoryRows = categoriesFallback
    ? (categoriesFallback.data ?? []).map((category) => ({
        ...category,
        is_active: true,
      }))
    : (categoriesWithStatus.data ?? []);

  const categoriesError =
    categoriesFallback?.error ??
    (categoriesFallback ? null : categoriesWithStatus.error);

  let productsQuery = supabase.from("products").select("*").order("name").limit(1000);

  const productsResult = await productsQuery;
  const productRows = (productsResult.data ?? []) as Array<Record<string, unknown> & { id: string; name: string }>;
  const productsError = productsResult.error;

  if (productsError) {
    throw new Error(productsError.message || "تعذر تحميل الأصناف والتصنيفات.");
  }
  if (categoriesError && !isMissingRelation(categoriesError, "categories") && !isMissingColumn(categoriesError.message, "categories")) {
    throw new Error(categoriesError.message || "تعذر تحميل الأصناف والتصنيفات.");
  }

  const skus = await skusLoading.catch(() => new Map<string, string | null>());
  const currency = storeSettings.currency_code;
  const locale = storeSettings.locale;
  const scale = getCurrencyScale(currency, locale);
  const categories: CatalogCategory[] = isAdmin
    ? categoryRows
    : categoryRows.filter((category) => category.is_active);

  return {
    store: {
      store_name: storeSettings.store_name,
      logo_url: storeSettings.logo_url,
      currency_code: currency,
      locale,
    },
    categories,
    products: productRows.map((product) => ({
      id: product.id,
      category_id: typeof product.category_id === "string" ? product.category_id : null,
      name: product.name,
      barcode: typeof product.barcode === "string" ? product.barcode : null,
      sku: skus.get(product.id) ?? null,
      cost_price_minor: isAdmin ? majorToMinor(asNumber(product.cost_price as string | number | null), scale) : 0,
      sale_price_minor: majorToMinor(asNumber((product.price ?? product.sale_price) as string | number | null), scale),
      wholesale_price_minor: isAdmin
        ? majorToMinor(asNumber(product.wholesale_price as string | number | null), scale)
        : 0,
      stock_qty_milli: qtyToMilli(asNumber((product.stock ?? product.quantity ?? product.stock_qty) as string | number | null)),
      min_stock_alert_milli: qtyToMilli(asNumber(product.min_stock_alert as string | number | null)),
      is_active: product.is_active !== false,
      allow_backorder: product.allow_backorder === true,
    })),
  };
}
