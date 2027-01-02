import { majorToMinor, getCurrencyScale } from "@/lib/money";
import type { AppDb } from "@/lib/data/db";
import { loadStoreSettings } from "@/lib/data/settings";
import { loadProductSkus } from "@/lib/products/sku";
import type { PosCategory, PosCustomer, PosProduct, PosStore } from "@/lib/pos/types";
import { isMissingRelation } from "@/lib/sales/schema";

function asNumber(value: string | number | null | undefined): number {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    return Number(value);
  }

  return 0;
}

export async function loadPosCatalog(supabase: AppDb): Promise<{
  store: PosStore;
  categories: PosCategory[];
  products: PosProduct[];
  customers: PosCustomer[];
}> {

  const skusLoading = loadProductSkus(supabase);
  const [storeSettings, categoriesResult, productsResult, customersResult] =
    await Promise.all([
      loadStoreSettings(supabase),
      supabase.from("categories").select("id, name").order("name"),
      supabase.from("products").select("*").order("name"),
      supabase.from("customers").select("id, name, phone, balance").order("name"),
    ]);

  const productRows = (productsResult.data ?? []) as Array<Record<string, unknown> & { id: string; name: string }>;

  const currency = storeSettings.currency_code;
  const locale = storeSettings.locale;
  const scale = getCurrencyScale(currency, locale);

  const categoriesWithStatus = categoriesResult.error
    ? null
    : await supabase
        .from("categories")
        .select("id, name, is_active")
        .eq("is_active", true)
        .order("name");

  const categories =
    categoriesWithStatus && !categoriesWithStatus.error
      ? (categoriesWithStatus.data ?? [])
      : (categoriesResult.data ?? []);

  const customersWithStatus = customersResult.error
    ? null
    : await supabase
        .from("customers")
        .select("id, name, phone, balance, is_active")
        .eq("is_active", true)
        .order("name");

  const customers =
    customersWithStatus && !customersWithStatus.error
      ? (customersWithStatus.data ?? [])
      : (customersResult.data ?? []);

  if (productsResult.error || customersResult.error) {
    throw new Error(
      productsResult.error?.message ||
        customersResult.error?.message ||
        "تعذر تحميل أصناف نقطة البيع.",
    );
  }
  if (categoriesResult.error && !isMissingRelation(categoriesResult.error, "categories")) {
    throw new Error(categoriesResult.error.message || "تعذر تحميل أصناف نقطة البيع.");
  }

  const skus = await skusLoading;
  const store: PosStore = {
    store_name: storeSettings.store_name,
    logo_url: storeSettings.logo_url,
    currency_code: currency,
    locale,
    timezone: storeSettings.timezone,
    phone: storeSettings.phone,
    address: storeSettings.address,
    receipt_header: storeSettings.receipt_header,
    receipt_footer: storeSettings.receipt_footer,
  };

  return {
    store,
    categories,
    products: productRows.map((product) => ({
      id: product.id,
      category_id: typeof product.category_id === "string" ? product.category_id : null,
      name: product.name,
      barcode: typeof product.barcode === "string" ? product.barcode : null,
      sku: skus.get(product.id) ?? null,
      sale_price_minor: majorToMinor(asNumber((product.price ?? product.sale_price) as string | number | null), scale),
      wholesale_price_minor: majorToMinor(asNumber(product.wholesale_price as string | number | null), scale),
      cost_price_minor: majorToMinor(asNumber(product.cost_price as string | number | null), scale),
      stock_qty: asNumber((product.stock ?? product.quantity ?? product.stock_qty) as string | number | null),
      is_active: product.is_active !== false,
    })),
    customers: customers.map((customer) => ({
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      balance_minor: majorToMinor(asNumber(customer.balance), scale),
    })),
  };
}
