import assert from "node:assert/strict";
import test from "node:test";

type SyncOpType =
  | "sale"
  | "product_upsert"
  | "product_delete"
  | "expense_upsert"
  | "expense_delete"
  | "settings"
  | "user_upsert";

type OutboxItem = {
  op_key: string;
  device_id: string;
  type: SyncOpType;
  entity_id: string;
  payload: unknown;
  created_at: string;
  attempts: number;
  last_error: string | null;
  next_retry_at: number;
};

const COALESCE_GROUPS: SyncOpType[][] = [
  ["product_upsert", "product_delete"],
  ["expense_upsert", "expense_delete"],
  ["settings"],
  ["user_upsert"],
];

function isMissingRelation(message: string): boolean {
  return /42P01|PGRST205|schema cache|does not exist|relation .* does not exist/i.test(message);
}

function nextBackoffMs(attempts: number): number {
  const steps = [1000, 2000, 4000, 8000, 16000, 30000, 60000];
  return steps[Math.min(Math.max(attempts, 0), steps.length - 1)];
}

function mergeByKey<T>(remote: T[], pending: T[], keyOf: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of remote) {
    const key = keyOf(item);
    if (key) map.set(key, item);
  }
  for (const item of pending) {
    const key = keyOf(item);
    if (key) map.set(key, item);
  }
  return [...map.values()];
}

function keepCacheIfRemoteEmpty<T>(remote: T[], cached: T[]): T[] {
  return remote.length === 0 && cached.length > 0 ? cached : remote;
}

function pickRemoteOrCache<T>(
  result: { rows: unknown[] | null; missing: boolean },
  cached: T[],
  mapRow: (row: unknown) => T | null,
): T[] {
  if (result.rows === null || result.missing) return cached;
  const remote = result.rows.map(mapRow).filter((row): row is T => Boolean(row));
  return keepCacheIfRemoteEmpty(remote, cached);
}

function coalesceOutbox(queue: OutboxItem[], incoming: OutboxItem): OutboxItem[] {
  const group = COALESCE_GROUPS.find((types) => types.includes(incoming.type));
  const next = group
    ? queue.filter((item) => !(group.includes(item.type) && item.entity_id === incoming.entity_id))
    : queue.filter((item) => item.op_key !== incoming.op_key);
  next.push(incoming);
  return next;
}

function dueOutboxHead(queue: OutboxItem[], now: number): OutboxItem | null {
  const head = queue[0];
  if (!head || head.next_retry_at > now) return null;
  return head;
}

function op(partial: Partial<OutboxItem> & Pick<OutboxItem, "op_key" | "type" | "entity_id">): OutboxItem {
  return {
    device_id: "dev",
    payload: {},
    created_at: "2027-01-02T00:00:00.000Z",
    attempts: 0,
    last_error: null,
    next_retry_at: 0,
    ...partial,
  };
}

test("pending outbox rows win over remote hydration", () => {
  const remote = [
    { id: "a", name: "remote" },
    { id: "b", name: "kept" },
  ];
  const pending = [{ id: "a", name: "local-edit" }];
  const merged = mergeByKey(remote, pending, (row) => row.id);
  assert.equal(merged.find((row) => row.id === "a")?.name, "local-edit");
  assert.equal(merged.find((row) => row.id === "b")?.name, "kept");
});

test("missing table 42P01 keeps the local cache", () => {
  assert.equal(isMissingRelation("42P01 relation cafe_sales does not exist"), true);
  const cached = [{ id: "local" }];
  const kept = pickRemoteOrCache({ rows: [], missing: true }, cached, (row) => row as { id: string });
  assert.deepEqual(kept, cached);
});

test("empty remote does not wipe a populated cache", () => {
  const cached = [{ id: "latte" }];
  const kept = pickRemoteOrCache({ rows: [], missing: false }, cached, (row) => row as { id: string });
  assert.deepEqual(kept, cached);
});

test("fifo outbox waits on the head during backoff", () => {
  const queue = [
    op({ op_key: "1", type: "sale", entity_id: "1", next_retry_at: 50 }),
    op({ op_key: "2", type: "sale", entity_id: "2", next_retry_at: 0 }),
  ];
  assert.equal(dueOutboxHead(queue, 10), null);
  assert.equal(dueOutboxHead(queue, 50)?.op_key, "1");
});

test("later product upsert replaces an earlier delete of the same id", () => {
  const first = op({ op_key: "d1", type: "product_delete", entity_id: "p1", payload: { id: "p1" } });
  const second = op({ op_key: "u1", type: "product_upsert", entity_id: "p1", payload: { id: "p1" } });
  const queue = coalesceOutbox(coalesceOutbox([], first), second);
  assert.equal(queue.length, 1);
  assert.equal(queue[0]?.type, "product_upsert");
});

test("backoff stays in whole milliseconds", () => {
  assert.equal(nextBackoffMs(0), 1000);
  assert.equal(nextBackoffMs(3), 8000);
  assert.equal(nextBackoffMs(99), 60000);
  for (const value of [0, 1, 2, 3, 4, 5, 6, 20]) {
    assert.equal(Number.isInteger(nextBackoffMs(value)), true);
  }
});
