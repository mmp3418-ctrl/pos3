import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { instanceKey, instanceScoped } from "@/lib/instance";
import { physicalStore } from "@/lib/offline-db";
import { BACKOFF_BASE_MS, BACKOFF_MAX_MS, backoffDelay, isBackingOff, nextRetry } from "@/lib/offline/durable/backoff";
import { askPersistence, detectPlatform, persistenceHint, persistenceLabel, storagePersistenceStatus } from "@/lib/offline/durable/persistence";
import { makeEnvelope, newest, nextRev, parseEnvelope, readReplicas, writeReplicas, type Replica } from "@/lib/offline/durable/replicas";
import { buildSnapshot, compactSnapshot, parseSnapshot, parseSyncItem, recoverable, withSyncKeys } from "@/lib/offline/durable/snapshot";
import { TransferError, buildTransfer, mergeTransfer, parseTransfer } from "@/lib/offline/durable/transfer";
import { normalizeRow } from "@/lib/offline/normalize";
import { planOperation, type Operation, type SyncItem } from "@/lib/offline/operations";
import { drainQueue, type DrainHandlers, type Outcome } from "@/lib/offline/queue";
import { isTransient } from "@/lib/offline/remote";
import { confirmsWrite, isDuplicateAnswer } from "@/lib/offline/rpc-contracts";
import { sendOperation } from "@/lib/offline/sender";
import type { LocalState } from "@/lib/offline/store";
import { emptyTables } from "@/lib/offline/tables";
import { newSettingsSync, parseLocalSettings } from "@/lib/settings/local-store";
import { writeRemoteSettings } from "@/lib/settings/remote-write";

const NOW = "2026-12-30T10:00:00.000Z";
const admin = { id: "u1", role: "admin" as const, username: "admin" };
const cashier = { id: "u2", role: "cashier" as const, username: "ali" };
let counter = 0;
const newId = () => `id-${String(++counter).padStart(8, "0")}`;
console.warn = () => undefined;
console.error = () => undefined;

function state(owner = "u1"): LocalState {
  const tables = emptyTables();
  tables.products.set("p1", normalizeRow("products", { id: "p1", name: "شاي", barcode: "111", sale_price: 10, cost_price: 6, stock_qty: 5 }));
  tables.shifts.set("s1", normalizeRow("shifts", { id: "s1", cashier_id: "u1", status: "open", opening_cash: 100, opened_at: NOW }));
  return { tables, queue: [], meta: { owner, pulled_at: NOW, seq: 0, columns: {}, ids: {}, keyed: true, full: true } };
}

function add(local: LocalState, operation: Operation, id = newId(), actor = "u1"): SyncItem {
  const plan = planOperation(local.tables, operation, { id, actor: admin, now: NOW, newId });
  local.meta.seq += 1;
  const item = withSyncKeys({ ...operation, ...plan, id, seq: local.meta.seq, actor_id: actor, status: "pending", attempts: 0, error: null, created_at: NOW } as SyncItem);
  local.queue.push(item);
  return item;
}
const sale = (id: string): Operation => ({
  kind: "sale_complete",
  payload: { id, shift_id: "s1", customer_id: null, discount: "0", paid_amount: "10", payment_method: "cash", items: [{ product_id: "p1", qty: 1, unit_price: "10" }], store_snapshot: null, created_at: NOW },
});
const expense = (id: string): Operation => ({ kind: "expense_create", payload: { id, shift_id: "s1", category: "نقل", amount: "3", notes: null, created_at: NOW } });

function handlers(outcome: Outcome | (() => Promise<Outcome>), saved: SyncItem[], extra: Partial<DrainHandlers> = {}): DrainHandlers {
  return {
    send: typeof outcome === "function" ? outcome : async () => outcome,
    save: async (item) => void saved.push(item),
    allowed: () => true,
    repeatable: () => true,
    wait: async () => undefined,
    now: () => NOW,
    ...extra,
  };
}

test("object stores carry the instance key", () => {
  assert.equal(physicalStore("sync_queue"), `${instanceKey}:sync_queue`);
  assert.equal(physicalStore("sync_queue"), instanceScoped("sync_queue"));
});

test("backoff grows, is capped and ignores a clock moved back", () => {
  assert.equal(backoffDelay(0), 0);
  assert.equal(backoffDelay(-3), 0);
  assert.equal(backoffDelay(1), BACKOFF_BASE_MS);
  assert.equal(backoffDelay(3), BACKOFF_BASE_MS * 4);
  assert.equal(backoffDelay(1000), BACKOFF_MAX_MS);
  assert.ok(backoffDelay(1, 1) < BACKOFF_BASE_MS);
  const at = Date.parse(NOW);
  const retry = nextRetry({ retry_count: 1 }, NOW);
  assert.equal(retry.retry_count, 2);
  assert.ok(isBackingOff(retry, at + 1000));
  assert.ok(!isBackingOff(retry, at + 10_000));
  assert.ok(!isBackingOff(retry, at - BACKOFF_MAX_MS * 2));
  assert.ok(!isBackingOff({ next_retry_at: "bad" }, at));
  assert.equal(nextRetry({}, "").next_retry_at, null);
});

test("temporary failures keep the item pending and count retries", async () => {
  const item = add(state(), sale("sale-0001"), "sale-0001");
  assert.equal(item.idempotency_key, "sale-0001");
  assert.equal(item.client_sync_id, "sale-0001");
  const saved: SyncItem[] = [];
  await drainQueue([item], handlers({ status: "retry", error: "net" }, saved));
  const kept = saved.at(-1)!;
  assert.deepEqual([kept.status, kept.retry_count, kept.next_retry_at], ["pending", 1, "2026-12-30T10:00:05.000Z"]);

  const held: SyncItem[] = [];
  assert.deepEqual(await drainQueue([kept], handlers({ status: "synced" }, held, { respectBackoff: true })), { synced: 0, interrupted: true });
  assert.equal(held.length, 0);
  await drainQueue([kept], handlers({ status: "synced" }, held));
  assert.deepEqual([held.at(-1)!.status, held.at(-1)!.next_retry_at], ["synced", null]);

  const thrown: SyncItem[] = [];
  await drainQueue([item], handlers(async () => { throw new Error("boom"); }, thrown));
  assert.equal(thrown.at(-1)!.status, "pending");

  for (const status of [0, 408, 429, 500, 502, 503, 504]) assert.ok(isTransient({ data: null, status, error: { message: "x" } }));
  assert.ok(isTransient({ data: null, status: -1, error: { message: "TypeError: The network connection was lost." } }));
});

test("only a confirmed or duplicate answer settles an operation", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_test";
  let reply: { status: number; body: unknown } = { status: 200, body: null };
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/rpc/")) {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify([{ id: "exp-00001" }]), { status: 200, headers: { "content-type": "application/json" } });
  };
  const item = { ...add(state(), expense("exp-00001"), "exp-00001"), attempts: 1 };
  const send = async (status: number, body: unknown) => {
    reply = { status, body };
    return (await sendOperation(item, {}, true)).outcome.status;
  };
  assert.equal(await send(200, { id: "exp-00001" }), "synced");
  assert.equal(bodies[0].p_key, "exp-00001");
  assert.equal((bodies[0].p_payload as Record<string, unknown>).idempotency_key, "exp-00001");
  assert.equal(await send(200, { duplicate: true }), "synced");
  assert.equal(await send(200, null), "retry");
  assert.equal(await send(503, { message: "down" }), "retry");
  assert.equal(await send(404, { code: "PGRST202", message: "missing" }), "retry");
  assert.equal(await send(409, { code: "23505", message: "duplicate key" }), "synced");
  assert.equal(await send(400, { code: "P0001", message: "مرفوض" }), "failed");
  assert.ok(!confirmsWrite([]) && !confirmsWrite(null) && confirmsWrite({}));
  assert.ok(isDuplicateAnswer([{ duplicate: true }]) && !isDuplicateAnswer({ duplicate: false }));
});

function memoryReplica(name: Replica["name"], broken = false): Replica & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const check = () => { if (broken) throw new Error("evicted"); };
  return {
    name, data,
    read: async (s) => (check(), data.get(s) ?? null),
    write: async (s, raw) => (check(), void data.set(s, raw)),
    clear: async () => data.clear(),
  };
}

test("losing one store does not lose pending work", async () => {
  const local = state();
  const a = add(local, sale("sale-0001"), "sale-0001");
  const b = add(local, expense("exp-00001"), "exp-00001");
  const stores = [memoryReplica("idb"), memoryReplica("opfs"), memoryReplica("cache", true)];
  const snapshot = buildSnapshot(local.queue, local.meta, []);
  assert.deepEqual(await writeReplicas(makeEnvelope("queue", 10, snapshot), undefined, stores), ["idb", "opfs"]);
  await writeReplicas(makeEnvelope("queue", 5, buildSnapshot([], local.meta, [])), undefined, stores);
  stores[0].data.clear();
  const copies = (await readReplicas("queue", stores)).flatMap(({ copy }) => (copy ? [{ rev: copy.rev, data: parseSnapshot(copy.data) }] : []));
  assert.equal(copies.length, 1);

  const lost = recoverable({ queue: [], mark: { rev: 0, retired: [] } }, copies);
  assert.deepEqual(lost.items.map((i) => i.id), [a.id, b.id]);
  assert.equal(lost.meta?.full, true);
  assert.equal(recoverable({ queue: [], mark: { rev: 10, retired: [] } }, copies).items.length, 0);
  const later = { rev: 11, data: buildSnapshot([b], local.meta, [a.id]) };
  assert.deepEqual(recoverable({ queue: [], mark: { rev: 0, retired: [] } }, [...copies, later]).items.map((i) => i.id), [b.id]);
  assert.ok(compactSnapshot(snapshot).items.every((i) => i.effects.every((e) => e.table !== "stock_movements")));

  assert.equal(parseEnvelope("{broken", "queue"), null);
  assert.equal(parseEnvelope(JSON.stringify({ ...makeEnvelope("queue", 1, {}), instance: "other" }), "queue"), null);
  assert.equal(newest([null]), null);
  assert.ok(nextRev(Date.now() + 1000) > Date.now() + 500);
  assert.deepEqual(parseSnapshot({ items: [null, 3, {}] }).items, []);
});

test("persistence is requested and described in Arabic", async () => {
  const calls: string[] = [];
  const api = { persist: async () => (calls.push("persist"), true), persisted: async () => (calls.push("persisted"), true) };
  assert.deepEqual(await askPersistence(api), { supported: true, persisted: true });
  assert.deepEqual(calls, ["persist", "persisted"]);
  assert.deepEqual(await askPersistence(undefined), { supported: false, persisted: false });
  assert.deepEqual(await askPersistence({ persist: async () => { throw new Error("no"); }, persisted: async () => false }), { supported: true, persisted: false });
  assert.equal(persistenceLabel({ persisted: true }), "محمي ضد الحذف التلقائي");
  assert.equal(persistenceLabel({ persisted: false }), "تخزين مؤقت حسب المتصفح");
  assert.equal(storagePersistenceStatus({ supported: true, persisted: true }), "persisted");
  assert.equal(storagePersistenceStatus({ supported: true, persisted: false }), "best-effort");
  assert.equal(storagePersistenceStatus({ supported: false, persisted: false }), "unsupported");
  assert.equal(detectPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) CriOS/120 Mobile Safari/604.1"), "ios");
  assert.equal(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1", 5), "ios");
  assert.equal(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17 Safari/605.1"), "safari");
  assert.equal(detectPlatform("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36"), "other");
  assert.match(persistenceHint({ supported: true, persisted: false, platform: "ios", installed: false }), /الشاشة الرئيسية/);
});

function transferOf(local: LocalState, actor: typeof admin | typeof cashier = admin) {
  return buildTransfer({ actor, queue: local.queue, meta: local.meta, tables: local.tables, sales: [], carts: [], settings: { settings: { store_name: "محل" }, pending: { store_name: "محل", id: "x" }, key: "settings-key" }, now: NOW });
}

test("exported operations import once on another device", () => {
  const source = state();
  add(source, sale("sale-0001"), "sale-0001");
  add(source, expense("exp-00001"), "exp-00001", "u2");
  const file = parseTransfer(JSON.stringify(transferOf(source)));
  assert.deepEqual(file.store_settings?.pending, { store_name: "محل" });

  const target = state();
  add(target, expense("exp-00009"), "exp-00009");
  assert.deepEqual(mergeTransfer(target, file, admin, () => true), { added: 2, duplicates: 0, forbidden: 0, review: 0 });
  assert.deepEqual(target.queue.map((i) => i.seq), [1, 2, 3]);
  assert.equal(target.queue[1].attempts, 1);
  assert.equal(target.tables.products.get("p1")?.stock_qty, source.tables.products.get("p1")?.stock_qty);
  assert.equal(mergeTransfer(target, file, admin, () => true).duplicates, 2);

  const blank: LocalState = { tables: emptyTables(), queue: [], meta: { owner: "u1", pulled_at: null, seq: 0, columns: {}, ids: {} } };
  assert.equal(mergeTransfer(blank, file, admin, () => false).review, 2);
  assert.equal(blank.meta.local_only, true);
  assert.equal(blank.tables.products.get("p1")?.stock_qty, source.tables.products.get("p1")?.stock_qty);

  assert.equal(mergeTransfer(state("u2"), file, cashier, () => true).forbidden, 1);
  const own = transferOf(source, cashier);
  assert.deepEqual(own.sync_queue.map((i) => i.id), ["exp-00001"]);
  assert.equal(own.store_settings, null);
  assert.equal(own.local_state.tables.products, undefined);
});

test("invalid backup files are refused", () => {
  const source = state();
  const item = add(source, sale("sale-0001"), "sale-0001");
  const good = transferOf(source);
  const refuse = (value: unknown) => assert.throws(() => parseTransfer(typeof value === "string" ? value : JSON.stringify(value)), TransferError);
  refuse("");
  refuse("[]");
  refuse({ ...good, format: "x" });
  refuse({ ...good, version: 9 });
  refuse({ ...good, instance: "other" });
  refuse({ ...good, sync_queue: [{ ...item, kind: "drop_all" }] });
  refuse({ ...good, sync_queue: [{ ...item, effects: [{ table: "users", id: "1" }] }] });
  refuse({ ...good, sync_queue: [{ ...item, payload: { ...item.payload, items: [] } }] });
  refuse({ ...good, offline_sales: [{}] });
  assert.equal(parseSyncItem({ ...item, kind: "toString" }), null);
  const polluted = parseTransfer(JSON.stringify(good).replace('"ids":{}', '"ids":{"__proto__":"x"}'));
  assert.deepEqual(polluted.local_state.meta.ids, {});
  assert.equal(parseTransfer(JSON.stringify(transferOf(state()))).sync_queue.length, 0);
});

test("pending settings keep their delivery state and send their key", async () => {
  const sync = { ...newSettingsSync("settings-key"), retry_count: 2 };
  const record = { settings: {}, pending: { phone: "1" }, pending_db_sync: true, updated_at: NOW, sync, rev: 7 };
  assert.deepEqual(parseLocalSettings(record)?.sync, sync);
  assert.equal(parseLocalSettings(record)?.rev, 7);
  assert.equal(parseLocalSettings({ ...record, pending: {} })?.sync, undefined);
  const sent: Array<Record<string, unknown>> = [];
  await writeRemoteSettings({
    read: async () => ({ id: "default", setup_tracked: true, setup_completed: true, phone: "0" }),
    sync: async (payload) => (sent.push(payload), { ok: true }),
    update: async () => ({ ok: true }),
  }, { phone: "1" }, { key: "settings-key" });
  assert.equal(sent[0].idempotency_key, "settings-key");
});

test("the service worker asks an open page to flush and retries when work remains", async () => {
  const handlersMap = new Map<string, (event: unknown) => void>();
  let done = true;
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), {
    URL, MessageChannel, setTimeout, clearTimeout, console: { warn() {} },
    self: {
      location: { href: "https://pos.example/sw.js?instance=shop", origin: "https://pos.example" },
      navigator: {},
      clients: { matchAll: async () => [{ postMessage: (_: unknown, [port]: MessagePort[]) => { port.postMessage({ accepted: true }); port.postMessage({ done }); } }] },
      addEventListener: (type: string, handler: (event: unknown) => void) => handlersMap.set(type, handler),
    },
  });
  const fire = async (type: string, tag: string) => {
    let work: Promise<unknown> | undefined;
    handlersMap.get(type)!({ tag, waitUntil: (w: Promise<unknown>) => (work = w) });
    await work;
    return work !== undefined;
  };
  assert.equal(await fire("sync", "other:manzuma-flush"), false);
  assert.equal(await fire("sync", "shop:manzuma-flush"), true);
  done = false;
  await assert.rejects(fire("sync", "shop:manzuma-flush"));
  assert.equal(await fire("periodicsync", "shop:manzuma-flush-periodic"), true);
});
