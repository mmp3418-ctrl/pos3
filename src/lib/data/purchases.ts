import { toMinor, type AppDb } from "@/lib/data/db";
import { afterSuccessfulMutation } from "@/lib/data/mutate";
import { loadStoreSettings } from "@/lib/data/settings";
import { getCurrencyScale, minorToDecimalString, parseMoneyInput } from "@/lib/money";
import { submitOperation } from "@/lib/offline/engine";
import { readerFor } from "@/lib/offline/reader";
import { milliToQtyString, parseQtyInput } from "@/lib/qty";
import { isMissingColumn } from "@/lib/sales/schema";
import type { CollectionPaymentMethod } from "@/lib/customers/types";
import type { PaymentMethod } from "@/types/database";
import { callPosRpc } from "@/lib/supabasePosClient";
import type { SupabaseClient } from "@supabase/supabase-js";

export type SupplierRow = {
  id: string;
  name: string;
  phone: string | null;
  balance_minor: number;
  is_active: boolean;
};

export type PurchaseRow = {
  id: string;
  invoice_number: string;
  supplier_id: string | null;
  supplier_name: string | null;
  total_minor: number;
  paid_minor: number;
  remaining_minor: number;
  payment_method: PaymentMethod;
  status: string;
  created_at: string;
};

export type PurchaseProductOption = {
  id: string;
  name: string;
  cost_price_minor: number;
};

export async function loadPurchasesModule(remote: AppDb): Promise<{
  suppliers: SupplierRow[];
  purchases: PurchaseRow[];
  products: PurchaseProductOption[];
  currency_code: string;
  locale: string;
  timezone: string;
}> {
  const db = await readerFor(remote, ["suppliers", "purchases", "products"]);
  const store = await loadStoreSettings(db);
  const scale = getCurrencyScale(store.currency_code, store.locale);

  const suppliersCanonical = await db
    .from("suppliers")
    .select("id, name, phone, balance, is_active")
    .order("name")
    .limit(500);
  const suppliersResult =
    suppliersCanonical.error && isMissingColumn(suppliersCanonical.error, "is_active")
      ? await db.from("suppliers").select("id, name, phone, balance").order("name").limit(500)
      : suppliersCanonical;

  const purchasesResult = await db
    .from("purchases")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(200);

  const productsResult = await db.from("products").select("*").order("name").limit(1000);

  if (purchasesResult.error || productsResult.error) {
    throw new Error("تعذر تحميل المشتريات.");
  }

  const supplierRows = (suppliersResult.data ?? []) as Array<{
    id: string;
    name: string;
    phone: string | null;
    balance: string | number;
    is_active?: boolean | null;
  }>;
  const purchaseRows = (purchasesResult.data ?? []) as Array<{
    id: string;
    invoice_number: string;
    supplier_id: string | null;
    total: string | number;
    paid_amount: string | number;
    remaining_amount?: string | number | null;
    payment_method: PaymentMethod;
    status: string;
    created_at: string;
  }>;

  const supplierNameById = Object.fromEntries(
    supplierRows.map((supplier) => [supplier.id, supplier.name]),
  );

  return {
    suppliers: supplierRows.map((supplier) => ({
      id: supplier.id,
      name: supplier.name,
      phone: supplier.phone,
      balance_minor: toMinor(supplier.balance, scale),
      is_active: supplier.is_active ?? true,
    })),
    purchases: purchaseRows.map((purchase) => {
      const totalMinor = toMinor(purchase.total, scale);
      const paidMinor = toMinor(purchase.paid_amount, scale);
      const remainingMinor =
        purchase.remaining_amount == null
          ? Math.max(0, totalMinor - paidMinor)
          : toMinor(purchase.remaining_amount, scale);

      return {
        id: purchase.id,
        invoice_number: purchase.invoice_number,
        supplier_id: purchase.supplier_id,
        supplier_name:
          (purchase as { supplier_name?: string | null }).supplier_name ??
          (purchase.supplier_id ? (supplierNameById[purchase.supplier_id] ?? null) : null),
        total_minor: totalMinor,
        paid_minor: paidMinor,
        remaining_minor: remainingMinor,
        payment_method: purchase.payment_method,
        status: purchase.status,
        created_at: purchase.created_at,
      };
    }),
    products: (productsResult.data ?? []).map((product) => ({
      id: product.id,
      name: product.name,
      cost_price_minor: toMinor(
        (product as { wholesale_price?: string | number; cost_price?: string | number; price?: string | number }).wholesale_price ??
          (product as { cost_price?: string | number }).cost_price ??
          (product as { price?: string | number }).price,
        scale,
      ),
    })),
    currency_code: store.currency_code,
    locale: store.locale,
    timezone: store.timezone,
  };
}

export async function saveSupplier(
  db: AppDb,
  input: { name: string; phone: string | null },
): Promise<{ error: string | null }> {
  const name = input.name.trim();
  if (!name) {
    return { error: "أدخل اسم المورد." };
  }

  const local = await submitOperation((id) => ({ kind: "supplier_create", payload: { id, fields: { name, phone: input.phone } } }));
  if (local) {
    return { error: local.error };
  }

  const { error } = await db.from("suppliers").insert({
    name,
    phone: input.phone,
    balance: 0,
    is_active: true,
  });

  if (error) {
    return { error: "تعذر حفظ المورد." };
  }

  await afterSuccessfulMutation("save_supplier");
  return { error: null };
}

export async function completePurchase(
  db: AppDb,
  input: {
    supplierId: string | null;
    supplierName?: string | null;
    paidAmount: string;
    paymentMethod: PaymentMethod;
    items: Array<{ product_id: string; qty: string; unit_cost: string }>;
  },
): Promise<{ error: string | null }> {
  if (input.items.length === 0) {
    return { error: "أضف صنفًا واحدًا على الأقل." };
  }

  const store = await loadStoreSettings(await readerFor(db, [], { localOnly: true }));
  const scale = getCurrencyScale(store.currency_code, store.locale);
  const paidMinor = parseMoneyInput(input.paidAmount, scale);
  if (paidMinor === null || paidMinor < 0) {
    return { error: "أدخل مبلغًا مدفوعًا صالحًا." };
  }

  const items: Array<{ product_id: string; qty: string; unit_cost: string }> = [];
  for (const item of input.items) {
    const qtyMilli = parseQtyInput(item.qty);
    const unitCostMinor = parseMoneyInput(item.unit_cost, scale);
    if (qtyMilli === null || qtyMilli <= 0) {
      return { error: "أدخل كمية شراء أكبر من صفر." };
    }
    if (unitCostMinor === null || unitCostMinor < 0) {
      return { error: "أدخل تكلفة وحدة صالحة." };
    }
    items.push({
      product_id: item.product_id,
      qty: milliToQtyString(qtyMilli),
      unit_cost: minorToDecimalString(unitCostMinor, scale),
    });
  }

  const local = await submitOperation((_id, at) => ({
    kind: "purchase_complete",
    payload: {
      supplier_id: input.supplierId,
      supplier_name: input.supplierName ?? null,
      paid_amount: minorToDecimalString(paidMinor, scale),
      payment_method: input.paymentMethod,
      items,
      created_at: at,
    },
  }));
  if (local) {
    return { error: local.error };
  }

  let { error } = await callPosRpc(db as unknown as SupabaseClient, "pos3_create_purchase", {
    p_supplier_id: input.supplierId,
    p_supplier_name: input.supplierName ?? null,
    p_paid_amount: minorToDecimalString(paidMinor, scale),
    p_payment_method: input.paymentMethod,
    p_items: items,
  });
  if (error && (error.code === "PGRST202" || error.code === "PGRST205")) {
    ({ error } = await callPosRpc(db as unknown as SupabaseClient, "complete_purchase", {
      p_supplier_id: input.supplierId,
      p_paid_amount: minorToDecimalString(paidMinor, scale),
      p_payment_method: input.paymentMethod,
      p_items: items,
    }));
  }

  if (error) {
    if (error.code === "PGRST202" || error.code === "PGRST205" || error.message?.includes("complete_purchase")) {
      return {
        error: "إتمام الشراء غير متاح حاليًا. يلزم تحديث قاعدة البيانات (009).",
      };
    }

    return { error: (error.message ?? "تعذر إتمام الشراء.").replace(/^.*ERROR:\s*/i, "") };
  }

  await afterSuccessfulMutation("complete_purchase");
  return { error: null };
}

export async function recordSupplierPayment(
  db: AppDb,
  input: {
    supplierId: string;
    amount: string;
    paymentMethod: CollectionPaymentMethod;
    note: string | null;
  },
): Promise<{ error: string | null }> {
  const store = await loadStoreSettings(await readerFor(db, [], { localOnly: true }));
  const scale = getCurrencyScale(store.currency_code, store.locale);
  const amountMinor = parseMoneyInput(input.amount, scale);
  if (amountMinor === null || amountMinor <= 0) {
    return { error: "أدخل مبلغ سداد أكبر من صفر." };
  }

  const local = await submitOperation(() => ({
    kind: "supplier_payment",
    payload: {
      supplier_id: input.supplierId,
      amount: minorToDecimalString(amountMinor, scale),
      payment_method: input.paymentMethod,
      note: input.note,
    },
  }));
  if (local) {
    return { error: local.error };
  }

  const { error } = await callPosRpc(db as unknown as SupabaseClient, "record_supplier_payment", {
    p_supplier_id: input.supplierId,
    p_amount: minorToDecimalString(amountMinor, scale),
    p_payment_method: input.paymentMethod,
    p_note: input.note,
  });

  if (error) {
    if (error.code === "PGRST202" || error.code === "PGRST205" || error.message?.includes("record_supplier_payment")) {
      return {
        error:
          "سداد المورد غير متاح حاليًا. يلزم تحديث قاعدة البيانات (009).",
      };
    }

    return { error: (error.message ?? "تعذر تسجيل سداد المورد.").replace(/^.*ERROR:\s*/i, "") };
  }

  await afterSuccessfulMutation("record_supplier_payment");
  return { error: null };
}
