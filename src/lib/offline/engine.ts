import { readPosSession } from "@/lib/auth/pos-session";
import { instanceScoped } from "@/lib/instance";
import { isBrowserOffline, pingSupabaseReachability, subscribeConnectivity } from "@/lib/offline/connectivity";
import { scheduleBackgroundSync } from "@/lib/offline/durable/background-sync";
import { newId } from "@/lib/offline/durable/id";
import { requestPersistentStorage } from "@/lib/offline/durable/persistence";
import { withSyncKeys } from "@/lib/offline/durable/snapshot";
import { applyEffect, revertEffect } from "@/lib/offline/effects";
import { claimMirror, ensureMirror, invalidateMirror, refreshMirror, remapIds } from "@/lib/offline/mirror";
import { OPERATION_MUTATION, OperationRejected, normalizeProductFields, planOperation, type Operation, type SyncItem } from "@/lib/offline/operations";
import { drainQueue, isFailed, isUnsynced, withDependents, type Outcome } from "@/lib/offline/queue";
import { deadline, isMissingFunction, isTransient, observe, type RemoteResponse } from "@/lib/offline/remote";
import { UNKEYED_KINDS, hasAtomicSale, sendOperation } from "@/lib/offline/sender";
import { localStoreAvailable, mutateState, readBackupQueue, readQueue, readState, stashOperation, type LocalState } from "@/lib/offline/store";
import { MIRRORED_TABLES, emptyTables, type MirroredTable } from "@/lib/offline/tables";
import { createSyncClient } from "@/lib/supabase/client";
import { emitSyncEvent } from "@/lib/sync/bus";
import { domainsForMutation } from "@/lib/sync/domains";

const WAIT_MS = 5000;
const NO_LOCAL_COPY = "بيانات المتجر غير محفوظة على هذا الجهاز بعد. اتصل بالإنترنت مرة واحدة لتحميلها.";
const KEEP_SYNCED = 30;
const KEEP_IDS = 1000;
const LOCK = instanceScoped("manzuma-sync-flush");

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();

export { newId };

function announce(items: SyncItem[]): void {
  if (items.length > 0) {
    emitSyncEvent(items.flatMap((item) => domainsForMutation(OPERATION_MUTATION[item.kind])));
  }
}

function touchedTables(items: SyncItem[]): MirroredTable[] {
  const tables = new Set(items.flatMap((item) => item.effects.map((e) => e.table)));
  if (tables.has("sales")) {
    tables.add("payments").add("sale_items");
  }
  if (tables.has("purchases")) {
    tables.add("payments");
  }
  return [...tables];
}

function drop(state: LocalState, items: SyncItem[]): void {
  const ids = new Set(items.map((i) => i.id));
  for (const item of [...items].reverse()) {
    for (const effect of [...item.effects].reverse()) {
      revertEffect(state.tables, remapIds(effect, state.meta.ids));
    }
  }
  state.queue = state.queue.filter((i) => !ids.has(i.id));
  // Edits made after the dropped ones stay in effect.
  const from = Math.min(...items.map((i) => i.seq));
  const reverted = new Set(items.flatMap((i) => i.effects.filter((e) => e.set).map((e) => `${e.table}.${e.id}`)));
  for (const later of state.queue) {
    if (later.seq <= from || !isUnsynced(later)) {
      continue;
    }
    for (const effect of remapIds(later.effects, state.meta.ids)) {
      if (effect.set && reverted.has(`${effect.table}.${effect.id}`)) {
        applyEffect(state.tables, { table: effect.table, id: effect.id, set: effect.set });
      }
    }
  }
}

function prepared(operation: Operation, state: LocalState, remap: boolean): Operation {
  const next = (remap ? { ...operation, payload: remapIds(operation.payload, state.meta.ids) } : operation) as Operation;
  if (next.kind === "product_create") {
    return { ...next, payload: { ...next.payload, fields: normalizeProductFields(next.payload.fields) } };
  }
  if (next.kind === "product_update") {
    return { ...next, payload: { ...next.payload, fields: normalizeProductFields(next.payload.fields, state.tables.products.get(next.payload.id)) } };
  }
  return next;
}

type Support = { keyed: boolean; full: boolean; keyed_sales: boolean };
let confirmed: Support | null = null;

/** Null when the database could not be reached. */
async function probeSupport(): Promise<Support | null> {
  if (confirmed) {
    return confirmed;
  }
  const response = observe((await createSyncClient().rpc("sync_operation", { p_key: "", p_kind: "probe", p_payload: {} }).abortSignal(deadline())) as RemoteResponse);
  if (isTransient(response)) {
    return null;
  }
  if (response.error && (response.error.code === "28000" || response.status === 401)) {
    return null;
  }
  const keyed = !isMissingFunction(response) && response.status !== 404;
  const keyedSales = keyed || (await hasAtomicSale());
  if (keyedSales === null) {
    return null;
  }
  const support = { keyed, full: keyed && (response.data as { all_operations?: unknown } | null)?.all_operations === true, keyed_sales: keyedSales };
  confirmed = keyed ? support : null;
  return support;
}

async function detectSupport(): Promise<Support> {
  const support = confirmed ?? (isBrowserOffline() ? null : await probeSupport());
  if (!support) {
    const { meta } = await readState([]);
    return { keyed: meta.keyed === true, full: meta.full === true, keyed_sales: meta.keyed === true || meta.keyed_sales === true };
  }
  if (!support.keyed) {
    // A function this device has used does not vanish; the schema cache may be reloading.
    const { meta } = await readState([]);
    if (meta.full === true) {
      return { keyed: true, full: true, keyed_sales: true };
    }
  }
  await mutateState((state) => {
    state.meta = { ...state.meta, ...support };
  });
  return support;
}

/** Whether the database accepts writes only through its sync functions. */
export async function acceptsOnlySyncFunctions(): Promise<boolean> {
  if (localStoreAvailable()) {
    return (await detectSupport()).full;
  }
  return !isBrowserOffline() && (await probeSupport())?.full === true;
}

const FULL_ONLY = new Set<SyncItem["kind"]>(["purchase_complete", "supplier_payment"]);

const repeatable = (item: SyncItem, { keyed, full, keyed_sales: keyedSales }: Support) =>
  full || (!FULL_ONLY.has(item.kind) && (keyed || !UNKEYED_KINDS.has(item.kind) || (item.kind === "sale_complete" && keyedSales)));

/** Whether sending an operation again cannot record it twice. */
export async function isRepeatable(): Promise<(item: SyncItem) => boolean> {
  const support = await detectSupport();
  return (item) => repeatable(item, support);
}

/** Sends one operation outside the queue, for sales kept by the separate sales list. */
export async function sendStandalone(item: SyncItem): Promise<Outcome> {
  const support = await detectSupport();
  return (await sendOperation(item, {}, support.full)).outcome;
}

async function flushOnce(force: boolean): Promise<{ synced: number; interrupted: boolean }> {
  const user = readPosSession()?.user;
  const queue = await readQueue();
  if (!user || !queue.some((i) => isUnsynced(i) && !isFailed(i))) {
    return { synced: 0, interrupted: false };
  }
  const support = await detectSupport();
  const { full } = support;
  if (isBrowserOffline()) {
    return { synced: 0, interrupted: true };
  }
  let ids = { ...(await readState([])).meta.ids };
  const done: SyncItem[] = [];

  const result = await drainQueue(queue, {
    wait,
    now,
    offline: isBrowserOffline,
    respectBackoff: !force,
    jitter: Math.random,
    repeatable: (item) => repeatable(item, support),
    allowed: (item) => readPosSession()?.user.id === user.id && (item.actor_id === user.id || user.role === "admin"),
    send: async (item) => {
      const sent = await sendOperation(item, ids, full);
      if (sent.ids) {
        ids = { ...ids, ...sent.ids };
        const learned = sent.ids;
        await mutateState((state) => {
          state.meta = { ...state.meta, ids: Object.fromEntries(Object.entries({ ...state.meta.ids, ...learned }).slice(-KEEP_IDS)) };
          for (const table of MIRRORED_TABLES) {
            state.tables[table] = new Map([...state.tables[table].values()].map((row) => {
              const next = remapIds(row, learned);
              return [next.id, next];
            }));
          }
        });
      }
      return sent.outcome;
    },
    save: async (item) => {
      if (item.status === "synced") {
        done.push(item);
      }
      await mutateState((state) => {
        state.queue = state.queue.map((i) => (i.id === item.id ? item : i));
      });
    },
  });

  if (done.length > 0) {
    const tables = touchedTables(done);
    invalidateMirror(tables);
    await refreshMirror(tables);
    await mutateState((state) => {
      const old = new Set(state.queue.filter((i) => !isUnsynced(i)).slice(0, -KEEP_SYNCED).map((i) => i.id));
      state.queue = state.queue.filter((i) => !old.has(i.id));
    });
    announce(done);
  }
  if (result.interrupted) {
    void scheduleBackgroundSync();
  }
  return result;
}

let flushing: Promise<void> | null = null;
let again = false;
let forced = false;

async function exclusive(run: () => Promise<void>): Promise<void> {
  if (!navigator.locks) {
    return run();
  }
  let granted = false;
  try {
    await navigator.locks.request(LOCK, () => {
      granted = true;
      return run();
    });
  } catch (error) {
    if (granted) {
      throw error;
    }
    console.warn("sync lock unavailable", error);
    await run();
  }
}

/** Sends queued operations in order. Only one tab sends at a time. `force` skips the backoff. */
export function flushQueue(options?: { force?: boolean }): Promise<void> {
  if (!localStoreAvailable() || isBrowserOffline()) {
    return Promise.resolve();
  }
  forced ||= options?.force === true;
  if (flushing) {
    again = true;
    return flushing;
  }
  const run = async () => {
    do {
      again = false;
      const force = forced;
      forced = false;
      const { interrupted } = await flushOnce(force);
      if (interrupted && !forced) {
        break;
      }
    } while (again && !isBrowserOffline());
  };
  flushing = exclusive(run)
    .then(() => undefined)
    .catch((error: unknown) => console.error("flushing the sync queue failed", error))
    .finally(() => {
      flushing = null;
      forced = false;
    });
  return flushing;
}

function wentOffline(): Promise<void> {
  return new Promise((resolve) => {
    const stop = subscribeConnectivity(() => {
      if (isBrowserOffline()) {
        stop();
        resolve();
      }
    });
    setTimeout(stop, WAIT_MS);
  });
}

export type Submitted = { error: string | null; item: SyncItem | null };

type Build = (id: string, at: string, state: LocalState) => Operation;

/** Without local storage, databases that accept writes only through functions are called directly. */
async function sendDirectly(build: Build, actorId: string, id: string): Promise<Submitted | null> {
  if (isBrowserOffline() || !(await probeSupport())?.full) {
    return null;
  }
  const at = now();
  const empty: LocalState = { tables: emptyTables(), queue: [], meta: { owner: null, pulled_at: null, seq: 0, columns: {}, ids: {} } };
  const operation = prepared(build(id, at, empty), empty, false);
  const item = withSyncKeys({ ...operation, id, seq: 0, label: "", actor_id: actorId, status: "syncing", attempts: 1, error: null, created_at: at, creates: [], refs: [], effects: [] } as SyncItem);
  const { outcome } = await sendOperation(item, {}, true);
  if (outcome.status !== "synced") {
    return { error: outcome.error, item: null };
  }
  const done = { ...item, status: "synced", result: outcome.result ?? null } as SyncItem;
  announce([done]);
  return { error: null, item: done };
}

function queued(operation: Operation, plan: ReturnType<typeof planOperation>, id: string, seq: number, actorId: string, at: string): SyncItem {
  return withSyncKeys({ ...operation, ...plan, id, seq, actor_id: actorId, status: "pending", attempts: 0, error: null, created_at: at } as SyncItem);
}

function afterEnqueue(): void {
  void requestPersistentStorage();
  void scheduleBackgroundSync();
}

/** Keeps a self-contained operation in the backup copies while the main store is unusable. */
async function stash(build: Build, user: NonNullable<ReturnType<typeof readPosSession>>["user"], id: string): Promise<Submitted | null> {
  const saved = await readBackupQueue();
  const state: LocalState = { tables: emptyTables(), queue: saved.items, meta: { owner: null, pulled_at: null, columns: {}, ...saved.meta } };
  claimMirror(state, user.id);
  const existing = saved.items.find((item) => item.id === id);
  if (existing) {
    return { error: null, item: existing };
  }
  const at = now();
  try {
    const operation = prepared(build(id, at, state), state, true);
    const plan = planOperation(state.tables, operation, { id, actor: user, now: at, newId });
    const item = queued(operation, plan, id, saved.meta.seq + 1, user.id, at);
    if (!(await stashOperation(item))) {
      return null;
    }
    afterEnqueue();
    return { error: null, item };
  } catch (error) {
    if (error instanceof OperationRejected) {
      return { error: error.message, item: null };
    }
    console.error("saving operation to backup storage failed", error);
    return null;
  }
}

/**
 * Applies an operation locally and queues it. When online, waits briefly for
 * the database so a rejection reaches the caller. Returns null when no local
 * copy is available and the caller should use the database directly.
 */
export async function submitOperation(build: Build, options?: { id?: string; standalone?: boolean; ownFallback?: boolean }): Promise<Submitted | null> {
  const user = readPosSession()?.user;
  if (!user) {
    return null;
  }
  const id = options?.id ?? newId();
  if (!(await ensureMirror())) {
    if (isBrowserOffline() && options?.standalone && !localStoreAvailable()) {
      return stash(build, user, id);
    }
    if (!isBrowserOffline() || !localStoreAvailable()) {
      return sendDirectly(build, user.id, id);
    }
    // Operations that need no earlier records can still wait in the queue.
    if (!options?.standalone) {
      return options?.ownFallback ? null : { error: NO_LOCAL_COPY, item: null };
    }
    try {
      await mutateState((state) => {
        claimMirror(state, user.id);
        state.meta = { ...state.meta, local_only: true };
      });
    } catch (error) {
      console.error("preparing local storage failed", error);
      return (await stash(build, user, id)) ?? { error: "تعذر حفظ العملية على هذا الجهاز. تحقق من مساحة التخزين.", item: null };
    }
  }
  const at = now();
  let item: SyncItem;
  let fresh: SyncItem | null = null;
  try {
    item = await mutateState((state) => {
      fresh = null;
      claimMirror(state, user.id);
      const existing = state.queue.find((i) => i.id === id);
      if (existing && isFailed(existing) && !existing.uncertain) {
        // Submitting the same operation again retries it.
        const again: SyncItem = { ...existing, status: "pending", error: null, next_retry_at: null };
        state.queue = state.queue.map((i) => (i.id === id ? again : i));
        return again;
      }
      if (existing) {
        return existing;
      }
      const built = build(id, at, state);
      // A screen opened before a sync may still hold a local id.
      const operation = prepared(built, state, true);
      const plan = planOperation(state.tables, operation, { id, actor: user, now: at, newId });
      const seq = Math.max(state.meta.seq, state.queue.at(-1)?.seq ?? 0) + 1;
      state.meta = { ...state.meta, seq };
      const next = queued(operation, plan, id, seq, user.id, at);
      state.queue.push(next);
      fresh = next;
      return next;
    });
  } catch (error) {
    if (error instanceof OperationRejected) {
      return { error: error.message, item: null };
    }
    console.error("saving operation locally failed", error);
    const unsaved = fresh as SyncItem | null;
    if (unsaved && (await stashOperation(unsaved))) {
      afterEnqueue();
      return { error: null, item: unsaved };
    }
    return { error: "تعذر حفظ العملية على هذا الجهاز. تحقق من مساحة التخزين.", item: null };
  }
  void requestPersistentStorage();

  if (!isBrowserOffline()) {
    await Promise.race([flushQueue({ force: true }), wait(WAIT_MS), wentOffline()]);
    const settled = await mutateState((state) => {
      const current = state.queue.find((i) => i.id === id) ?? item;
      const group = withDependents(state.queue, id);
      // Rejected on its first send while the caller waits; the form keeps the input.
      if (fresh && isFailed(current) && !current.uncertain && !current.retry_count && group.length === 1) {
        drop(state, group);
        return { current, dropped: true };
      }
      return { current, dropped: false };
    }).catch((error: unknown) => {
      console.warn("reading the saved operation failed", error);
      return { current: item, dropped: false };
    });
    if (settled.dropped) {
      invalidateMirror(touchedTables([item]));
      return { error: settled.current.error ?? "رفضت قاعدة البيانات هذه العملية.", item: null };
    }
    item = settled.current;
  }
  if (isUnsynced(item)) {
    void scheduleBackgroundSync();
    announce([item]);
  }
  return { error: null, item };
}

export async function retryOperation(id: string): Promise<void> {
  await mutateState((state) => {
    state.queue = state.queue.map((i) => (i.id === id && isFailed(i) ? { ...i, status: "pending", error: null, uncertain: false, next_retry_at: null } : i));
  });
  if (isBrowserOffline()) {
    await pingSupabaseReachability();
  }
  await flushQueue({ force: true });
}

/** Removes a failed operation and those built on it, undoing their local effect. */
export async function discardOperation(id: string): Promise<void> {
  const dropped = await mutateState((state) => {
    const group = withDependents(state.queue, id);
    if (!group[0] || !isFailed(group[0])) {
      return [];
    }
    drop(state, group);
    return group;
  });
  invalidateMirror(MIRRORED_TABLES);
  announce(dropped);
  await flushQueue();
}
