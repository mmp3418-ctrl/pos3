import { instanceKey, instanceScoped } from "@/lib/instance";
import { OFFLINE_STORES, beginTx, canUseIdb, offlineWritesFrozen, type LocalTx } from "@/lib/offline-db";
import { toOutboxRecord } from "@/lib/offline/outbox";
import { makeEnvelope, nextRev, readReplicas, writeLocalReplica, writeReplicas, type Envelope } from "@/lib/offline/durable/replicas";
import { buildSnapshot, compactSnapshot, parseMark, parseSnapshot, recoverable, retire, withSyncKeys, type QueueMark, type QueueSnapshot } from "@/lib/offline/durable/snapshot";
import { applyEffect } from "@/lib/offline/effects";
import { remapItem } from "@/lib/offline/ids";
import type { SyncItem } from "@/lib/offline/operations";
import { inOrder } from "@/lib/offline/queue";
import { MIRRORED_TABLES, emptyTables, type MirroredTable, type Row, type Tables } from "@/lib/offline/tables";

export const SYNC_QUEUE_EVENT = "manzuma.sync-queue.changed";
const CHANNEL = instanceScoped("manzuma-sync-queue");

export type MirrorMeta = {
  owner: string | null;
  pulled_at: string | null;
  /** Operations were recorded here before any copy of the database arrived. */
  local_only?: boolean;
  seq: number;
  /** Columns each table has in the database; null marks a missing table. */
  columns: Partial<Record<MirroredTable, string[] | null>>;
  /** Local id to database id, where the database chose its own. */
  ids: Record<string, string>;
  /** Tables with more rows in the database than this device keeps. */
  truncated?: MirroredTable[];
  /** When the read behind each table's copy started, shared across tabs. */
  read_at?: Partial<Record<MirroredTable, number>>;
  /** Whether sales reach a function that deduplicates them. */
  keyed_sales?: boolean;
  /** Whether migration 021 is installed. */
  keyed?: boolean;
  /** Whether sync_operation accepts every kind of operation. */
  full?: boolean;
};

const META_KEY = "mirror.meta";
const emptyMeta = (): MirrorMeta => ({ owner: null, pulled_at: null, seq: 0, columns: {}, ids: {} });

export type LocalState = { tables: Tables; queue: SyncItem[]; meta: MirrorMeta };

let channel: BroadcastChannel | null = null;

function bus(): BroadcastChannel | null {
  if (!channel && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => window.dispatchEvent(new Event(SYNC_QUEUE_EVENT));
  }
  return channel;
}

export function notifyQueue(): void {
  window.dispatchEvent(new Event(SYNC_QUEUE_EVENT));
  bus()?.postMessage("changed");
}

export function subscribeQueue(listener: () => void): () => void {
  bus();
  window.addEventListener(SYNC_QUEUE_EVENT, listener);
  return () => window.removeEventListener(SYNC_QUEUE_EVENT, listener);
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Outside the "mirror." prefix, which signing out clears.
const MARK_KEY = "durable.queue";
const ALL = [
  OFFLINE_STORES.kv,
  OFFLINE_STORES.syncQueue,
  OFFLINE_STORES.syncOutbox,
  OFFLINE_STORES.syncMeta,
  OFFLINE_STORES.returns,
  OFFLINE_STORES.debts,
  OFFLINE_STORES.outbox,
  ...MIRRORED_TABLES,
];
// Saving an operation waits this long for the slower backup copies.
const BACKUP_WAIT_MS = 800;

async function load(tx: LocalTx, names: readonly MirroredTable[]): Promise<LocalState> {
  const tables = emptyTables();
  const [queue, meta] = await Promise.all([
    request(tx.objectStore(OFFLINE_STORES.syncQueue).getAll() as IDBRequest<SyncItem[]>),
    request(tx.objectStore(OFFLINE_STORES.kv).get(META_KEY) as IDBRequest<MirrorMeta | undefined>),
    ...names.map(async (name) => {
      const rows = await request(tx.objectStore(name).getAll() as IDBRequest<Row[]>);
      tables[name] = new Map(rows.map((row) => [row.id, row]));
    }),
  ]);
  return { tables, queue: inOrder(queue).map(withSyncKeys), meta: { ...emptyMeta(), ...meta } };
}

const loadMark = async (tx: LocalTx) => parseMark(await request(tx.objectStore(OFFLINE_STORES.kv).get(MARK_KEY)));

export function localStoreAvailable(): boolean {
  return canUseIdb() && !offlineWritesFrozen();
}

async function readCopies(): Promise<Array<{ rev: number; data: QueueSnapshot }>> {
  return (await readReplicas<QueueSnapshot>("queue")).flatMap(({ copy }) => (copy ? [{ rev: copy.rev, data: parseSnapshot(copy.data) }] : []));
}

/** Puts back operations the main store lost and refreshes outdated backup copies. */
async function recover(): Promise<void> {
  const copies = await readReplicas<QueueSnapshot>("queue");
  const found = copies.flatMap(({ copy }) => (copy ? [{ rev: copy.rev, data: parseSnapshot(copy.data) }] : []));
  const probe = await beginTx([OFFLINE_STORES.kv, OFFLINE_STORES.syncQueue], "readonly");
  const [held, state] = await Promise.all([loadMark(probe), load(probe, [])]);
  if (!found.some((copy) => copy.rev > held.rev)) {
    if (held.rev > 0 && copies.some(({ copy }) => !copy || copy.rev < held.rev)) {
      void writeReplicas(makeEnvelope("queue", held.rev, buildSnapshot(state.queue, state.meta, held.retired)), compactSnapshot);
    } else if (held.rev === 0 && state.queue.some((item) => item.status !== "synced")) {
      // Queued before backup copies existed.
      await commit((next) => {
        next.queue = next.queue.map((item) => ({ ...item }));
      });
    }
    return;
  }
  let restored = 0;
  await commit((next, mark) => {
    const plan = recoverable({ queue: next.queue, mark }, found);
    if (!plan.meta) {
      return;
    }
    restored = plan.items.length;
    next.queue = inOrder([...next.queue, ...plan.items]);
    const known = next.meta.keyed === undefined ? plan.meta : {};
    next.meta = { ...next.meta, ...known, ids: { ...plan.meta.ids, ...next.meta.ids }, seq: Math.max(next.meta.seq, plan.meta.seq, next.queue.at(-1)?.seq ?? 0) };
    for (const item of plan.items) {
      if (item.actor_id === next.meta.owner) {
        remapItem(item, next.meta.ids).effects.forEach((effect) => applyEffect(next.tables, effect));
      }
    }
    mark.rev = plan.mark.rev;
    mark.retired = plan.mark.retired;
  });
  if (restored > 0) {
    console.warn(`restored ${restored} queued operations from a backup copy`);
  }
}

let recovered: Promise<void> | null = null;

function ready(): Promise<void> {
  recovered ??= recover().catch((error: unknown) => {
    recovered = null;
    console.warn("checking backup copies failed", error);
  });
  return recovered;
}

export async function readState(names: readonly MirroredTable[] = MIRRORED_TABLES): Promise<LocalState> {
  await ready();
  return load(await beginTx([OFFLINE_STORES.kv, OFFLINE_STORES.syncQueue, ...names], "readonly"), names);
}

/** Unsynced operations held only by the backup copies. */
export async function readBackupQueue(): Promise<QueueSnapshot> {
  const plan = recoverable({ queue: [], mark: { rev: 0, retired: [] } }, await readCopies());
  return { items: plan.items, retired: plan.mark.retired, meta: plan.meta ?? { seq: 0, ids: {} } };
}

export async function readQueue(): Promise<SyncItem[]> {
  if (offlineWritesFrozen()) {
    return [];
  }
  if (!canUseIdb()) {
    return (await readBackupQueue()).items;
  }
  try {
    return (await readState([])).queue;
  } catch (error) {
    console.warn("reading the queue from backup copies", error);
    return (await readBackupQueue()).items;
  }
}

/**
 * Keeps an operation in the backup copies when the main store refuses it.
 * The next successful open moves it into the queue.
 */
export async function stashOperation(item: SyncItem): Promise<boolean> {
  if (offlineWritesFrozen()) {
    return false;
  }
  const copies = await readCopies();
  const plan = recoverable({ queue: [], mark: { rev: 0, retired: [] } }, copies);
  const seq = Math.max(item.seq, (plan.meta?.seq ?? 0) + 1, (plan.items.at(-1)?.seq ?? 0) + 1);
  const items = [...plan.items.filter((held) => held.id !== item.id), withSyncKeys({ ...item, seq })];
  const snapshot: QueueSnapshot = { items, retired: plan.mark.retired, meta: { ids: {}, ...plan.meta, seq } };
  const stored = await writeReplicas(makeEnvelope("queue", nextRev(plan.mark.rev, lastRev), snapshot), compactSnapshot);
  recovered = null;
  if (stored.length > 0) {
    notifyQueue();
  }
  return stored.length > 0;
}

let lastRev = 0;

/**
 * Runs `change` on the stored state and writes every difference in the same
 * IndexedDB transaction. `change` must be synchronous; throwing discards it.
 */
export async function mutateState<T>(change: (state: LocalState) => T): Promise<T> {
  if (!localStoreAvailable()) {
    throw new Error("local storage unavailable");
  }
  await ready();
  return commit(change);
}

async function commit<T>(change: (state: LocalState, mark: QueueMark) => T): Promise<T> {
  const tx = await beginTx(ALL, "readwrite");

  let result: T;
  let queueChanged = false;
  let backup: Envelope<QueueSnapshot> | null = null;
  try {
    const [state, mark] = await Promise.all([load(tx, MIRRORED_TABLES), loadMark(tx)]);
    const before = MIRRORED_TABLES.map((name) => new Map(state.tables[name]));
    const queueBefore = new Map(state.queue.map((item) => [item.id, item]));
    const metaBefore = JSON.stringify(state.meta);
    const idsBefore = JSON.stringify(state.meta.ids);
    const revBefore = mark.rev;
    result = change(state, mark);

    MIRRORED_TABLES.forEach((name, index) => {
      const store = tx.objectStore(name);
      const old = before[index];
      const next = state.tables[name];
      for (const id of old.keys()) {
        if (!next.has(id)) store.delete(id);
      }
      for (const [id, row] of next) {
        const prior = old.get(id);
        if (prior !== row && (!prior || JSON.stringify(prior) !== JSON.stringify(row))) store.put(row);
      }
    });
    const queue = tx.objectStore(OFFLINE_STORES.syncQueue);
    const outbox = tx.objectStore(OFFLINE_STORES.syncOutbox);
    const namedOutbox = tx.objectStore(OFFLINE_STORES.outbox);
    const returns = tx.objectStore(OFFLINE_STORES.returns);
    const debts = tx.objectStore(OFFLINE_STORES.debts);
    for (const id of [...state.tables.sale_refunds.keys(), ...before[MIRRORED_TABLES.indexOf("sale_refunds")].keys()]) {
      const row = state.tables.sale_refunds.get(id);
      if (row) returns.put(row);
      else returns.delete(id);
    }
    for (const id of [...state.tables.customers.keys(), ...before[MIRRORED_TABLES.indexOf("customers")].keys()]) {
      const row = state.tables.customers.get(id);
      if (row) debts.put(row);
      else debts.delete(id);
    }
    const gone: string[] = [];
    let lastSynced: string | null = null;
    state.queue = state.queue.map((item) => {
      const prior = queueBefore.get(item.id);
      queueBefore.delete(item.id);
      if (prior === item) {
        if (item.status === "synced" && item.synced_at) {
          lastSynced = item.synced_at;
        }
        return item;
      }
      const next = withSyncKeys(item);
      queue.put(next);
      const record = toOutboxRecord(next, instanceKey);
      outbox.put(record);
      namedOutbox.put(record);
      queueChanged = true;
      if (next.status === "synced") {
        gone.push(next.id);
        lastSynced = next.synced_at ?? new Date().toISOString();
      }
      return next;
    });
    for (const id of queueBefore.keys()) {
      queue.delete(id);
      outbox.delete(id);
      namedOutbox.delete(id);
      queueChanged = true;
      gone.push(id);
    }
    const pending = state.queue.filter((item) => item.status === "pending" || item.status === "syncing").length;
    const failed = state.queue.filter((item) => item.status === "failed" || item.status === "conflict").length;
    tx.objectStore(OFFLINE_STORES.syncMeta).put({
      id: "default",
      instance_id: instanceKey,
      pending,
      failed,
      last_synced_at: lastSynced,
      updated_at: new Date().toISOString(),
    });
    const kv = tx.objectStore(OFFLINE_STORES.kv);
    if (JSON.stringify(state.meta) !== metaBefore) {
      kv.put(state.meta, META_KEY);
    }
    if (queueChanged || mark.rev !== revBefore || JSON.stringify(state.meta.ids) !== idsBefore) {
      const saved: QueueMark = { rev: nextRev(mark.rev), retired: retire(mark.retired, gone) };
      kv.put(saved, MARK_KEY);
      backup = makeEnvelope("queue", saved.rev, buildSnapshot(state.queue, state.meta, saved.retired));
    }
  } catch (error) {
    try {
      tx.abort();
    } catch (abortError) {
      console.warn("local transaction already ended", abortError);
    }
    throw error;
  }
  await tx.done;
  if (backup) {
    lastRev = backup.rev;
    writeLocalReplica(backup, compactSnapshot);
    const copying = writeReplicas(backup, compactSnapshot);
    // Mid-send bookkeeping need not hold the queue back.
    if (!backup.data.items.some((item) => item.status === "syncing")) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([copying, new Promise((resolve) => (timer = setTimeout(resolve, BACKUP_WAIT_MS)))]);
      clearTimeout(timer);
    }
  }
  if (queueChanged) {
    notifyQueue();
  }
  return result;
}
