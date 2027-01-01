import assert from "node:assert/strict";
import test from "node:test";

import { decimal, fixed, roundDiv } from "@/lib/offline/amounts";
import { revertEffect } from "@/lib/offline/effects";
import { LocalQuery } from "@/lib/offline/local-query";
import { deriveRefunds, normalizeRow } from "@/lib/offline/normalize";
import { OperationRejected, planOperation, type Operation, type SyncItem } from "@/lib/offline/operations";
import { countQueue, drainQueue, rebase, withDependents, type Outcome } from "@/lib/offline/queue";
import { emptyTables, type Row, type Tables } from "@/lib/offline/tables";

const admin = { id: "u1", role: "admin" as const };
const cashier = { id: "u1", role: "cashier" as const };
const NOW = "2026-12-30T10:00:00.000Z";
let counter = 0;
const newId = () => `id-${++counter}`;

function seed(): Tables {
  const tables = emptyTables();
  const put = (table: keyof Tables, row: Row) => tables[table].set(row.id, normalizeRow(table, row));
  put("products", { id: "p1", name: "شاي", barcode: "111", sale_price: 10, cost_price: 6, stock_qty: 5 });
  put("shifts", { id: "s1", cashier_id: "u1", status: "open", opening_cash: 100, opened_at: NOW });
  put("customers", { id: "c1", name: "علي", balance: 50 });
  return tables;
}

function run(tables: Tables, operation: Operation, actor: typeof admin | typeof cashier = admin, id = newId()): SyncItem {
  const plan = planOperation(tables, operation, { id, actor, now: NOW, newId });
  return { ...operation, ...plan, id, seq: ++counter, actor_id: actor.id, status: "pending", attempts: 0, error: null, created_at: NOW } as SyncItem;
}

const sale = (id: string, qty: number, paid: string, extra: Record<string, unknown> = {}): Operation => ({
  kind: "sale_complete",
  payload: { id, shift_id: "s1", customer_id: null, discount: "0", paid_amount: paid, payment_method: "cash", items: [{ product_id: "p1", qty, unit_price: "10" }], store_snapshot: { store_name: "متجر" }, created_at: NOW, ...extra },
});
const stock = (tables: Tables) => fixed(tables.products.get("p1")?.stock_qty);
const rejects = (fn: () => unknown) => assert.throws(fn, OperationRejected);

test("amounts round half away from zero", () => {
  assert.equal(roundDiv(5, 10), 1);
  assert.equal(roundDiv(-5, 10), -1);
  assert.equal(decimal(fixed("12.5")), "12.500");
});

test("a sale deducts stock and records items and movements", () => {
  const tables = seed();
  const item = run(tables, sale("sale1", 2, "18", { discount: "2" }), admin, "sale1");
  assert.equal(stock(tables), 3000);
  assert.equal(tables.sales.get("sale1")?.idempotency_key, "sale1");
  assert.equal(tables.sale_items.size, 1);
  assert.equal([...tables.stock_movements.values()][0].qty, "-2.000");
  [...item.effects].reverse().forEach((e) => revertEffect(tables, e));
  assert.equal(stock(tables), 5000);
  assert.equal(tables.sales.size, 0);
});

test("a sale may oversell into zero or negative stock", () => {
  const tables = seed();
  run(tables, sale("oversell", 6, "60"));
  assert.equal(stock(tables), -1000);
});

test("invalid sales are rejected", () => {
  rejects(() => run(seed(), sale("a", 0, "0")));
  rejects(() => run(seed(), sale("a", 1, "9")));
  rejects(() => run(seed(), sale("a", 1, "0", { discount: "11" })));
  rejects(() => run(seed(), sale("a", 1, "0", { items: [] })));
  rejects(() => run(seed(), sale("a", 1, "10", { payment_method: "credit" })));
  rejects(() => run(seed(), sale("a", 1, "8", { items: [{ product_id: "p1", qty: 1, unit_price: "8" }] }), cashier));
});

test("products keep their sync id and enforce unique barcodes and admin rights", () => {
  const tables = seed();
  const create = (barcode: string): Operation => ({ kind: "product_create", payload: { id: "p2", fields: { name: "قهوة", barcode, sale_price: "5" }, opening_stock: "3" } });
  rejects(() => run(tables, create("111")));
  rejects(() => run(tables, create("222"), cashier));
  run(tables, create("222"));
  assert.equal(tables.products.get("p2")?.client_sync_id, "p2");
  assert.equal(tables.stock_movements.size, 1);
});

test("shifts open once and close with expected cash", () => {
  const tables = seed();
  rejects(() => run(tables, { kind: "shift_open", payload: { id: "s2", user_id: "u1", opening_cash: "0", opened_at: NOW } }));
  run(tables, sale("sale1", 2, "20"));
  run(tables, { kind: "expense_create", payload: { id: "e1", shift_id: "s1", category: "نقل", amount: "5", notes: null, created_at: NOW } });
  const close: Operation = { kind: "shift_close", payload: { id: "s1", client_sync_id: "s1", user_id: "u1", opening_cash: "100", closing_cash: "110", closed_at: NOW, notes: null } };
  run(tables, close);
  assert.equal(tables.shifts.get("s1")?.expected_cash, "115.000");
  assert.equal(tables.shifts.get("s1")?.difference, "-5.000");
  rejects(() => run(tables, close));
  rejects(() => run(tables, sale("sale2", 1, "10")));
  run(tables, { kind: "shift_open", payload: { id: "s2", user_id: "u1", opening_cash: "0", opened_at: NOW } });
  assert.equal(tables.shifts.get("s2")?.client_sync_id, "s2");
});

test("refunds restore stock and cannot exceed what was sold", () => {
  const tables = seed();
  run(tables, sale("sale1", 3, "27", { discount: "3" }));
  const line = [...tables.sale_items.keys()][0];
  const refund = (qty: number): Operation => ({ kind: "sale_refund", payload: { sale_id: "sale1", items: [{ sale_item_id: line, qty }], notes: null } });
  run(tables, refund(1), admin, "r1");
  assert.equal(tables.sale_refunds.get("r1")?.total, "9.000");
  assert.equal(tables.sales.get("sale1")?.status, "partial_refund");
  rejects(() => run(tables, refund(3)));
  run(tables, refund(2), admin, "r2");
  assert.equal(tables.sale_refunds.get("r2")?.total, "18.000");
  assert.equal(tables.sales.get("sale1")?.status, "refunded");
  assert.equal(stock(tables), 5000);
  rejects(() => run(tables, refund(1)));
});

test("debt collection is bounded by the balance", () => {
  const tables = seed();
  const pay = (amount: string): Operation => ({ kind: "customer_payment", payload: { customer_id: "c1", amount, payment_method: "cash", note: null } });
  rejects(() => run(tables, pay("0")));
  rejects(() => run(tables, pay("50.001")));
  run(tables, pay("50"));
  assert.equal(fixed(tables.customers.get("c1")?.balance), 0);
});

function harness(items: SyncItem[], outcomes: Record<string, Outcome>) {
  const store = new Map(items.map((i) => [i.id, i]));
  const sent: string[] = [];
  const handlers = {
    send: async (i: SyncItem) => (sent.push(i.id), outcomes[i.id] ?? { status: "synced" as const }),
    save: async (i: SyncItem) => void store.set(i.id, i),
    allowed: () => true,
    wait: async () => undefined,
    now: () => NOW,
  };
  return { store, sent, handlers };
}

test("the queue drains oldest first and holds dependents of a failure", async () => {
  const tables = seed();
  const a = run(tables, { kind: "customer_create", payload: { id: "c2", fields: { name: "سارة" } } }, admin, "a");
  const b = run(tables, { kind: "customer_update", payload: { id: "c2", fields: { name: "سارة م" } } }, admin, "b");
  const c = run(tables, sale("c", 1, "10"), admin, "c");
  const h = harness([c, b, a], { a: { status: "failed", error: "x" } });
  assert.deepEqual(await drainQueue([c, b, a], h.handlers), { synced: 1, interrupted: false });
  assert.deepEqual(h.sent, ["a", "c"]);
  assert.deepEqual(countQueue([...h.store.values()]), { pending: 1, failed: 1 });
  assert.deepEqual(withDependents([a, b, c], "a").map((i) => i.id), ["a", "b"]);
});

test("a failed product edit does not block later sales or shifts", async () => {
  const tables = seed();
  const product = run(tables, { kind: "product_update", payload: { id: "p1", fields: { name: "شاي أخضر" } } }, admin, "p");
  const nextSale = run(tables, sale("s", 1, "10"), admin, "s");
  const close = run(tables, { kind: "shift_close", payload: { id: "s1", client_sync_id: "s1", user_id: "u1", opening_cash: "100", closing_cash: "110", closed_at: NOW, notes: null } }, admin, "z");
  const h = harness([product, nextSale, close], { p: { status: "failed", error: "x" } });
  assert.deepEqual(await drainQueue([product, nextSale, close], h.handlers), { synced: 2, interrupted: false });
  assert.deepEqual(h.sent, ["p", "s", "z"]);
});

test("a failed product create does not block a later sale or return", async () => {
  const tables = seed();
  const created = run(tables, { kind: "product_create", payload: { id: "p2", fields: { name: "قهوة", sale_price: "5" }, opening_stock: "0" } }, admin, "p");
  const nextSale = run(tables, sale("s", 1, "10"), admin, "s");
  const h = harness([created, nextSale], { p: { status: "failed", error: "x" } });
  assert.deepEqual(await drainQueue([created, nextSale], h.handlers), { synced: 1, interrupted: false });
  assert.deepEqual(h.sent, ["p", "s"]);
});

test("a product retry does not block a later sale", async () => {
  const tables = seed();
  const product = run(tables, { kind: "product_update", payload: { id: "p1", fields: { name: "شاي أخضر" } } }, admin, "p");
  const nextSale = run(tables, sale("s", 1, "10"), admin, "s");
  const h = harness([product, nextSale], { p: { status: "retry", error: "net" } });
  assert.equal((await drainQueue([product, nextSale], h.handlers)).interrupted, true);
  assert.deepEqual(h.sent, ["p", "p", "p", "s"]);
});

test("network failures retry three times, then stop the run", async () => {
  const tables = seed();
  const a = run(tables, sale("a", 1, "10"), admin, "a");
  const b = run(tables, sale("b", 1, "10"), admin, "b");
  const h = harness([a, b], { a: { status: "retry", error: "net" } });
  assert.equal((await drainQueue([a, b], h.handlers)).interrupted, true);
  assert.deepEqual(h.sent, ["a", "a", "a"]);
  assert.equal(h.store.get("a")?.status, "pending");

  const u = harness([a], { a: { status: "retry", error: "net", uncertain: true } });
  await drainQueue([a], u.handlers);
  assert.deepEqual(u.sent, ["a"]);
  assert.equal(u.store.get("a")?.status, "conflict");
});

test("fresh data keeps unsynced changes", () => {
  const tables = seed();
  const a = run(tables, sale("a", 1, "10"), admin, "a");
  const b = run(tables, sale("b", 2, "20"), admin, "b");
  rebase(tables, { products: [{ id: "p1", stock_qty: "9.000" }] }, [a, b], new Set(["a"]));
  assert.equal(stock(tables), 7000);
});

test("rows from the older layout are normalized", () => {
  assert.equal(normalizeRow("shifts", { id: "s", user_id: "u" }).cashier_id, "u");
  assert.equal(normalizeRow("payments", { id: "x", entity_type: "customer", entity_id: "c" }).customer_id, "c");
  const s = normalizeRow("sales", { id: "s", subtotal: 20, discount: 0, total: 20, paid_amount: 20, status: "partial_refund" });
  const i = normalizeRow("sale_items", { id: "i", sale_id: "s", product_id: "p", qty: 2, unit_price: 10, total: 20, refunded_qty: 1 });
  assert.equal(deriveRefunds([s], [i]).refunds[0].total, "10.000");
});

test("local queries filter, sort and limit", async () => {
  const rows = [
    { id: "1", n: "9.000", at: "2026-01-01T10:00:00+00:00" },
    { id: "2", n: "10.000", at: "2026-01-01T10:00:00.500Z" },
    { id: "3", n: "100.000", at: "2025-01-01T00:00:00Z" },
  ];
  const q = () => new LocalQuery(async () => rows, "t");
  assert.deepEqual((await q().select("id").order("n", { ascending: false }).limit(2)).data, [{ id: "3" }, { id: "2" }]);
  assert.deepEqual((await q().select("id").order("at", { ascending: false }).limit(1)).data, [{ id: "2" }]);
  assert.equal((await q().select("id", { count: "exact", head: true }).lte("n", 10)).count, 2);
  assert.equal((await q().select("*").eq("id", "9").maybeSingle()).data, null);
  assert.equal((await q().select("*").in("id", ["1", "2"]).maybeSingle()).error?.code, "PGRST116");
});
