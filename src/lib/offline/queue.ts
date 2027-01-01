import { isBackingOff, nextRetry } from "@/lib/offline/durable/backoff";
import { applyEffect } from "@/lib/offline/effects";
import type { SyncItem } from "@/lib/offline/operations";
import type { MirroredTable, Row, Tables } from "@/lib/offline/tables";

export const isUnsynced = (item: SyncItem) => item.status !== "synced";
export const isFailed = (item: SyncItem) => item.status === "failed" || item.status === "conflict";

export function inOrder(items: SyncItem[]): SyncItem[] {
  return [...items].sort((a, b) => a.seq - b.seq);
}

/** Records touched by an operation. */
function touched(item: SyncItem): string[] {
  return [...item.refs, ...item.effects.map((effect) => effect.id)];
}

const INDEPENDENT_KINDS = new Set<SyncItem["kind"]>([
  "sale_complete",
  "sale_refund",
  "customer_payment",
  "shift_open",
  "shift_close",
  "expense_create",
]);

/** Independent lanes may flush even when another entity failed. True dependents still wait. */
function isIndependent(item: SyncItem): boolean {
  return INDEPENDENT_KINDS.has(item.kind);
}

function laneOf(item: SyncItem): string {
  switch (item.kind) {
    case "product_create":
    case "product_update":
    case "stock_adjust":
      return "products";
    case "category_create":
    case "category_rename":
    case "category_delete":
      return "categories";
    case "sale_complete":
      return "sales";
    case "sale_refund":
      return "returns";
    case "customer_create":
    case "customer_update":
    case "customer_payment":
      return "debts";
    case "shift_open":
    case "shift_close":
      return "shifts";
    case "expense_create":
      return "expenses";
    case "supplier_create":
    case "supplier_payment":
      return "suppliers";
    case "purchase_complete":
      return "purchases";
    default:
      return "other";
  }
}

/** Records whose later operations must wait for this one. */
function guarded(item: SyncItem): string[] {
  // Only newly created records hold later work. A failed product edit must not freeze sales or shifts.
  return [...item.creates];
}

function needs(item: SyncItem): string[] {
  if (isIndependent(item)) {
    if (item.kind === "sale_complete") {
      return [item.payload.shift_id];
    }
    if (item.kind === "shift_close") {
      return [item.payload.id, item.payload.client_sync_id].filter((id): id is string => typeof id === "string" && id !== "");
    }
    if (item.kind === "sale_refund") {
      return [item.payload.sale_id];
    }
    if (item.kind === "customer_payment") {
      return [item.payload.customer_id];
    }
    return item.creates;
  }
  return touched(item);
}

export type Outcome =
  | { status: "synced"; result?: Record<string, unknown> | null }
  /** `final` ends this run without further attempts. */
  | { status: "retry"; error: string; uncertain?: boolean; final?: boolean }
  | { status: "failed" | "conflict"; error: string; uncertain?: boolean };

export type DrainHandlers = {
  send: (item: SyncItem) => Promise<Outcome>;
  save: (item: SyncItem) => Promise<void>;
  /** Whether a repeated send of this operation is safe. */
  repeatable?: (item: SyncItem) => boolean;
  /** True once the connection is gone and nothing more should be attempted. */
  offline?: () => boolean;
  /** Whether the signed-in account may send this operation. */
  allowed: (item: SyncItem) => boolean;
  wait: (ms: number) => Promise<void>;
  now: () => string;
  /** Stop at an operation whose backoff has not passed. */
  respectBackoff?: boolean;
  jitter?: () => number;
};

const MAX_ATTEMPTS = 3;

/**
 * Sends operations oldest first. A rejected create holds later operations that
 * need that new record. Independent sales and shifts keep flushing. A network
 * failure stops the whole run.
 */
export async function drainQueue(items: SyncItem[], handlers: DrainHandlers): Promise<{ synced: number; interrupted: boolean }> {
  const held = new Set<string>();
  const hold = (item: SyncItem) => guarded(item).forEach((id) => held.add(id));
  const retryLanes = new Set<string>();
  let synced = 0;
  let interrupted = false;

  for (const original of inOrder(items)) {
    if (!isUnsynced(original)) {
      continue;
    }
    const blockedByCreate = needs(original).some((id) => held.has(id));
    if (isFailed(original) || !handlers.allowed(original) || blockedByCreate || retryLanes.has(laneOf(original))) {
      hold(original);
      continue;
    }

    if (handlers.offline?.()) {
      return { synced, interrupted: true };
    }
    if (handlers.respectBackoff && isBackingOff(original, Date.parse(handlers.now()))) {
      if (isIndependent(original)) {
        interrupted = true;
        retryLanes.add(laneOf(original));
        continue;
      }
      return { synced, interrupted: true };
    }

    // Left mid-send by a closed tab.
    if (original.status === "syncing" && handlers.repeatable && !handlers.repeatable(original)) {
      await handlers.save({ ...original, status: "conflict", uncertain: true, error: "توقّف الإرسال في منتصفه وقد تكون العملية سُجّلت. راجع السجل قبل إعادة المحاولة." });
      hold(original);
      continue;
    }

    let item: SyncItem = { ...original, status: "syncing", error: null };
    await handlers.save(item);
    let outcome: Outcome = { status: "retry", error: "" };
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (attempt > 0) {
        await handlers.wait(400 * 2 ** (attempt - 1));
        if (handlers.offline?.()) {
          break;
        }
      }
      item = { ...item, attempts: item.attempts + 1 };
      try {
        outcome = await handlers.send(item);
      } catch (error) {
        console.error("sending a queued operation failed", item.kind, error);
        const safe = handlers.repeatable?.(item) ?? false;
        outcome = { status: "retry", error: "تعذر إكمال الإرسال. ستتم إعادة المحاولة تلقائيًا.", uncertain: !safe };
      }
      if (outcome.status !== "retry" || outcome.uncertain || outcome.final) {
        break;
      }
    }

    if (outcome.status === "synced") {
      synced += 1;
      await handlers.save({ ...item, status: "synced", error: null, uncertain: false, next_retry_at: null, synced_at: handlers.now(), result: outcome.result ?? null });
    } else if (outcome.status === "retry") {
      await handlers.save({
        ...item,
        ...nextRetry(item, handlers.now(), handlers.jitter?.() ?? 0),
        status: outcome.uncertain ? "conflict" : "pending",
        error: outcome.error,
        uncertain: outcome.uncertain === true,
      });
      interrupted = true;
      if (handlers.offline?.() || outcome.final || !isIndependent(original)) {
        return { synced, interrupted: true };
      }
      retryLanes.add(laneOf(original));
    } else {
      await handlers.save({ ...item, status: outcome.status, error: outcome.error, uncertain: outcome.uncertain === true, next_retry_at: null });
      hold(item);
    }
  }
  return { synced, interrupted };
}

// Operations the database records in one transaction, under a key it stores.
const ATOMIC_ROOT: Partial<Record<SyncItem["kind"], MirroredTable>> = {
  sale_complete: "sales",
  customer_payment: "payments",
  purchase_complete: "purchases",
  sale_refund: "sale_refunds",
};

export const rootTable = (item: SyncItem): MirroredTable | undefined => ATOMIC_ROOT[item.kind];

/** The database row an atomic operation produced, when `rows` already holds it. */
export function recordedRoot(item: SyncItem, rows: readonly Row[]): Row | undefined {
  const table = rootTable(item);
  const root = table && item.effects.find((e) => e.table === table && e.insert);
  if (!root) {
    return undefined;
  }
  const key = item.idempotency_key || item.id;
  return rows.find((row) => row.id === root.id || row.id === item.id || row.idempotency_key === key || row.client_sync_id === key);
}

/**
 * Replaces tables with database rows and reapplies operations the database
 * had not confirmed when those rows were read. `recorded` names operations
 * whose result the rows already contain.
 */
export function rebase(
  tables: Tables,
  fresh: Partial<Record<MirroredTable, Row[]>>,
  items: SyncItem[],
  confirmedBefore: ReadonlySet<string>,
  recorded: ReadonlySet<string> = new Set(),
): void {
  const names = Object.keys(fresh) as MirroredTable[];
  const applied = new Set(recorded);
  for (const item of items) {
    const table = rootTable(item);
    const rows = table ? fresh[table] : undefined;
    if (rows && !confirmedBefore.has(item.id) && recordedRoot(item, rows)) {
      applied.add(item.id);
    }
  }
  for (const name of names) {
    tables[name] = new Map((fresh[name] ?? []).map((row) => [row.id, row]));
  }
  for (const item of inOrder(items)) {
    if (confirmedBefore.has(item.id) || applied.has(item.id)) {
      continue;
    }
    for (const effect of item.effects) {
      if (names.includes(effect.table)) {
        applyEffect(tables, effect);
      }
    }
  }
}

/** The operation and every later unsynced one that depends on records it created. */
export function withDependents(items: SyncItem[], id: string): SyncItem[] {
  const ordered = inOrder(items).filter(isUnsynced);
  const root = ordered.find((item) => item.id === id);
  if (!root) {
    return [];
  }
  const created = new Set(root.creates);
  const chosen = [root];
  for (const item of ordered) {
    if (item.seq > root.seq && touched(item).some((ref) => created.has(ref))) {
      chosen.push(item);
      item.creates.forEach((ref) => created.add(ref));
    }
  }
  return chosen;
}

export function countQueue(items: SyncItem[]): { pending: number; failed: number } {
  const failed = items.filter(isFailed).length;
  return { pending: items.filter(isUnsynced).length - failed, failed };
}
