import { asNumber, toMinor, type AppDb } from "@/lib/data/db";
import { loadStoreSettings } from "@/lib/data/settings";
import { subtractMinor } from "@/lib/math";
import { getCurrencyScale } from "@/lib/money";
import { readerFor } from "@/lib/offline/reader";
import { explodeSaleItems } from "@/lib/pos3/rows";
import { matchesStoreDateRange, toStoreCalendarDate } from "@/lib/sales/dates";
import { getSaleStatusLabel } from "@/lib/sales/status";
import { isMissingColumn } from "@/lib/sales/schema";
import type { DocumentStatus } from "@/types/database";

export type StoreKpis = {
  sales_count: number;
  sales_total_minor: number;
  refunds_total_minor: number;
  expenses_total_minor: number;
  receivables_minor: number;
  payables_minor: number;
  low_stock_count: number;
  net_profit_minor: number;
  customers_count: number;
  purchases_count: number;
  purchases_total_minor: number;
  shifts_count: number;
  revenue_series: Array<{ label: string; total_minor: number }>;
  category_sales: Array<{ name: string; total_minor: number }>;
  top_products: Array<{ name: string; qty: number; revenue_minor: number }>;
  recent_orders: Array<{
    invoice_number: string;
    customer_name: string;
    total_minor: number;
    status_label: string;
  }>;
  low_stock_alerts: Array<{ name: string; stock: number }>;
  customer_locations: Array<{ name: string; count: number }>;
  currency_code: string;
  locale: string;
};

function lastFourteenDays(timeZone: string): string[] {
  const days: string[] = [];
  const now = new Date();

  for (let offset = 13; offset >= 0; offset -= 1) {
    const date = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000);
    const label = toStoreCalendarDate(date.toISOString(), timeZone);
    if (label) {
      days.push(label);
    }
  }

  return days;
}

export async function loadStoreKpis(
  remote: AppDb,
  range?: { from?: string; to?: string },
): Promise<StoreKpis> {
  const db = await readerFor(remote, [
    "sales",
    "sale_refunds",
    "expenses",
    "customers",
    "suppliers",
    "products",
    "categories",
    "sale_items",
    "purchases",
    "shifts",
  ]);
  const store = await loadStoreSettings(db);
  const scale = getCurrencyScale(store.currency_code, store.locale);

  const salesFallback = await db
    .from("sales")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(2000);

  if (salesFallback.error) {
    throw new Error("تعذر تحميل مؤشرات المبيعات.");
  }

  const salesRows = salesFallback.data ?? [];
  let salesCount = 0;
  let salesTotalMinor = 0;
  const revenueByDay = new Map<string, number>();

  const from = range?.from ?? "";
  const to = range?.to ?? "";
  const inRange = (iso: string | null | undefined) => {
    if (!from && !to) {
      return true;
    }
    if (!iso) {
      return false;
    }
    return matchesStoreDateRange(iso, from, to, store.timezone);
  };

  for (const sale of salesRows) {
    if (sale.status === "void" || sale.status === "draft") {
      continue;
    }
    if (!inRange(sale.created_at)) {
      continue;
    }
    salesCount += 1;
    const totalMinor = toMinor(sale.total, scale);
    salesTotalMinor += totalMinor;
    const day = sale.created_at
      ? toStoreCalendarDate(sale.created_at, store.timezone)
      : null;
    if (day) {
      revenueByDay.set(day, (revenueByDay.get(day) ?? 0) + totalMinor);
    }
  }

  const refunds = await db.from("sale_refunds").select("*").limit(2000);
  let refundsTotalMinor = 0;
  if (!refunds.error) {
    for (const refund of refunds.data ?? []) {
      if (!inRange((refund as { created_at?: string }).created_at)) {
        continue;
      }
      refundsTotalMinor += toMinor(
        (refund as { total?: string | number; refund_total?: string | number }).total ??
          (refund as { refund_total?: string | number }).refund_total,
        scale,
      );
    }
  }

  const expenses = await db.from("expenses").select("*").limit(2000);
  let expensesTotalMinor = 0;
  if (!expenses.error) {
    for (const expense of expenses.data ?? []) {
      if (!inRange((expense as { created_at?: string }).created_at)) {
        continue;
      }
      expensesTotalMinor += toMinor(expense.amount, scale);
    }
  }

  const purchases = await db.from("purchases").select("*").limit(2000);
  let purchasesCount = 0;
  let purchasesTotalMinor = 0;
  if (!purchases.error) {
    for (const purchase of purchases.data ?? []) {
      if (!inRange((purchase as { created_at?: string }).created_at)) {
        continue;
      }
      purchasesCount += 1;
      purchasesTotalMinor += toMinor(purchase.total, scale);
    }
  }

  const shifts = await db.from("shifts").select("*").limit(500);
  let shiftsCount = 0;
  if (!shifts.error) {
    for (const shift of shifts.data ?? []) {
      const openedAt = (shift as { opened_at?: string }).opened_at;
      if (!inRange(openedAt)) {
        continue;
      }
      shiftsCount += 1;
    }
  }

  const customersCanonical = await db
    .from("customers")
    .select("id, name, address, balance")
    .limit(2000);
  const customers =
    customersCanonical.error && isMissingColumn(customersCanonical.error, "address")
      ? await db.from("customers").select("id, name, balance").limit(2000)
      : customersCanonical;
  let receivablesMinor = 0;
  const locationCounts = new Map<string, number>();
  const customerNameById = new Map<string, string>();
  if (!customers.error) {
    for (const customer of customers.data ?? []) {
      receivablesMinor += Math.max(0, toMinor(customer.balance, scale));
      customerNameById.set(customer.id, customer.name);
      const location =
        "address" in customer && typeof customer.address === "string"
          ? customer.address.trim() || "بدون عنوان"
          : "بدون عنوان";
      locationCounts.set(location, (locationCounts.get(location) ?? 0) + 1);
    }
  }

  const suppliers = await db.from("suppliers").select("balance").limit(2000);
  let payablesMinor = 0;
  if (!suppliers.error) {
    for (const supplier of suppliers.data ?? []) {
      payablesMinor += Math.max(0, toMinor(supplier.balance, scale));
    }
  }

  const products = await db.from("products").select("*").limit(2000);
  let lowStock = 0;
  const productNameById = new Map<string, string>();
  const productCategoryById = new Map<string, string | null>();
  const lowStockAlerts: StoreKpis["low_stock_alerts"] = [];
  if (!products.error) {
    for (const product of products.data ?? []) {
      productNameById.set(product.id, product.name);
      productCategoryById.set(product.id, (product as { category_id?: string | null }).category_id ?? null);
      if ((product as { is_active?: boolean }).is_active === false) {
        continue;
      }
      const stock = asNumber(
        (product as { stock?: number; quantity?: number; stock_qty?: number }).stock ??
          (product as { quantity?: number }).quantity ??
          (product as { stock_qty?: number }).stock_qty,
      );
      const alert = asNumber((product as { min_stock_alert?: number }).min_stock_alert) || store.low_stock_threshold;
      if (stock <= alert) {
        lowStock += 1;
        lowStockAlerts.push({ name: product.name, stock });
      }
    }
  }

  const categories = await db.from("categories").select("id, name").limit(500);
  const categoryNameById = new Map<string, string>();
  if (!categories.error) {
    for (const category of categories.data ?? []) {
      categoryNameById.set(category.id, category.name);
    }
  }

  const saleItemsCanonical = await db
    .from("sale_items")
    .select("product_id, qty, line_total")
    .limit(4000);
  const saleItems =
    saleItemsCanonical.error && isMissingColumn(saleItemsCanonical.error, "line_total")
      ? await db.from("sale_items").select("product_id, qty, total").limit(4000)
      : saleItemsCanonical;

  const productSales = new Map<string, { qty: number; revenue_minor: number }>();
  const categorySales = new Map<string, number>();
  const saleItemRows =
    saleItems.error || !(saleItems.data && saleItems.data.length > 0)
      ? explodeSaleItems(salesRows.filter((sale) => inRange(sale.created_at)))
      : saleItems.data;
  if (saleItemRows.length > 0) {
    for (const raw of saleItemRows) {
      const item = raw as { product_id?: unknown; qty?: unknown; line_total?: unknown; total?: unknown };
      const productId = String(item.product_id ?? "");
      const qty = asNumber(
        typeof item.qty === "string" || typeof item.qty === "number" ? item.qty : 0,
      );
      const rawTotal = item.line_total ?? item.total ?? 0;
      const revenue = toMinor(
        typeof rawTotal === "string" || typeof rawTotal === "number" ? rawTotal : 0,
        scale,
      );
      const current = productSales.get(productId) ?? { qty: 0, revenue_minor: 0 };
      productSales.set(productId, {
        qty: current.qty + qty,
        revenue_minor: current.revenue_minor + revenue,
      });
      const categoryId = productCategoryById.get(productId);
      const categoryName = categoryId
        ? (categoryNameById.get(categoryId) ?? "بدون تصنيف")
        : "بدون تصنيف";
      categorySales.set(categoryName, (categorySales.get(categoryName) ?? 0) + revenue);
    }
  }

  const seriesDays = lastFourteenDays(store.timezone);

  return {
    sales_count: salesCount,
    sales_total_minor: salesTotalMinor,
    refunds_total_minor: refundsTotalMinor,
    expenses_total_minor: expensesTotalMinor,
    receivables_minor: receivablesMinor,
    payables_minor: payablesMinor,
    low_stock_count: lowStock,
    net_profit_minor: subtractMinor(
      subtractMinor(salesTotalMinor, refundsTotalMinor),
      expensesTotalMinor,
    ),
    customers_count: customers.data?.length ?? 0,
    purchases_count: purchasesCount,
    purchases_total_minor: purchasesTotalMinor,
    shifts_count: shiftsCount,
    revenue_series: seriesDays.map((day) => ({
      label: day.slice(5),
      total_minor: revenueByDay.get(day) ?? 0,
    })),
    category_sales: [...categorySales.entries()]
      .map(([name, total_minor]) => ({ name, total_minor }))
      .sort((left, right) => right.total_minor - left.total_minor)
      .slice(0, 5),
    top_products: [...productSales.entries()]
      .map(([productId, stats]) => ({
        name: productNameById.get(productId) ?? "صنف غير متاح",
        qty: stats.qty,
        revenue_minor: stats.revenue_minor,
      }))
      .sort((left, right) => right.revenue_minor - left.revenue_minor)
      .slice(0, 5),
    recent_orders: salesRows
      .filter((sale) => sale.status !== "void" && sale.status !== "draft" && inRange(sale.created_at))
      .slice(0, 5)
      .map((sale) => ({
        invoice_number: sale.invoice_number,
        customer_name: sale.customer_id
          ? (customerNameById.get(sale.customer_id) ?? "عميل")
          : "بدون عميل",
        total_minor: toMinor(sale.total, scale),
        status_label: getSaleStatusLabel((sale.status as DocumentStatus | undefined) ?? "paid"),
      })),
    low_stock_alerts: lowStockAlerts.slice(0, 8),
    customer_locations: [...locationCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((left, right) => right.count - left.count)
      .slice(0, 5),
    currency_code: store.currency_code,
    locale: store.locale,
  };
}
