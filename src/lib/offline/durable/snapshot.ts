import type { Effect } from "@/lib/offline/effects";
import { OPERATION_MUTATION, type OperationKind, type SyncItem, type SyncStatus } from "@/lib/offline/operations";
import { inOrder, isUnsynced } from "@/lib/offline/queue";
import type { MirrorMeta } from "@/lib/offline/store";
import { isMirroredTable, type Row } from "@/lib/offline/tables";

type Fields = Record<string, unknown>;

export const KEEP_RETIRED = 1000;
const STATUSES: SyncStatus[] = ["pending", "syncing", "synced", "failed", "conflict"];
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const isFields = (value: unknown): value is Fields => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string");
const count = (value: unknown) => (Number.isInteger(value) && (value as number) > 0 ? (value as number) : 0);

/** JSON.parse that drops keys able to alter prototypes. */
export function parseSafeJson(raw: string): unknown {
  return JSON.parse(raw, (key, value: unknown) => (UNSAFE_KEYS.has(key) ? undefined : value));
}

/** Every operation carries the key the database deduplicates it by. */
export function withSyncKeys(item: SyncItem): SyncItem {
  if (item.idempotency_key && item.client_sync_id && typeof item.retry_count === "number") {
    return item;
  }
  const key = item.idempotency_key || item.id;
  return { ...item, idempotency_key: key, client_sync_id: item.client_sync_id || key, retry_count: count(item.retry_count) };
}

const REQUIRED: Record<OperationKind, string[]> = {
  product_create: ["id", "fields"],
  product_update: ["id", "fields"],
  category_create: ["id", "name"],
  category_rename: ["id", "name"],
  category_delete: ["id"],
  stock_adjust: ["product_id", "qty", "type"],
  shift_open: ["id", "user_id", "opening_cash"],
  shift_close: ["id", "client_sync_id", "closing_cash"],
  sale_complete: ["id", "shift_id", "items", "paid_amount", "payment_method"],
  sale_refund: ["sale_id", "items"],
  customer_create: ["id", "fields"],
  customer_update: ["id", "fields"],
  customer_payment: ["customer_id", "amount", "payment_method"],
  expense_create: ["id", "category", "amount"],
  supplier_create: ["id", "fields"],
  supplier_payment: ["supplier_id", "amount", "payment_method"],
  purchase_complete: ["items", "paid_amount", "payment_method"],
};

function validPayload(kind: OperationKind, payload: unknown): boolean {
  if (!isFields(payload)) {
    return false;
  }
  return REQUIRED[kind].every((key) => {
    const value = payload[key];
    if (key === "fields") return isFields(value);
    if (key === "items") return Array.isArray(value) && value.length > 0 && value.every(isFields);
    return isText(value) || (typeof value === "number" && Number.isFinite(value));
  });
}

export const isRow = (value: unknown): value is Row => isFields(value) && isText(value.id);

function isEffect(value: unknown): value is Effect {
  if (!isFields(value) || typeof value.table !== "string" || !isMirroredTable(value.table) || !isText(value.id)) {
    return false;
  }
  const optional = (key: string, check: (v: unknown) => boolean) => value[key] === undefined || check(value[key]);
  return (
    optional("insert", (v) => isRow(v) && v.id === value.id) &&
    optional("remove", (v) => isRow(v) && v.id === value.id) &&
    optional("set", isFields) &&
    optional("previous", isFields) &&
    optional("add", (v) => isFields(v) && Object.values(v).every((n) => Number.isSafeInteger(n)))
  );
}

/** A well-formed operation, or null. */
export function parseSyncItem(value: unknown): SyncItem | null {
  if (!isFields(value) || !isText(value.id) || value.id.length > 100 || !isText(value.actor_id) || !isText(value.created_at)) {
    return null;
  }
  const kind = value.kind as OperationKind;
  if (typeof kind !== "string" || !Object.hasOwn(OPERATION_MUTATION, kind) || !validPayload(kind, value.payload)) {
    return null;
  }
  if (!STATUSES.includes(value.status as SyncStatus) || !Number.isFinite(value.seq)) {
    return null;
  }
  if (!isTexts(value.creates) || !isTexts(value.refs) || !Array.isArray(value.effects) || !value.effects.every(isEffect)) {
    return null;
  }
  const key = isText(value.idempotency_key) && value.idempotency_key.length <= 100 ? value.idempotency_key : value.id;
  return {
    kind,
    payload: value.payload,
    id: value.id,
    idempotency_key: key,
    client_sync_id: isText(value.client_sync_id) && value.client_sync_id.length <= 100 ? value.client_sync_id : key,
    seq: value.seq,
    label: typeof value.label === "string" ? value.label.slice(0, 300) : kind,
    actor_id: value.actor_id,
    status: value.status,
    attempts: count(value.attempts),
    retry_count: count(value.retry_count),
    next_retry_at: isText(value.next_retry_at) ? value.next_retry_at : null,
    error: typeof value.error === "string" ? value.error.slice(0, 500) : null,
    created_at: value.created_at,
    creates: value.creates,
    refs: value.refs,
    effects: value.effects,
    ...(value.uncertain === true ? { uncertain: true } : {}),
  } as SyncItem;
}

export function parseIds(value: unknown): Record<string, string> {
  return isFields(value) ? (Object.fromEntries(Object.entries(value).filter(([k, v]) => !UNSAFE_KEYS.has(k) && isText(v))) as Record<string, string>) : {};
}

export type SavedMeta = Pick<MirrorMeta, "seq" | "ids" | "keyed" | "full" | "keyed_sales">;

export function savedMeta(meta: Partial<MirrorMeta> | Fields | null | undefined): SavedMeta {
  const m = (meta ?? {}) as Fields;
  return {
    seq: count(m.seq),
    ids: parseIds(m.ids),
    ...(typeof m.keyed === "boolean" ? { keyed: m.keyed } : {}),
    ...(typeof m.full === "boolean" ? { full: m.full } : {}),
    ...(typeof m.keyed_sales === "boolean" ? { keyed_sales: m.keyed_sales } : {}),
  };
}

/** Revision of the queue and the ids that left it on purpose. */
export type QueueMark = { rev: number; retired: string[] };

export type QueueSnapshot = { items: SyncItem[]; retired: string[]; meta: SavedMeta };

export function parseMark(value: unknown): QueueMark {
  return isFields(value) ? { rev: Number.isFinite(value.rev) ? (value.rev as number) : 0, retired: isTexts(value.retired) ? value.retired : [] } : { rev: 0, retired: [] };
}

export const retire = (retired: string[], ids: Iterable<string>): string[] => [...new Set([...retired, ...ids])].slice(-KEEP_RETIRED);

export function buildSnapshot(queue: SyncItem[], meta: MirrorMeta, retired: string[]): QueueSnapshot {
  return { items: queue.filter(isUnsynced).map(withSyncKeys), retired, meta: savedMeta(meta) };
}

/** A smaller copy for web storage: drops bookkeeping rows the database rebuilds. */
export function compactSnapshot(snapshot: QueueSnapshot): QueueSnapshot {
  return {
    ...snapshot,
    retired: snapshot.retired.slice(-200),
    items: snapshot.items.map((item) => ({ ...item, effects: item.effects.filter((effect) => effect.table !== "stock_movements") })),
  };
}

/** Copies this device wrote itself are trusted as long as the queue can process them. */
function ownItem(value: unknown): SyncItem | null {
  if (!isFields(value) || !isText(value.id) || !isFields(value.payload) || !Number.isFinite(value.seq)) {
    return null;
  }
  const list = <T,>(entry: unknown) => (Array.isArray(entry) ? (entry as T[]) : []);
  return withSyncKeys({
    ...value,
    status: STATUSES.includes(value.status as SyncStatus) ? value.status : "pending",
    creates: list<string>(value.creates),
    refs: list<string>(value.refs),
    effects: list<Effect>(value.effects).filter((effect) => isFields(effect) && isMirroredTable(effect.table)),
  } as unknown as SyncItem);
}

export function parseSnapshot(value: unknown): QueueSnapshot {
  const data = isFields(value) ? value : {};
  return {
    items: (Array.isArray(data.items) ? data.items : []).map(ownItem).filter((item): item is SyncItem => item !== null && isUnsynced(item)),
    retired: isTexts(data.retired) ? data.retired : [],
    meta: savedMeta(isFields(data.meta) ? data.meta : null),
  };
}

/**
 * Operations to put back after the main store lost them. Copies newer than
 * the main store contribute; nothing that left the queue on purpose returns.
 */
export function recoverable(
  primary: { queue: SyncItem[]; mark: QueueMark },
  copies: Array<{ rev: number; data: QueueSnapshot }>,
): { items: SyncItem[]; mark: QueueMark; meta: SavedMeta | null } {
  const newer = copies.filter((copy) => copy.rev > primary.mark.rev).sort((a, b) => b.rev - a.rev);
  if (newer.length === 0) {
    return { items: [], mark: primary.mark, meta: null };
  }
  const retired = retire(primary.mark.retired, [...newer].reverse().flatMap((copy) => copy.data.retired));
  const skip = new Set([...retired, ...primary.queue.map((item) => item.id)]);
  const items: SyncItem[] = [];
  for (const copy of newer) {
    for (const item of copy.data.items) {
      if (!skip.has(item.id)) {
        skip.add(item.id);
        items.push(item);
      }
    }
  }
  return { items: inOrder(items), mark: { rev: newer[0].rev, retired }, meta: newer[0].data.meta };
}
