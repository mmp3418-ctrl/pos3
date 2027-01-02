import { idbGet, idbSet, IDB_KEYS } from "@/lib/cache/idb";
import { instanceScoped } from "@/lib/instance";
import { offlineWritesFrozen, readOfflineSalesQueue } from "@/lib/offline-db";
import { scheduleBackgroundSync } from "@/lib/offline/durable/background-sync";
import { kickOutboxFlush } from "@/lib/offline/kick-flush";
import { requestPersistentStorage } from "@/lib/offline/durable/persistence";
import { makeEnvelope, newest, nextRev, readLocalReplica, readReplicas, writeReplicas } from "@/lib/offline/durable/replicas";
import type { CartItem, CompletedReceipt, InvoiceIdentitySnapshot } from "@/lib/pos/types";
import { canUsePosLocalCache } from "@/lib/supabase/disconnected";
import type { CompleteSaleInstantArgs, PaymentMethod } from "@/types/database";

const STORAGE_KEY = instanceScoped("manzuma.pos.offline-sales.v1");
export const OFFLINE_QUEUE_EVENT = "manzuma.pos.offline-sales.changed";

export type OfflineSaleStatus = "pending" | "syncing" | "failed" | "synced";

export type QueuedOfflineSale = {
  id: string;
  idempotency_key: string;
  client_sync_id?: string;
  retry_count?: number;
  next_retry_at?: string | null;
  queued_at: string;
  status: OfflineSaleStatus;
  error: string | null;
  shift_id: string;
  discount: string;
  paid_amount: string;
  payment_method: Extract<PaymentMethod, "cash" | "card" | "transfer" | "mixed">;
  items: CompleteSaleInstantArgs["p_items"];
  cart_items: CartItem[];
  receipt: CompletedReceipt;
  snapshot: InvoiceIdentitySnapshot;
};

function isPaymentMethod(
  value: unknown,
): value is QueuedOfflineSale["payment_method"] {
  return value === "cash" || value === "card" || value === "transfer" || value === "mixed";
}

export function isQueuedSale(value: unknown): value is QueuedOfflineSale {
  if (!value || typeof value !== "object") {
    return false;
  }

  const sale = value as QueuedOfflineSale;
  return (
    typeof sale.id === "string" &&
    typeof sale.queued_at === "string" &&
    (sale.status === "pending" ||
      sale.status === "syncing" ||
      sale.status === "failed" ||
      sale.status === "synced") &&
    typeof sale.shift_id === "string" &&
    typeof sale.discount === "string" &&
    typeof sale.paid_amount === "string" &&
    isPaymentMethod(sale.payment_method) &&
    Array.isArray(sale.items) &&
    Array.isArray(sale.cart_items) &&
    Boolean(sale.receipt) &&
    Boolean(sale.snapshot)
  );
}

export function normalizeQueuedSale(sale: QueuedOfflineSale): QueuedOfflineSale {
  const key = sale.idempotency_key || sale.id;
  return {
    ...sale,
    idempotency_key: key,
    client_sync_id: sale.client_sync_id || key,
    retry_count: Number.isInteger(sale.retry_count) ? sale.retry_count : 0,
  };
}

function notifyQueueChange(): void {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new Event(OFFLINE_QUEUE_EVENT));
}

const parseSales = (value: unknown): QueuedOfflineSale[] =>
  Array.isArray(value) ? value.filter(isQueuedSale).map(normalizeQueuedSale) : [];

// Read back only when web storage refused the latest list, which the backup copies then hold.
let overflow: QueuedOfflineSale[] | null = null;

function readWeb(): QueuedOfflineSale[] | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parseSales(parsed) : null;
  } catch (error) {
    console.warn("saved sales unreadable", error);
    return null;
  }
}

export function loadOfflineSales(): QueuedOfflineSale[] {
  if (typeof window === "undefined") {
    return [];
  }
  return overflow ?? readWeb() ?? parseSales(readLocalReplica("legacy")?.data);
}

async function persist(sales: QueuedOfflineSale[]): Promise<boolean> {
  if (typeof window === "undefined" || offlineWritesFrozen() || !canUsePosLocalCache()) {
    return false;
  }
  let web = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sales));
    overflow = null;
  } catch (error) {
    console.warn("sales not saved to web storage", error);
    web = false;
    overflow = sales;
  }
  const idb = idbSet(IDB_KEYS.offlineSales, sales);
  const copies = writeReplicas(makeEnvelope("legacy", nextRev(readLocalReplica("legacy")?.rev), sales));
  notifyQueueChange();
  if (web) {
    return true;
  }
  const [stored, held] = await Promise.all([idb, copies]);
  return stored || held.length > 0;
}

export function saveOfflineSales(sales: QueuedOfflineSale[]): boolean {
  if (typeof window === "undefined" || offlineWritesFrozen()) {
    return false;
  }
  void persist(sales);
  return overflow === null;
}

const without = (sales: QueuedOfflineSale[], sale: QueuedOfflineSale) =>
  sales.filter((entry) => entry.id !== sale.id && entry.idempotency_key !== sale.idempotency_key);

/** Resolves true once at least one durable store holds the sale. */
export async function enqueueOfflineSale(sale: QueuedOfflineSale): Promise<boolean> {
  const normalized = normalizeQueuedSale(sale);
  const before = loadOfflineSales();
  const saved = await persist([...without(before, normalized), normalized]);
  if (!saved) {
    if (overflow) {
      overflow = before;
      notifyQueueChange();
    }
    return false;
  }
  void requestPersistentStorage();
  void scheduleBackgroundSync();
  kickOutboxFlush();
  return true;
}

/** Adds sales this device does not hold. Resolves with how many were added. */
export async function importOfflineSales(sales: QueuedOfflineSale[]): Promise<number> {
  const current = await hydrateOfflineSales();
  const next = [...current];
  for (const sale of sales.map(normalizeQueuedSale)) {
    if (without(next, sale).length === next.length) {
      next.push({ ...sale, status: "pending", error: null, next_retry_at: null });
    }
  }
  const added = next.length - current.length;
  if (added > 0 && !(await persist(next))) {
    throw new Error("تعذر حفظ الفواتير على هذا الجهاز.");
  }
  return added;
}

export function updateOfflineSale(
  id: string,
  patch: Partial<Pick<QueuedOfflineSale, "status" | "error" | "receipt" | "retry_count" | "next_retry_at">>,
): boolean {
  const next = loadOfflineSales().map((sale) =>
    sale.id === id ? { ...sale, ...patch } : sale,
  );
  return saveOfflineSales(next);
}

/** Call only after the database confirmed the sale. */
export function removeOfflineSale(id: string): boolean {
  return saveOfflineSales(loadOfflineSales().filter((sale) => sale.id !== id));
}

export function pendingOfflineSales(sales = loadOfflineSales()): QueuedOfflineSale[] {
  return sales.filter(
    (sale) =>
      sale.status === "pending" || sale.status === "failed" || sale.status === "syncing",
  );
}

export async function hydrateOfflineSales(): Promise<QueuedOfflineSale[]> {
  if (typeof window === "undefined") {
    return [];
  }
  const local = overflow ?? readWeb();
  if (local && local.length > 0) {
    void idbSet(IDB_KEYS.offlineSales, local);
    if (!readLocalReplica("legacy")) {
      void writeReplicas(makeEnvelope("legacy", nextRev(), local));
    }
    return local;
  }

  // The newest backup copy is authoritative, even when empty.
  const copy = newest((await readReplicas<unknown>("legacy")).map((entry) => entry.copy));
  if (copy) {
    const sales = parseSales(copy.data);
    if (!local || sales.length > 0) {
      await persist(sales);
    }
    return sales;
  }
  if (local) {
    return local;
  }

  const stored =
    (await idbGet<unknown>(IDB_KEYS.offlineSales)) ??
    (await readOfflineSalesQueue<unknown>());
  const sales = parseSales(stored);
  if (sales.length > 0) {
    await persist(sales);
  }
  return sales;
}
