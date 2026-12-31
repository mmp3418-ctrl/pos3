import type { AppDb } from "@/lib/data/db";
import { loadStoreSettings } from "@/lib/data/settings";
import { getCurrencyScale, majorToMinor } from "@/lib/money";
import { qtyToMilli } from "@/lib/qty";
import type { UserRole } from "@/types/database";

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

  let productsQuery = supabase
    .from("products")
    .select(
      "id, category_id, name, barcode, cost_price, sale_price, wholesale_price, allow_backorder, stock_qty, min_stock_alert, is_active",
    )
    .order("name")
    .limit(1000);

  if (!isAdmin) {
    productsQuery = productsQuery.eq("is_active", true);
  }

  const productsResult = await productsQuery;
  let productRows: Array<{
    id: string;
    category_id: string | null;
    name: string;
    barcode: string | null;
    cost_price: number | string;
    sale_price: number | string;
    wholesale_price?: number | string | null;
    allow_backorder?: boolean | null;
    stock_qty: number | string;
    min_stock_alert: number | string;
    is_active: boolean;
  }> = productsResult.data ?? [];
  let productsError = productsResult.error;

  if (isMissingColumn(productsResult.error?.message, "allow_backorder")) {
    let withoutBackorder = supabase
      .from("products")
      .select(
        "id, category_id, name, barcode, cost_price, sale_price, wholesale_price, stock_qty, min_stock_alert, is_active",
      )
      .order("name")
      .limit(1000);

    if (!isAdmin) {
      withoutBackorder = withoutBackorder.eq("is_active", true);
    }

    const withoutBackorderResult = await withoutBackorder;
    productRows = withoutBackorderResult.data ?? [];
    productsError = withoutBackorderResult.error;
  }

  if (isMissingColumn(productsError?.message, "wholesale_price")) {
    let fallbackQuery = supabase
      .from("products")
      .select(
        "id, category_id, name, barcode, cost_price, sale_price, stock_qty, min_stock_alert, is_active",
      )
      .order("name")
      .limit(1000);

    if (!isAdmin) {
      fallbackQuery = fallbackQuery.eq("is_active", true);
    }

    const fallbackResult = await fallbackQuery;
    productRows = fallbackResult.data ?? [];
    productsError = fallbackResult.error;
  }

  if (categoriesError || productsError) {
    throw new Error(
      categoriesError?.message ||
        productsError?.message ||
        "تعذر تحميل الأصناف والتصنيفات.",
    );
  }

  const skus = await skusLoading;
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
      category_id: product.category_id,
      name: product.name,
      barcode: product.barcode,
      sku: skus.get(product.id) ?? null,
      cost_price_minor: isAdmin ? majorToMinor(asNumber(product.cost_price), scale) : 0,
      sale_price_minor: majorToMinor(asNumber(product.sale_price), scale),
      wholesale_price_minor: isAdmin
        ? majorToMinor(asNumber(product.wholesale_price ?? 0), scale)
        : 0,
      stock_qty_milli: qtyToMilli(asNumber(product.stock_qty)),
      min_stock_alert_milli: qtyToMilli(asNumber(product.min_stock_alert)),
      is_active: product.is_active,
      allow_backorder: product.allow_backorder === true,
    })),
  };
}
