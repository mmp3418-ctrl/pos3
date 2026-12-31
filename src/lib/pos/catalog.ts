import { majorToMinor, getCurrencyScale } from "@/lib/money";
import type { AppDb } from "@/lib/data/db";
import { loadStoreSettings } from "@/lib/data/settings";
import { loadProductSkus } from "@/lib/products/sku";
import type { PosCategory, PosCustomer, PosProduct, PosStore } from "@/lib/pos/types";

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
  const [storeSettings, categoriesResult, productsPrimary, customersResult] =
    await Promise.all([
      loadStoreSettings(supabase),
      supabase.from("categories").select("id, name").order("name"),
      supabase
        .from("products")
        .select(
          "id, category_id, name, barcode, sale_price, wholesale_price, cost_price, stock_qty, is_active",
        )
        .eq("is_active", true)
        .order("name"),
      supabase.from("customers").select("id, name, phone, balance").order("name"),
    ]);

  const productsFallback =
    productsPrimary.error &&
    (productsPrimary.error.message.includes("wholesale_price") ||
      productsPrimary.error.message.includes("cost_price"))
      ? await supabase
          .from("products")
          .select("id, category_id, name, barcode, sale_price, stock_qty, is_active")
          .eq("is_active", true)
          .order("name")
      : null;

  const productsResult = productsFallback ?? productsPrimary;
  const productRows = (productsResult.data ?? []) as Array<{
    id: string;
    category_id: string | null;
    name: string;
    barcode: string | null;
    sale_price: number | string;
    wholesale_price?: number | string | null;
    cost_price?: number | string | null;
    stock_qty: number | string;
    is_active: boolean;
  }>;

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

  if (categoriesResult.error || productsResult.error || customersResult.error) {
    throw new Error(
      categoriesResult.error?.message ||
        productsResult.error?.message ||
        customersResult.error?.message ||
        "تعذر تحميل أصناف نقطة البيع.",
    );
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
      category_id: product.category_id,
      name: product.name,
      barcode: product.barcode,
      sku: skus.get(product.id) ?? null,
      sale_price_minor: majorToMinor(asNumber(product.sale_price), scale),
      wholesale_price_minor: majorToMinor(asNumber(product.wholesale_price), scale),
      cost_price_minor: majorToMinor(asNumber(product.cost_price), scale),
      stock_qty: asNumber(product.stock_qty),
      is_active: product.is_active,
    })),
    customers: customers.map((customer) => ({
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      balance_minor: majorToMinor(asNumber(customer.balance), scale),
    })),
  };
}
