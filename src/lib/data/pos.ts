import type { AppDb } from "@/lib/data/db";
import { afterSuccessfulMutation } from "@/lib/data/mutate";
import { readPosSession } from "@/lib/auth/pos-session";
import { submitOperation } from "@/lib/offline/engine";
import { localInvoiceNumber } from "@/lib/offline/operations";
import { isBrokenFunction, rpcRejection, saleAnswer, salePayload, saleStatus, saleTotals } from "@/lib/offline/rpc-contracts";
import { readerFor } from "@/lib/offline/reader";
import { loadPosCatalog as readPosCatalog } from "@/lib/pos/catalog";
import { getSaleErrorMessage } from "@/lib/pos/errors";
import { parseCompleteSaleResult } from "@/lib/pos/sale-result";
import { persistInvoiceSnapshot } from "@/lib/data/invoice-snapshot";
import { callPosRpc, sanitizePosPayload } from "@/lib/supabasePosClient";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { InvoiceIdentitySnapshot } from "@/lib/pos/types";
import type {
  CompleteSaleArgs,
  CompleteSaleInstantArgs,
  CompleteSaleResult,
  Json,
} from "@/types/database";

export async function loadPosCatalog(db: AppDb) {
  return readPosCatalog(await readerFor(db, ["categories", "products", "customers"]));
}

/**
 * Records a sale on this device and syncs it. `pending` means the database has
 * not confirmed it yet. Returns null when local storage is unavailable.
 */
export async function checkoutSale(
  args: CompleteSaleArgs,
  options: { idempotencyKey: string; snapshot: InvoiceIdentitySnapshot },
): Promise<{ data: CompleteSaleResult | null; error: string | null; pending: boolean } | null> {
  const local = await submitOperation(
    (id, at) => ({
      kind: "sale_complete",
      payload: {
        id,
        shift_id: args.p_shift_id,
        customer_id: args.p_customer_id,
        discount: String(args.p_discount),
        paid_amount: String(args.p_paid_amount),
        payment_method: args.p_payment_method,
        items: args.p_items,
        store_snapshot: { ...options.snapshot },
        created_at: at,
      },
    }),
    { id: options.idempotencyKey, ownFallback: true },
  );
  if (!local) {
    return null;
  }
  if (!local.item) {
    return { data: null, error: local.error, pending: false };
  }
  const row = local.item.effects.find((effect) => effect.table === "sales")?.insert ?? {};
  const confirmed = local.item.status === "synced" ? local.item.result ?? {} : {};
  const known = Object.fromEntries(Object.entries(confirmed).filter(([, value]) => value != null && value !== ""));
  return {
    data: parseCompleteSaleResult({ ...row, sale_id: local.item.id, ...known }),
    error: null,
    pending: local.item.status !== "synced",
  };
}

async function withStoredInvoiceNumber(
  db: AppDb,
  sale: CompleteSaleResult,
): Promise<CompleteSaleResult> {
  const stored = await db
    .from("sales")
    .select("invoice_number")
    .eq("id", sale.sale_id)
    .maybeSingle();

  if (stored.data?.invoice_number) {
    return { ...sale, invoice_number: stored.data.invoice_number };
  }

  return sale;
}

export async function completeSale(
  db: AppDb,
  args: CompleteSaleArgs,
): Promise<{ data: CompleteSaleResult | null; error: string | null }> {
  const { data, error } = await callPosRpc(db as unknown as SupabaseClient, "complete_sale", args as unknown as Record<string, unknown>);

  if (error) {
    return { data: null, error: getSaleErrorMessage(error) };
  }

  const sale = parseCompleteSaleResult(data);
  await afterSuccessfulMutation("complete_sale");

  if (!sale) {
    return {
      data: null,
      error: "تم تنفيذ البيع لكن تعذر قراءة نتيجة الفاتورة.",
    };
  }

  return { data: await withStoredInvoiceNumber(db, sale), error: null };
}

function isMissingRpc(error: { code?: string; message?: string }, name: string): boolean {
  if (error.code === "PGRST202" || error.code === "PGRST205" || error.code === "42883") {
    return true;
  }
  return Boolean(error.message?.includes("Could not find the function") || error.message?.includes(name));
}

async function finishSale(
  db: AppDb,
  sale: CompleteSaleResult,
  snapshot?: InvoiceIdentitySnapshot,
): Promise<CompleteSaleResult> {
  const stored = await withStoredInvoiceNumber(db, sale);
  if (snapshot) {
    await persistInvoiceSnapshot(db, {
      saleId: stored.sale_id,
      invoiceNumber: stored.invoice_number,
      snapshot,
    });
    await callPosRpc(db as unknown as SupabaseClient, "freeze_invoice_identity", { p_sale_id: stored.sale_id });
  }
  return stored;
}

/** Null when the database has no usable create_sale_atomic. */
async function completeSaleAtomic(
  db: AppDb,
  args: CompleteSaleArgs,
  key: string,
  snapshot?: InvoiceIdentitySnapshot,
): Promise<{ data: CompleteSaleResult | null; error: string | null } | null> {
  const payload = {
    id: key,
    shift_id: args.p_shift_id,
    customer_id: args.p_customer_id,
    discount: String(args.p_discount),
    paid_amount: String(args.p_paid_amount),
    payment_method: args.p_payment_method,
    items: args.p_items,
    store_snapshot: snapshot ? { ...snapshot } : null,
    created_at: new Date().toISOString(),
  };
  const { data, error } = await callPosRpc(db as unknown as SupabaseClient, "create_sale_atomic", {
    p_payload: sanitizePosPayload(salePayload(key, payload, readPosSession()?.user.id ?? null) as Record<string, unknown>) as Json,
  });
  if (error) {
    return isMissingRpc(error, "create_sale_atomic") || isBrokenFunction(error)
      ? null
      : { data: null, error: getSaleErrorMessage(error) };
  }
  const rejection = rpcRejection(data, "تعذر إتمام البيع. حاول مرة أخرى.");
  if (rejection) {
    return { data: null, error: rejection };
  }
  await afterSuccessfulMutation("complete_sale");
  const { id, fields } = saleAnswer(data);
  if (!id) {
    return { data: null, error: "تم تنفيذ البيع لكن تعذر قراءة نتيجة الفاتورة." };
  }
  const { subtotal, discount, total } = saleTotals(payload);
  const known = Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null && value !== ""));
  const sale = parseCompleteSaleResult({
    subtotal,
    discount,
    total,
    paid_amount: fields.total ?? total,
    remaining_amount: 0,
    payment_method: args.p_payment_method,
    ...known,
    status: saleStatus(fields.status),
    sale_id: id,
    invoice_number: String(known.invoice_number ?? localInvoiceNumber(id)),
  });
  if (!sale) {
    return { data: null, error: "تم تنفيذ البيع لكن تعذر قراءة نتيجة الفاتورة." };
  }
  return { data: await finishSale(db, sale, snapshot), error: null };
}

export async function completeSaleInstant(
  db: AppDb,
  args: CompleteSaleInstantArgs,
  fallback: CompleteSaleArgs,
  options?: {
    idempotencyKey?: string;
    snapshot?: InvoiceIdentitySnapshot;
  },
): Promise<{ data: CompleteSaleResult | null; error: string | null }> {
  if (options?.idempotencyKey) {
    const atomic = await completeSaleAtomic(db, fallback, options.idempotencyKey, options.snapshot);
    if (atomic) {
      return atomic;
    }
    const keyed = await callPosRpc(db as unknown as SupabaseClient, "complete_sale_instant_keyed", {
      ...args,
      p_idempotency_key: options.idempotencyKey,
    } as unknown as Record<string, unknown>);

    if (!keyed.error) {
      const sale = parseCompleteSaleResult(keyed.data);
      await afterSuccessfulMutation("complete_sale");

      if (!sale) {
        return {
          data: null,
          error: "تم تنفيذ البيع لكن تعذر قراءة نتيجة الفاتورة.",
        };
      }

      return { data: await finishSale(db, sale, options.snapshot), error: null };
    }

    if (!isMissingRpc(keyed.error, "complete_sale_instant_keyed")) {
      return { data: null, error: getSaleErrorMessage(keyed.error) };
    }
  }

  const instant = await callPosRpc(db as unknown as SupabaseClient, "complete_sale_instant", args as unknown as Record<string, unknown>);

  if (!instant.error) {
    const sale = parseCompleteSaleResult(instant.data);
    await afterSuccessfulMutation("complete_sale");

    if (!sale) {
      return {
        data: null,
        error: "تم تنفيذ البيع لكن تعذر قراءة نتيجة الفاتورة.",
      };
    }

    return { data: await finishSale(db, sale, options?.snapshot), error: null };
  }

  if (isMissingRpc(instant.error, "complete_sale_instant")) {
    const fallbackResult = await completeSale(db, fallback);
    if (fallbackResult.data) {
      return {
        data: await finishSale(db, fallbackResult.data, options?.snapshot),
        error: null,
      };
    }
    return fallbackResult;
  }

  return { data: null, error: getSaleErrorMessage(instant.error) };
}
