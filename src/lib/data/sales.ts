import type { AppDb } from "@/lib/data/db";
import { afterSuccessfulMutation } from "@/lib/data/mutate";
import { submitOperation } from "@/lib/offline/engine";
import { currentId, readerFor } from "@/lib/offline/reader";
import { loadSalesModule as readSalesModule } from "@/lib/sales/catalog";
import { fetchSaleDetails as readSaleDetails } from "@/lib/sales/details";
import { getRefundErrorMessage } from "@/lib/sales/errors";
import type { SaleDetails, SaleListRow, SalesStore } from "@/lib/sales/types";
import { createClient } from "@/lib/supabase/client";
import { callPosRpc } from "@/lib/supabasePosClient";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RefundSaleArgs } from "@/types/database";

export async function loadSalesModule(db: AppDb) {
  return readSalesModule(await readerFor(db, ["sales", "customers", "sale_refunds"]));
}

export async function fetchSaleDetails(sale: SaleListRow, store: SalesStore, db: AppDb = createClient(), options?: { localOnly?: boolean }): Promise<SaleDetails> {
  const reader = await readerFor(db, ["sale_items", "products", "sale_refunds", "sale_refund_items"], options);
  const id = reader === db ? sale.id : await currentId(sale.id);
  const details = await readSaleDetails(id === sale.id ? sale : { ...sale, id }, store, reader);
  // Items of a sale made on another device may not be here yet.
  return options?.localOnly && details.items.length === 0 ? fetchSaleDetails(sale, store, db) : details;
}

export async function refundSale(
  db: AppDb,
  args: RefundSaleArgs,
): Promise<{ error: string | null }> {
  const local = await submitOperation((_id, _at, { tables }) => ({
    kind: "sale_refund",
    payload: {
      sale_id: args.p_sale_id,
      notes: args.p_notes ?? null,
      items: args.p_items.map((line) => {
        const product = tables.sale_items.get(line.sale_item_id)?.product_id;
        return { ...line, ...(typeof product === "string" ? { product_id: product } : {}) };
      }),
    },
  }));
  if (local) {
    return { error: local.error };
  }

  const { error } = await callPosRpc(db as unknown as SupabaseClient, "refund_sale", args as unknown as Record<string, unknown>);

  if (error) {
    return { error: getRefundErrorMessage(error) };
  }

  await afterSuccessfulMutation("refund_sale");
  return { error: null };
}
