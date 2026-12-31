import { OFFLINE_STORES, beginTx, canUseIdb } from "@/lib/offline-db";
import { extraOutboxRecord, type OutboxRecord, type OutboxStatus } from "@/lib/offline/outbox";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Records a settings, user, or pinned mutation in `sync_outbox`. */
export async function putExtraOutbox(input: {
  id: string;
  entity: string;
  op: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  status?: OutboxStatus;
  last_error?: string | null;
}): Promise<OutboxRecord | null> {
  if (!canUseIdb()) {
    return null;
  }
  const record = extraOutboxRecord(input);
  try {
    const tx = await beginTx(OFFLINE_STORES.syncOutbox, "readwrite");
    tx.objectStore(OFFLINE_STORES.syncOutbox).put(record);
    await tx.done;
    return record;
  } catch (error) {
    console.warn("extra outbox write failed", error);
    return null;
  }
}

export async function markExtraOutbox(id: string, status: OutboxStatus, lastError: string | null = null): Promise<void> {
  if (!canUseIdb()) {
    return;
  }
  try {
    const tx = await beginTx(OFFLINE_STORES.syncOutbox, "readwrite");
    const store = tx.objectStore(OFFLINE_STORES.syncOutbox);
    const current = (await request(store.get(id))) as OutboxRecord | undefined;
    if (current) {
      store.put({ ...current, status, last_error: lastError, attempts: current.attempts + (status === "synced" ? 0 : 1) });
    }
    await tx.done;
  } catch (error) {
    console.warn("extra outbox update failed", error);
  }
}

export async function readOutbox(): Promise<OutboxRecord[]> {
  if (!canUseIdb()) {
    return [];
  }
  try {
    const tx = await beginTx(OFFLINE_STORES.syncOutbox, "readonly");
    return ((await request(tx.objectStore(OFFLINE_STORES.syncOutbox).getAll())) as OutboxRecord[]) ?? [];
  } catch (error) {
    console.warn("outbox read failed", error);
    return [];
  }
}

export async function writeSyncMeta(meta: {
  pending: number;
  failed: number;
  last_synced_at: string | null;
}): Promise<void> {
  if (!canUseIdb()) {
    return;
  }
  try {
    const tx = await beginTx(OFFLINE_STORES.syncMeta, "readwrite");
    tx.objectStore(OFFLINE_STORES.syncMeta).put({ id: "default", ...meta, updated_at: new Date().toISOString() });
    await tx.done;
  } catch (error) {
    console.warn("sync meta write failed", error);
  }
}

export async function readSyncMeta(): Promise<{ pending: number; failed: number; last_synced_at: string | null } | null> {
  if (!canUseIdb()) {
    return null;
  }
  try {
    const tx = await beginTx(OFFLINE_STORES.syncMeta, "readonly");
    const row = (await request(tx.objectStore(OFFLINE_STORES.syncMeta).get("default"))) as
      | { pending?: number; failed?: number; last_synced_at?: string | null }
      | undefined;
    return row
      ? { pending: row.pending ?? 0, failed: row.failed ?? 0, last_synced_at: row.last_synced_at ?? null }
      : null;
  } catch (error) {
    console.warn("sync meta read failed", error);
    return null;
  }
}
