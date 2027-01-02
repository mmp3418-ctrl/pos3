import { idbGet, idbSet, IDB_KEYS } from "@/lib/cache/idb";
import { instanceScoped } from "@/lib/instance";
import type { CompletedReceipt, PosStore } from "@/lib/pos/types";
import { canUsePosLocalCache } from "@/lib/supabase/disconnected";

const STORAGE_KEY = instanceScoped("manzuma.pos.last-receipt.v1");

export type LastReceiptRecord = {
  receipt: CompletedReceipt;
  store: PosStore;
};

function isLastReceipt(value: unknown): value is LastReceiptRecord {
  if (!value || typeof value !== "object") {
    return false;
  }

  const record = value as LastReceiptRecord;
  return Boolean(record.receipt?.invoice_number && record.store?.store_name);
}

export function loadLastReceipt(): LastReceiptRecord | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);
    return isLastReceipt(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLastReceipt(record: LastReceiptRecord): boolean {
  if (typeof window === "undefined" || !canUsePosLocalCache()) {
    return false;
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    void idbSet(IDB_KEYS.lastReceipt, record);
    return true;
  } catch {
    return false;
  }
}

export async function hydrateLastReceipt(): Promise<LastReceiptRecord | null> {
  const local = loadLastReceipt();
  if (local) {
    return local;
  }

  const stored = await idbGet<LastReceiptRecord>(IDB_KEYS.lastReceipt);
  return isLastReceipt(stored) ? stored : null;
}
