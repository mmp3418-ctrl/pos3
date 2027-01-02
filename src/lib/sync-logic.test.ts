import assert from "node:assert/strict";
import test from "node:test";

import {
  coalesceOutbox,
  dueOutboxHead,
  isDedupedData,
  isMissingFunction,
  isMissingRelation,
  isRetryableSyncError,
  rpcFailureMessage,
  isRpcAcked,
  mergeByKey,
  mergeOutboxStores,
  nextBackoffMs,
  pickRemoteOrCache,
  syncFailureText,
  type OutboxItem,
} from "./sync-logic.ts";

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
  assert.equal(
    isMissingRelation("Could not find the function public.cafe_create_sale(p_cashier) in the schema cache"),
    false,
  );
  assert.equal(
    isMissingFunction("Could not find the function public.cafe_create_sale(p_cashier) in the schema cache"),
    true,
  );
  assert.equal(rpcFailureMessage({ ok: false, error: "اسم المنتج مطلوب" }), "اسم المنتج مطلوب");
  assert.equal(rpcFailureMessage({ ok: true }), null);
  const cached = [{ id: "local" }];
  const kept = pickRemoteOrCache({ rows: [], missing: true }, cached, (row) => row as { id: string });
  assert.deepEqual(kept, cached);
});

test("successful empty remote replaces a populated cache", () => {
  const cached = [{ id: "latte" }];
  const kept = pickRemoteOrCache({ rows: [], missing: false }, cached, (row) => row as { id: string });
  assert.deepEqual(kept, []);
});

test("sync failure text keeps the server reason", () => {
  assert.equal(syncFailureText("offline", false), "لا يوجد اتصال. حُفظت العملية في قائمة الانتظار.");
  assert.equal(syncFailureText("اسم المنتج مطلوب"), "تعذرت المزامنة: اسم المنتج مطلوب");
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

test("hydration merges localStorage and IndexedDB outbox without dropping keys", () => {
  const local = [op({ op_key: "sale-1", type: "sale", entity_id: "sale-1", created_at: "2027-01-02T08:00:00.000Z" })];
  const idb = [
    op({ op_key: "sale-1", type: "sale", entity_id: "sale-1", attempts: 2, created_at: "2027-01-02T08:00:00.000Z" }),
    op({ op_key: "sale-2", type: "sale", entity_id: "sale-2", created_at: "2027-01-02T08:01:00.000Z" }),
  ];
  const merged = mergeOutboxStores(local, idb);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]?.op_key, "sale-1");
  assert.equal(merged[0]?.attempts, 2);
  assert.equal(merged[1]?.op_key, "sale-2");
});

test("empty localStorage outbox does not wipe IndexedDB pending sales", () => {
  const idb = [op({ op_key: "kept", type: "sale", entity_id: "kept" })];
  const merged = mergeOutboxStores([], idb);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.op_key, "kept");
});

test("rpc ack treats duplicate and deduped payloads as synced", () => {
  assert.equal(isDedupedData({ deduped: true }), true);
  assert.equal(isRpcAcked({ ok: true, data: null, error: null }), true);
  assert.equal(isRpcAcked({ ok: false, data: { deduped: true }, error: "duplicate" }), true);
  assert.equal(isRpcAcked({ ok: false, data: null, error: "23505 duplicate key" }), true);
  assert.equal(isRpcAcked({ ok: false, data: null, error: "validation" }), false);
  assert.equal(isRetryableSyncError("offline"), true);
  assert.equal(isRetryableSyncError("timeout"), true);
  assert.equal(isRetryableSyncError("validation"), false);
});
