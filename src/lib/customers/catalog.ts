import type { AppDb } from "@/lib/data/db";
import { loadStoreSettings } from "@/lib/data/settings";
import { getCurrencyScale, majorToMinor } from "@/lib/money";
import { isMissingColumn } from "@/lib/sales/schema";

import type { CustomerRow, CustomersStore } from "./types";

function asNumber(value: string | number | null | undefined): number {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    return Number(value);
  }

  return 0;
}

type CustomerQueryRow = {
  id: string;
  name: string;
  phone: string | null;
  address?: string | null;
  notes?: string | null;
  balance: string | number;
  is_active?: boolean | null;
  created_at: string;
};

export async function loadCustomersModule(supabase: AppDb): Promise<{
  store: CustomersStore;
  customers: CustomerRow[];
}> {

  const storeRow = await loadStoreSettings(supabase);
  const currency = storeRow?.currency_code ?? "LYD";
  const locale = storeRow?.locale ?? "ar-LY";
  const scale = getCurrencyScale(currency, locale);

  const canonical = await supabase
    .from("customers")
    .select("id, name, phone, address, notes, balance, is_active, created_at")
    .order("name")
    .limit(1000);

  const fallback =
    canonical.error &&
    (isMissingColumn(canonical.error, "is_active") ||
      isMissingColumn(canonical.error, "address") ||
      isMissingColumn(canonical.error, "notes"))
      ? await supabase
          .from("customers")
          .select("id, name, phone, balance, created_at")
          .order("name")
          .limit(1000)
      : null;

  const customersResult = fallback ?? canonical;

  if (customersResult.error) {
    throw new Error("تعذر تحميل العملاء.");
  }

  const rows = (customersResult.data ?? []) as CustomerQueryRow[];

  return {
    store: {
      store_name: storeRow?.store_name ?? "متجر المنظومة",
      currency_code: currency,
      locale,
      timezone: storeRow?.timezone ?? "Africa/Tripoli",
    },
    customers: rows.map((customer) => ({
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      address: customer.address ?? null,
      notes: customer.notes ?? null,
      balance_minor: majorToMinor(asNumber(customer.balance), scale),
      is_active: customer.is_active ?? true,
      created_at: customer.created_at,
    })),
  };
}
