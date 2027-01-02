import { readPosSession } from "@/lib/auth/pos-session";
import { isBrowserOffline } from "@/lib/offline/connectivity";
import { remapIds, remapItem } from "@/lib/offline/ids";
import { deriveRefunds, normalizeRow } from "@/lib/offline/normalize";
import type { SyncItem } from "@/lib/offline/operations";
import { isUnsynced, rebase, recordedRoot, rootTable } from "@/lib/offline/queue";
import { deadline, isMissingTable, isTransient, observe, type RemoteResponse } from "@/lib/offline/remote";
import { localStoreAvailable, mutateState, readState, type LocalState, type MirrorMeta } from "@/lib/offline/store";
import { MIRRORED_TABLES, emptyTables, type MirroredTable, type Row } from "@/lib/offline/tables";
import { explodeReturnItems, explodeSaleItems } from "@/lib/pos3/rows";
import { createSyncClient } from "@/lib/supabase/client";
import { subscribeSync } from "@/lib/sync/bus";
import { tableToDomains } from "@/lib/sync/domains";

const PAGE = 1000;
const FRESH_MS = 30_000;
const BATCH_MS = 15;

type Limit = { max: number; order?: string };
const LIMITS: Partial<Record<MirroredTable, Limit>> = {
  shifts: { max: 500, order: "opened_at" },
  sales: { max: 2000, order: "created_at" },
  sale_items: { max: 10_000 },
  sale_refunds: { max: 2000, order: "created_at" },
  sale_refund_items: { max: 5000 },
  payments: { max: 3000, order: "created_at" },
  expenses: { max: 2000, order: "created_at" },
  stock_movements: { max: 1000, order: "created_at" },
  purchases: { max: 1000, order: "created_at" },
};

const CHILDREN: Partial<Record<MirroredTable, { parent: MirroredTable; key: string }>> = {
  sale_items: { parent: "sales", key: "sale_id" },
  sale_refund_items: { parent: "sale_refunds", key: "refund_id" },
};
const PARENTS_PER_REQUEST = 100;

const pulledAt = new Map<MirroredTable, number>();
const inflight = new Map<MirroredTable, Promise<boolean>>();
/** Tables changed while a pull of them was already reading. */
const outdated = new Set<MirroredTable>();
let batch: { tables: Set<MirroredTable>; done: Promise<boolean> } | null = null;
let watching = false;

export function invalidateMirror(tables: readonly MirroredTable[] = MIRRORED_TABLES): void {
  for (const table of tables) {
    pulledAt.delete(table);
    if (inflight.has(table) && !batch?.tables.has(table)) {
      outdated.add(table);
    }
  }
}

function watchChanges(): void {
  if (watching) {
    return;
  }
  watching = true;
  subscribeSync((domains) => {
    invalidateMirror(
      domains.includes("all") ? MIRRORED_TABLES : MIRRORED_TABLES.filter((t) => tableToDomains(t).some((d) => domains.includes(d))),
    );
  });
}

class PullError extends Error {
  readonly transient: boolean;
  constructor(message: string, transient = true) {
    super(message);
    this.transient = transient;
  }
}

const pullError = (table: string, response: RemoteResponse) =>
  new PullError(`${table}: ${response.error?.code || response.error?.message}`, isTransient(response));

// Without these the local copy cannot run the point of sale.
const CORE_TABLES: readonly MirroredTable[] = ["products", "shifts", "sales"];

async function fetchTable(table: MirroredTable): Promise<Row[] | null> {
  const { max, order } = LIMITS[table] ?? { max: 5000 };
  const rows: Row[] = [];
  while (rows.length < max) {
    const size = Math.min(PAGE, max - rows.length);
    let query = createSyncClient().from(table).select("*");
    if (order) {
      query = query.order(order, { ascending: false });
    }
    const response = observe((await query.order("id").range(rows.length, rows.length + size - 1).abortSignal(deadline())) as RemoteResponse<Row[]>);
    if (response.error) {
      if (isMissingTable(response)) {
        return null;
      }
      throw pullError(table, response);
    }
    const page = response.data ?? [];
    rows.push(...page);
    if (page.length < size) {
      break;
    }
  }
  return rows;
}

/** Lines of the given parents, newest parents first, up to the table's limit. */
async function fetchChildren(table: MirroredTable, key: string, parents: string[]): Promise<Row[]> {
  const max = LIMITS[table]?.max ?? 5000;
  const rows: Row[] = [];
  for (let start = 0; start < parents.length && rows.length < max; start += PARENTS_PER_REQUEST) {
    const ids = parents.slice(start, start + PARENTS_PER_REQUEST);
    for (let offset = 0; ; offset += PAGE) {
      const response = observe((await createSyncClient().from(table).select("*").in(key, ids).order("id").range(offset, offset + PAGE - 1).abortSignal(deadline())) as RemoteResponse<Row[]>);
      if (response.error) {
        throw pullError(table, response);
      }
      const page = response.data ?? [];
      rows.push(...page);
      if (page.length < PAGE) {
        break;
      }
    }
  }
  return rows;
}

/** Whether the local copy of a table stopped at its limit. */
export async function isTruncated(tables: readonly MirroredTable[]): Promise<boolean> {
  const { meta, queue } = await readState([]);
  return !queue.some(isUnsynced) && tables.some((t) => meta.truncated?.includes(t));
}

/** Attaches identities frozen by migration 018 to their records. */
async function attachSnapshots(fresh: Partial<Record<MirroredTable, Row[]>>): Promise<void> {
  const targets = ([["sale", "sales"], ["refund", "sale_refunds"], ["payment", "payments"]] as const).filter(
    ([, table]) => fresh[table]?.some((row) => !row.store_snapshot),
  );
  if (targets.length === 0) {
    return;
  }
  const response = (await createSyncClient()
    .from("document_store_snapshots")
    .select("document_type, document_key, store_snapshot")
    .in("document_type", targets.map(([type]) => type))
    .order("created_at", { ascending: false })
    .limit(PAGE)
    .abortSignal(deadline())) as RemoteResponse<Array<{ document_type: string; document_key: string; store_snapshot: unknown }>>;
  if (response.error) {
    if (!isMissingTable(response) && !isTransient(response)) {
      console.warn("document snapshots unavailable", response.error.code);
    }
    return;
  }
  const byKey = new Map((response.data ?? []).map((s) => [`${s.document_type}.${s.document_key}`, s.store_snapshot]));
  for (const [type, table] of targets) {
    for (const row of fresh[table] ?? []) {
      row.store_snapshot ??= byKey.get(`${type}.${row.id}`) ?? null;
    }
  }
}

export { remapIds, remapItem };

/**
 * Operations sent earlier whose result the database already holds although
 * their confirmation has not arrived. Their root row is looked up when its
 * table is not part of this read.
 */
async function recordedOperations(items: SyncItem[], fresh: Partial<Record<MirroredTable, Row[]>>): Promise<Set<string>> {
  const recorded = new Set<string>();
  const missing = new Map<MirroredTable, SyncItem[]>();
  for (const item of items) {
    const table = rootTable(item);
    if (!table || fresh[table] || (isUnsynced(item) && item.attempts === 0)) {
      continue;
    }
    if (item.effects.some((e) => fresh[e.table])) {
      missing.set(table, [...(missing.get(table) ?? []), item]);
    }
  }
  for (const [table, group] of missing) {
    const ids = group.slice(0, PARENTS_PER_REQUEST).flatMap((item) => item.effects.filter((e) => e.table === table && e.insert).map((e) => e.id));
    if (ids.length === 0) {
      continue;
    }
    const response = observe((await createSyncClient().from(table).select("*").in("id", ids).abortSignal(deadline())) as RemoteResponse<Row[]>);
    if (response.error) {
      if (isTransient(response)) {
        throw new PullError(`${table}: ${response.error.code || response.error.message}`);
      }
      continue;
    }
    for (const item of group) {
      if (recordedRoot(item, response.data ?? [])) {
        recorded.add(item.id);
      }
    }
  }
  return recorded;
}

/** Drops another account's copy. Unsynced operations stay queued for their author. */
export function claimMirror(state: LocalState, owner: string): void {
  if (state.meta.owner === owner) {
    return;
  }
  const tables = emptyTables();
  rebase(tables, Object.fromEntries(MIRRORED_TABLES.map((t) => [t, []])), state.queue.filter((i) => isUnsynced(i) && i.actor_id === owner), new Set());
  state.tables = tables;
  state.queue = state.queue.filter(isUnsynced);
  state.meta = { ...state.meta, owner, pulled_at: null, local_only: false, read_at: {} };
}

async function pull(requested: MirroredTable[]): Promise<boolean> {
  const owner = readPosSession()?.user.id;
  if (!owner || !localStoreAvailable()) {
    return false;
  }
  try {
    const startedAt = Date.now();
    const before = await readState([]);
    const confirmed = new Set(before.queue.filter((i) => !isUnsynced(i)).map((i) => i.id));
    const tables = new Set(requested);
    const derived = before.meta.columns.sale_refunds === null;
    if (derived && [...tables].some((t) => t.startsWith("sale"))) {
      ["sales", "sale_items", "sale_refunds", "sale_refund_items"].forEach((t) => tables.add(t as MirroredTable));
    }

    const fresh: Partial<Record<MirroredTable, Row[]>> = {};
    const columns: MirrorMeta["columns"] = {};
    const truncated = new Map<MirroredTable, boolean>();
    const skipped: MirroredTable[] = [];
    const load = (list: MirroredTable[]) =>
      Promise.all(
        list.map(async (table) => {
          let rows: Row[] | null;
          try {
            rows = await fetchTable(table);
          } catch (error) {
            // One table the database refuses must not keep the rest offline.
            if (error instanceof PullError && !error.transient && !CORE_TABLES.includes(table)) {
              console.warn("table skipped", error.message);
              skipped.push(table);
              return;
            }
            throw error;
          }
          truncated.set(table, (rows?.length ?? 0) >= (LIMITS[table]?.max ?? 5000));
          fresh[table] = (rows ?? []).map((row) => normalizeRow(table, row));
          if (rows === null) {
            columns[table] = null;
          } else if (rows.length > 0) {
            columns[table] = Object.keys(rows[0]);
          } else if (before.meta.columns[table] === null) {
            columns[table] = [];
          }
        }),
      );
    await load([...tables]);
    if (Object.keys(fresh).length === 0) {
      return false;
    }
    if (columns.sale_refunds === null) {
      await load((["sales", "sale_items"] as MirroredTable[]).filter((t) => !fresh[t]));
    }
    for (const [table, child] of Object.entries(CHILDREN) as Array<[MirroredTable, { parent: MirroredTable; key: string }]>) {
      if (!truncated.get(table)) {
        continue;
      }
      // An arbitrary slice of lines would leave recent documents empty.
      if (!fresh[child.parent]) {
        await load([child.parent]);
      }
      const lines = await fetchChildren(table, child.key, (fresh[child.parent] ?? []).map((row) => row.id));
      fresh[table] = lines.map((row) => normalizeRow(table, row));
    }
    if (fresh.sales && (columns.sale_items === null || !(fresh.sale_items && fresh.sale_items.length > 0))) {
      const embedded = explodeSaleItems(fresh.sales);
      if (embedded.length > 0 || columns.sale_items === null) {
        fresh.sale_items = embedded;
      }
    }
    if (fresh.sale_refunds && (columns.sale_refund_items === null || !(fresh.sale_refund_items && fresh.sale_refund_items.length > 0))) {
      const exploded = explodeReturnItems(fresh.sale_refunds);
      fresh.sale_refunds = exploded.refunds;
      if (exploded.refundItems.length > 0 || columns.sale_refund_items === null) {
        fresh.sale_refund_items = exploded.refundItems;
      }
    }
    if (columns.sale_refunds === null) {
      const built = deriveRefunds(fresh.sales ?? [], fresh.sale_items ?? []);
      fresh.sale_refunds = built.refunds;
      fresh.sale_refund_items = built.refundItems;
    }
    await attachSnapshots(fresh);
    const unconfirmed = before.queue.filter((i) => !confirmed.has(i.id)).map((i) => remapItem(i, before.meta.ids));
    const recorded = await recordedOperations(unconfirmed, fresh);
    if (readPosSession()?.user.id !== owner) {
      return false;
    }

    await mutateState((state) => {
      claimMirror(state, owner);
      const admin = readPosSession()?.user.role === "admin";
      const mine = state.queue.filter((i) => admin || i.actor_id === owner).map((i) => remapItem(i, state.meta.ids));
      const readAt = { ...state.meta.read_at };
      const current = { ...fresh };
      for (const table of Object.keys(current) as MirroredTable[]) {
        // Another tab has already stored a later read of this table.
        const stored = readAt[table] ?? 0;
        if (stored > startedAt && stored <= Date.now()) {
          delete current[table];
        } else {
          readAt[table] = startedAt;
        }
      }
      rebase(state.tables, current, mine, confirmed, recorded);
      const capped = MIRRORED_TABLES.filter((t) => truncated.get(t) ?? state.meta.truncated?.includes(t));
      state.meta = { ...state.meta, pulled_at: new Date().toISOString(), local_only: false, columns: { ...state.meta.columns, ...columns }, truncated: capped, read_at: readAt };
    });
    for (const table of [...(Object.keys(fresh) as MirroredTable[]), ...skipped]) {
      if (!outdated.has(table)) {
        pulledAt.set(table, Date.now());
      }
    }
    return true;
  } catch (error) {
    console.warn("refreshing local data failed", error instanceof Error ? error.message : error);
    return false;
  }
}

/** Refreshes stale tables from the database. Requests made together share one run. */
export function refreshMirror(tables: readonly MirroredTable[]): Promise<boolean> {
  watchChanges();
  const waits = new Set<Promise<boolean>>();
  for (const table of tables) {
    const running = inflight.get(table);
    if (running) {
      waits.add(running.then((ok) => (ok && !pulledAt.has(table) ? refreshMirror([table]) : ok)));
      continue;
    }
    if (Date.now() - (pulledAt.get(table) ?? 0) < FRESH_MS) {
      continue;
    }
    if (!batch) {
      const current = { tables: new Set<MirroredTable>(), done: Promise.resolve(false) };
      current.done = new Promise((resolve) => setTimeout(resolve, BATCH_MS))
        .then(() => {
          batch = null;
          return pull([...current.tables]);
        })
        .finally(() =>
          current.tables.forEach((t) => {
            inflight.delete(t);
            outdated.delete(t);
          }),
        );
      batch = current;
    }
    batch.tables.add(table);
    inflight.set(table, batch.done);
    waits.add(batch.done);
  }
  return Promise.all(waits).then((results) => results.every(Boolean));
}

export async function pullAllTables(): Promise<boolean> {
  invalidateMirror();
  return refreshMirror(MIRRORED_TABLES);
}

/** Makes sure the local copy belongs to the signed-in account. False when there is none to use. */
export async function ensureMirror(): Promise<boolean> {
  const owner = readPosSession()?.user.id;
  if (!owner || !localStoreAvailable()) {
    return false;
  }
  try {
    let { meta } = await readState([]);
    if (meta.owner !== owner) {
      invalidateMirror();
      meta = await mutateState((state) => {
        claimMirror(state, owner);
        return state.meta;
      });
    }
    if (meta.pulled_at) {
      return true;
    }
    if (!isBrowserOffline() && (await refreshMirror(MIRRORED_TABLES))) {
      return true;
    }
    return meta.local_only === true;
  } catch (error) {
    console.warn("local data unavailable", error);
    return false;
  }
}

/** Whether a copy of the database is already on this device. Never touches the network. */
export async function hasMirror(): Promise<boolean> {
  const owner = readPosSession()?.user.id;
  if (!owner || !localStoreAvailable()) {
    return false;
  }
  try {
    const { meta } = await readState([]);
    return meta.owner === owner && Boolean(meta.pulled_at || meta.local_only);
  } catch (error) {
    console.warn("local data unavailable", error);
    return false;
  }
}
