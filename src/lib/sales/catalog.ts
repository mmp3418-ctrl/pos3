import type { AppDb } from "@/lib/data/db";
import { loadStoreSettings } from "@/lib/data/settings";
import { getCurrencyScale, majorToMinor } from "@/lib/money";

import { isMissingColumn, isMissingRelation } from "./schema";
import { getSaleDisplayStatus } from "./status";
import type { SaleListRow, SalesStore } from "./types";

function asNumber(value: string | number | null | undefined): number {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    return Number(value);
  }

  return 0;
}

type SaleQueryRow = {
  id: string;
  invoice_number: string;
  customer_id: string | null;
  cashier_id?: string | null;
  created_by?: string | null;
  subtotal: string | number;
  discount: string | number;
  total: string | number;
  paid_amount: string | number;
  remaining_amount?: string | number | null;
  payment_method: SaleListRow["payment_method"];
  status: SaleListRow["status"];
  created_at: string;
};

export async function loadSalesModule(supabase: AppDb): Promise<{
  store: SalesStore;
  sales: SaleListRow[];
  truncated: boolean;
}> {

  const storeRow = await loadStoreSettings(supabase);

  const canonicalSales = await supabase
    .from("sales")
    .select(
      "id, invoice_number, customer_id, cashier_id, subtotal, discount, total, paid_amount, remaining_amount, payment_method, status, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(1000);

  const fallbackSales =
    canonicalSales.error &&
    (isMissingColumn(canonicalSales.error, "cashier_id") ||
      isMissingColumn(canonicalSales.error, "remaining_amount"))
      ? await supabase
          .from("sales")
          .select(
            "id, invoice_number, customer_id, created_by, subtotal, discount, total, paid_amount, payment_method, status, created_at",
          )
          .order("created_at", { ascending: false })
          .limit(1000)
      : null;

  const salesResult = fallbackSales ?? canonicalSales;

  if (salesResult.error) {
    throw new Error("تعذر تحميل سجل المبيعات.");
  }

  const sales = (salesResult.data ?? []) as SaleQueryRow[];
  const customerIds = [
    ...new Set(sales.map((sale) => sale.customer_id).filter((id): id is string => Boolean(id))),
  ];
  const cashierIds = [
    ...new Set(
      sales
        .map((sale) => sale.cashier_id ?? sale.created_by)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const saleIds = sales.map((sale) => sale.id);

  const [customersResult, cashiersResult, refundsResult] = await Promise.all([
    customerIds.length > 0
      ? supabase.from("customers").select("id, name").in("id", customerIds)
      : Promise.resolve({ data: [], error: null }),
    cashierIds.length > 0
      ? supabase.from("profiles").select("id, full_name").in("id", cashierIds)
      : Promise.resolve({ data: [], error: null }),
    saleIds.length > 0
      ? supabase.from("sale_refunds").select("sale_id, total").in("sale_id", saleIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const customerNameById = Object.fromEntries(
    (customersResult.data ?? []).map((customer) => [customer.id, customer.name]),
  );
  const cashierNameById = Object.fromEntries(
    (cashiersResult.data ?? []).map((profile) => [
      profile.id,
      profile.full_name?.trim() || "كاشير",
    ]),
  );
  const refundedBySaleId = new Map<string, number>();

  if (!refundsResult.error || isMissingRelation(refundsResult.error, "sale_refunds")) {
    if (!refundsResult.error) {
      for (const refund of refundsResult.data ?? []) {
        refundedBySaleId.set(
          refund.sale_id,
          (refundedBySaleId.get(refund.sale_id) ?? 0) + asNumber(refund.total),
        );
      }
    }
  }

  const currency = storeRow?.currency_code ?? "LYD";
  const locale = storeRow?.locale ?? "ar-LY";
  const scale = getCurrencyScale(currency, locale);

  return {
    store: {
      store_name: storeRow?.store_name ?? "متجر المنظومة",
      logo_url: storeRow?.logo_url ?? null,
      currency_code: currency,
      locale,
      timezone: storeRow?.timezone ?? "Africa/Tripoli",
      phone: storeRow?.phone ?? null,
      address: storeRow?.address ?? null,
      receipt_header: storeRow?.receipt_header ?? null,
      receipt_footer: storeRow?.receipt_footer ?? null,
    },
    sales: sales.map((sale) => {
      const cashierId = sale.cashier_id ?? sale.created_by ?? "";
      const total = asNumber(sale.total);
      const paid = asNumber(sale.paid_amount);
      const remaining =
        sale.remaining_amount === undefined || sale.remaining_amount === null
          ? Math.max(0, total - paid)
          : asNumber(sale.remaining_amount);

      return {
        id: sale.id,
        invoice_number: sale.invoice_number,
        customer_id: sale.customer_id,
        cashier_id: cashierId,
        customer_name: sale.customer_id ? (customerNameById[sale.customer_id] ?? null) : null,
        cashier_name: cashierNameById[cashierId] ?? "كاشير",
        subtotal_minor: majorToMinor(asNumber(sale.subtotal), scale),
        discount_minor: majorToMinor(asNumber(sale.discount), scale),
        total_minor: majorToMinor(total, scale),
        paid_minor: majorToMinor(paid, scale),
        remaining_minor: majorToMinor(remaining, scale),
        refunded_minor: majorToMinor(refundedBySaleId.get(sale.id) ?? 0, scale),
        payment_method: sale.payment_method,
        status: sale.status,
        display_status: getSaleDisplayStatus(sale.status),
        created_at: sale.created_at,
      };
    }),
    truncated: sales.length >= 1000,
  };
}
