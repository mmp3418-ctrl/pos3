import type { AppDb } from "@/lib/data/db";
import { afterSuccessfulMutation } from "@/lib/data/mutate";
import { loadCustomersModule as readCustomersModule } from "@/lib/customers/catalog";
import { getCustomerErrorMessage } from "@/lib/customers/errors";
import { fetchCustomerLedger as readCustomerLedger } from "@/lib/customers/ledger";
import type { CollectionPaymentMethod, CustomersStore } from "@/lib/customers/types";
import { submitOperation } from "@/lib/offline/engine";
import { readerFor } from "@/lib/offline/reader";
import { isMissingColumn } from "@/lib/sales/schema";
import { createClient } from "@/lib/supabase/client";
import { callPosRpc } from "@/lib/supabasePosClient";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function loadCustomersModule(db: AppDb) {
  return readCustomersModule(await readerFor(db, ["customers"]));
}

export async function fetchCustomerLedger(customerId: string, store: CustomersStore, db: AppDb = createClient()) {
  return readCustomerLedger(customerId, store, await readerFor(db, ["sales", "payments"], { fullHistory: true }));
}

export type CustomerWritePayload = {
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  is_active?: boolean;
};

export async function saveCustomer(
  db: AppDb,
  input: {
    customerId: string | null;
    payload: CustomerWritePayload;
    createBalanceZero: boolean;
  },
): Promise<{ error: string | null }> {
  const local = await submitOperation((id) =>
    input.customerId
      ? { kind: "customer_update", payload: { id: input.customerId, fields: { ...input.payload } } }
      : { kind: "customer_create", payload: { id, fields: { ...input.payload, is_active: input.payload.is_active ?? true } } },
    { standalone: !input.customerId },
  );
  if (local) {
    return { error: local.error };
  }

  const write = input.customerId
    ? db.from("customers").update(input.payload).eq("id", input.customerId)
    : db.from("customers").insert({
        ...input.payload,
        balance: input.createBalanceZero ? 0 : undefined,
        is_active: input.payload.is_active ?? true,
      });

  const result = await write;

  if (!result.error) {
    await afterSuccessfulMutation("save_customer");
    return { error: null };
  }

  if (
    isMissingColumn(result.error, "address") ||
    isMissingColumn(result.error, "notes") ||
    isMissingColumn(result.error, "is_active")
  ) {
    const fallbackPayload = {
      name: input.payload.name,
      phone: input.payload.phone,
    };
    const fallback = input.customerId
      ? await db.from("customers").update(fallbackPayload).eq("id", input.customerId)
      : await db.from("customers").insert({ ...fallbackPayload, balance: 0 });

    if (!fallback.error) {
      await afterSuccessfulMutation("save_customer");
      return { error: null };
    }

    return {
      error: getCustomerErrorMessage(fallback.error, "تعذر حفظ بيانات العميل."),
    };
  }

  return {
    error: getCustomerErrorMessage(result.error, "تعذر حفظ بيانات العميل."),
  };
}

export async function recordCustomerPayment(
  db: AppDb,
  input: {
    customerId: string;
    amount: string;
    paymentMethod: CollectionPaymentMethod;
    note: string | null;
  },
): Promise<{ error: string | null }> {
  const local = await submitOperation(() => ({
    kind: "customer_payment",
    payload: { customer_id: input.customerId, amount: input.amount, payment_method: input.paymentMethod, note: input.note },
  }));
  if (local) {
    return { error: local.error };
  }

  let { error } = await callPosRpc(db as unknown as SupabaseClient, "pos3_record_customer_payment", {
    p_customer_id: input.customerId,
    p_amount: input.amount,
    p_payment_method: input.paymentMethod,
    p_note: input.note,
    p_idempotency_key: `${input.customerId}:${input.amount}:${Date.now()}`,
  });
  if (error && (error.code === "PGRST202" || error.code === "PGRST205")) {
    ({ error } = await callPosRpc(db as unknown as SupabaseClient, "record_customer_payment", {
      p_customer_id: input.customerId,
      p_amount: input.amount,
      p_payment_method: input.paymentMethod,
      p_note: input.note,
    }));
  }

  if (error) {
    return { error: getCustomerErrorMessage(error, "تعذر تسجيل دفعة العميل.") };
  }

  await afterSuccessfulMutation("record_customer_payment");
  return { error: null };
}
