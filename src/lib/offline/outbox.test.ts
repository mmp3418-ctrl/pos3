import assert from "node:assert/strict";
import test from "node:test";

import { extraOutboxRecord, redactOutboxPayload, toOutboxRecord } from "./outbox";
import { POS_DB_NAME } from "@/lib/offline-db";
import { instanceKey } from "@/lib/instance";
import type { SyncItem } from "./operations";

test("the primary database name is scoped to this instance", () => {
  assert.equal(POS_DB_NAME, `${instanceKey}_pos_db`);
  assert.doesNotMatch(POS_DB_NAME, /pos1_demo/);
});

test("queued sales become deterministic outbox rows", () => {
  const item = {
    kind: "sale_complete",
    payload: { id: "sale-1", shift_id: "s1" },
    id: "sale-1",
    idempotency_key: "sale-1",
    seq: 1,
    label: "فاتورة",
    actor_id: "u1",
    status: "pending",
    attempts: 0,
    error: null,
    created_at: "2026-12-31T10:00:00.000Z",
    creates: [],
    refs: [],
    effects: [],
  } as SyncItem;
  assert.deepEqual(toOutboxRecord(item, "shop_aaaaaaaaaaaaaaaaaaaa"), {
    id: "sale-1",
    instance_id: "shop_aaaaaaaaaaaaaaaaaaaa",
    entity: "sales",
    op: "sale_complete",
    payload: { id: "sale-1", shift_id: "s1" },
    idempotency_key: "sale-1",
    status: "pending",
    attempts: 0,
    last_error: null,
    created_at: "2026-12-31T10:00:00.000Z",
  });
});

test("conflict rows are isolated as failed outbox records", () => {
  const item = {
    kind: "product_update",
    payload: { id: "p1" },
    id: "p1",
    seq: 2,
    label: "صنف",
    actor_id: "u1",
    status: "conflict",
    attempts: 1,
    error: "تعارض",
    created_at: "2026-12-31T10:00:00.000Z",
    creates: [],
    refs: [],
    effects: [],
  } as SyncItem;
  assert.equal(toOutboxRecord(item).status, "failed");
  assert.equal(toOutboxRecord(item).last_error, "تعارض");
});

test("user passwords are redacted from diagnostic payloads", () => {
  assert.equal(redactOutboxPayload({ username: "noura", password: "secret" }).password, "[redacted]");
  assert.equal(extraOutboxRecord({
    id: "u1",
    entity: "pos_users",
    op: "user_create",
    payload: { username: "noura" },
    idempotency_key: "u1",
  }).instance_id, instanceKey);
});
