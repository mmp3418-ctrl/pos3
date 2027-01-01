import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import { normalizePermissions } from "@/lib/auth/pos-user";
import type { AppDb } from "@/lib/data/db";
import { authenticatePosUser, createPosUser, listPosUsers } from "@/lib/data/pos-users";
import { fixed } from "@/lib/offline/amounts";
import { revertEffect } from "@/lib/offline/effects";
import { normalizeRow } from "@/lib/offline/normalize";
import { normalizeProductFields, planOperation, type Operation, type OperationPayloads, type SyncItem } from "@/lib/offline/operations";
import { drainQueue, rebase, recordedRoot, type Outcome } from "@/lib/offline/queue";
import { isTransient } from "@/lib/offline/remote";
import { compactShiftArgs, isBrokenFunction, rpcRejection, saleAnswer, salePayload, saleStatus, saleTotals, shiftAnswer } from "@/lib/offline/rpc-contracts";
import { hasAtomicSale, sendOperation } from "@/lib/offline/sender";
import { emptyTables, type Tables } from "@/lib/offline/tables";
import { createClient } from "@/lib/supabase/client";
import { serialRefresh } from "@/lib/sync/serial";
import { normalizeBarcodeInput } from "@/lib/utils";

type Fields = Record<string, unknown>;
type Reply = { status: number; body: unknown } | "offline";
type Handler = (args: Fields) => Reply | unknown;

const NOW = "2026-12-30T10:00:00.000Z";
const admin = { id: "u1", role: "admin" as const };
let counter = 0;
const newId = () => `id-${++counter}`;

// An in-memory stand-in for the database's REST interface.
let tables: Record<string, Fields[]> = {};
let functions: Record<string, { args: string[]; run: Handler }> = {};
let calls: Array<{ name: string; method: string; args: Fields }> = [];

class Failure {
  readonly reply: Reply;
  constructor(reply: Reply) {
    this.reply = reply;
  }
}
const fail = (code: string, message = "failed", status = 400) => new Failure({ status, body: { code, message } });
const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function matches(row: Fields, column: string, filter: string): boolean {
  const at = filter.indexOf(".");
  const [op, value] = [filter.slice(0, at), filter.slice(at + 1)];
  const held = String(row[column] ?? "");
  if (op === "eq") return held === value;
  if (op === "neq") return held !== value;
  if (op === "ilike") return held.toLowerCase() === value.replace(/\\(.)/g, "$1").toLowerCase();
  throw new Error(`unexpected filter ${filter}`);
}

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  const path = url.pathname.replace("/rest/v1/", "");
  const args = (typeof init?.body === "string" ? JSON.parse(init.body) : Object.fromEntries(url.searchParams)) as Fields;
  calls.push({ name: path, method, args });

  if (path.startsWith("rpc/")) {
    const fn = functions[path.slice(4)];
    if (!fn || !Object.keys(args).every((key) => fn.args.includes(key))) {
      return json(404, { code: "PGRST202", message: "Could not find the function" });
    }
    const answer = fn.run(args);
    if (answer instanceof Failure) {
      if (answer.reply === "offline") throw new TypeError("fetch failed");
      return json(answer.reply.status, answer.reply.body);
    }
    return json(200, answer);
  }

  const rows = (tables[path] ??= []);
  const filters = [...url.searchParams].filter(([key]) => !["select", "limit", "columns", "on_conflict"].includes(key));
  const columns = tables[`${path}:columns`]?.[0];
  const unknown = (keys: string[]) => (columns ? keys.find((key) => !(key in columns)) : undefined);
  const badFilter = unknown(filters.map(([key]) => key));
  if (badFilter) return json(400, { code: "42703", message: `column ${badFilter} does not exist` });
  const hit = rows.filter((row) => filters.every(([key, filter]) => matches(row, key, filter)));
  if (method === "GET") return json(200, hit);
  const badColumn = unknown(Object.keys(args));
  if (badColumn) return json(400, { code: "PGRST204", message: `Could not find the '${badColumn}' column of '${path}' in the schema cache` });
  if (method === "POST") {
    rows.push({ ...args });
    return json(201, [args]);
  }
  hit.forEach((row) => Object.assign(row, args));
  return json(200, hit);
};

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_test";
console.warn = () => undefined;

beforeEach(() => {
  tables = {};
  functions = {};
  calls = [];
});

function seed(): Tables {
  const local = emptyTables();
  local.products.set("p1", normalizeRow("products", { id: "p1", name: "شاي", barcode: "AB1", sku: "T1", sale_price: 10, cost_price: 6, stock_qty: 5 }));
  local.shifts.set("s1", normalizeRow("shifts", { id: "s1", cashier_id: "u1", status: "open", opening_cash: 0, opened_at: NOW }));
  return local;
}

function run(local: Tables, operation: Operation, id = newId()): SyncItem {
  const plan = planOperation(local, operation, { id, actor: admin, now: NOW, newId });
  return { ...operation, ...plan, id, seq: ++counter, actor_id: "u1", status: "pending", attempts: 1, error: null, created_at: NOW } as SyncItem;
}

const sale = (id: string, extra: Partial<OperationPayloads["sale_complete"]> = {}): OperationPayloads["sale_complete"] => ({
  id, shift_id: "s1", customer_id: null, discount: "2", paid_amount: "18", payment_method: "cash",
  items: [{ product_id: "p1", qty: 2, unit_price: "10" }], store_snapshot: null, created_at: NOW, ...extra,
});
const saleItem = (id: string, attempts = 1) => ({ ...run(seed(), { kind: "sale_complete", payload: sale(id) }, id), attempts });
const send = async (item: SyncItem) => (await sendOperation(item, {})).outcome;

test("users are created, signed in and listed with their permissions", async () => {
  const users: Fields[] = [];
  functions.create_pos_user = {
    args: ["p_full_name", "p_password", "p_permissions", "p_role", "p_username"],
    run: (a) => {
      users.push({ id: "u2", username: a.p_username, full_name: a.p_full_name, role: a.p_role, permissions: a.p_permissions, is_active: true });
      return { ok: true, id: "u2" };
    },
  };
  functions.verify_pos_login = {
    args: ["p_username", "p_password"],
    run: (a) => (a.p_password === "1234" ? { ok: true, user: users[0] } : { ok: false, error: "invalid_credentials" }),
  };
  functions.authenticate_pos_user = {
    args: ["p_username", "p_password"],
    run: (a) => (a.p_password === "1234" ? { ok: true, ...users[0] } : { ok: false, error: "invalid_login" }),
  };
  functions.list_pos_users = { args: [], run: () => users };
  const db = createClient() as unknown as AppDb;

  const permissions = normalizePermissions({ expenses: false }, "cashier");
  const created = await createPosUser(db, { username: " Ali ", password: "1234", fullName: "علي محمد", role: "cashier", permissions });
  assert.deepEqual(created, { ok: true, id: "u2" });
  assert.deepEqual(Object.keys(calls[0].args).sort(), ["p_full_name", "p_password", "p_permissions", "p_role", "p_username"]);
  assert.equal(calls[0].args.p_username, "ali");

  assert.equal((await authenticatePosUser(db, "ali", "0000")).ok, false);
  const session = await authenticatePosUser(db, "ali", "1234");
  assert.ok(session.ok);
  assert.equal(session.session.user.permissions.expenses, false);
  assert.equal(calls.some((call) => call.name === "rpc/authenticate_pos_user"), true);
  const listed = await listPosUsers(db);
  assert.ok(listed.ok);
  assert.deepEqual(listed.users[0].permissions, permissions);
});

test("failures reported inside an answer are recognized", () => {
  assert.equal(rpcRejection({ ok: true, error: "ignored" }, "x"), null);
  assert.equal(rpcRejection({ sale_id: "1", status: "paid" }, "x"), null);
  assert.equal(rpcRejection(null, "x"), null);
  assert.equal(rpcRejection(false, "x"), "x");
  assert.equal(rpcRejection([{ success: false }], "x"), "x");
  assert.equal(rpcRejection({ ok: false, error: "insufficient_stock" }, "x"), "المخزون غير كافٍ لإتمام العملية.");
  assert.equal(rpcRejection({ status: "error", message: "الوردية مغلقة" }, "x"), "الوردية مغلقة");
  assert.equal(rpcRejection({ error: "something odd" }, "x"), "x");
  assert.ok(isBrokenFunction({ code: "42703" }));
  assert.ok(!isBrokenFunction({ code: "P0001" }));
});

test("the sale payload carries its key and exact totals", () => {
  const items = [{ product_id: "a", qty: 0.5, unit_price: "0.333" }, { product_id: "a", qty: 1, unit_price: "0.333" }, { product_id: "b", qty: 3, unit_price: "0.1" }];
  const totals = saleTotals({ items, discount: "0.1" });
  assert.equal(totals.items.length, 2);
  assert.deepEqual([totals.subtotal, totals.discount, totals.total], ["0.800", "0.100", "0.700"]);
  assert.equal(saleTotals({ items: [], discount: "0" }).total, "0.000");
  const payload = salePayload("key-1", sale("key-1"), "u1");
  assert.equal(payload.idempotency_key, "key-1");
  assert.equal(payload.client_sync_id, "key-1");
  assert.equal(payload.total, payload.paid_amount);
  assert.equal(payload.cashier_id, "u1");
  assert.ok(!("cashier_id" in salePayload("key-1", sale("key-1"), null)));
});

test("sale and shift answers are read in every shape", () => {
  for (const answer of [{ sale_id: "1" }, { id: "1" }, [{ sale_id: "1" }], { ok: true, sale: { id: "1" } }, "1"]) {
    assert.equal(saleAnswer(answer).id, "1");
  }
  assert.equal(saleAnswer({ ok: true }).id, null);
  assert.equal(shiftAnswer({ ok: true, shift_id: "s" }), "s");
  assert.equal(shiftAnswer({ shift: { id: "s" } }), "s");
  assert.equal(shiftAnswer(null), null);
  assert.equal(saleStatus("completed"), "paid");
  assert.equal(saleStatus("refunded"), "refunded");
  assert.equal(compactShiftArgs({ clientSyncId: "k", owner: "u1", status: "open", openingCash: "5" }).p_closing_cash, null);
});

function atomicSales() {
  tables.products = [{ id: "p1", stock_qty: 5 }];
  tables.sales = [];
  functions.create_sale_atomic = {
    args: ["p_payload"],
    run: (a) => {
      const p = a.p_payload as Fields;
      if (!p.idempotency_key) return fail("P0001", "مفتاح المزامنة غير صالح");
      const known = tables.sales.find((row) => row.idempotency_key === p.idempotency_key);
      if (known) return { ...known, sale_id: known.id, ok: true, duplicate: true };
      const product = tables.products[0];
      const qty = Number((p.items as Fields[])[0].qty);
      if (Number(product.stock_qty) < qty) return { ok: false, error: "insufficient_stock" };
      product.stock_qty = Number(product.stock_qty) - qty;
      const row = { id: "db-1", idempotency_key: p.idempotency_key, invoice_number: "INV-1", subtotal: 20, discount: 2, total: 18, paid_amount: 18, remaining_amount: 0, status: "paid", payment_method: "cash" };
      tables.sales.push(row);
      return { ...row, sale_id: row.id, ok: true, duplicate: false };
    },
  };
}

test("a repeated checkout records one sale and deducts stock once", async () => {
  atomicSales();
  assert.equal(await hasAtomicSale(), true);
  assert.equal(calls[0].method, "GET");
  const first = await sendOperation(saleItem("key-1"), {});
  assert.equal(first.outcome.status, "synced");
  assert.deepEqual(first.ids, { "key-1": "db-1" });
  assert.equal((await send(saleItem("key-1"))).status, "synced");
  calls = [];
  assert.equal((await send(saleItem("key-1", 2))).status, "synced");
  assert.ok(!calls.some((call) => call.name === "rpc/create_sale_atomic"));
  assert.equal(tables.sales.length, 1);
  assert.equal(tables.products[0].stock_qty, 3);

  assert.equal((await send(saleItem("key-2"))).status, "synced");
  const oversold = await send(saleItem("key-3"));
  assert.equal(oversold.status === "synced" || oversold.status === "failed", true);
});

test("checkout retries after a lost connection and falls back from a broken function", async () => {
  atomicSales();
  functions.create_sale_atomic.run = () => new Failure("offline");
  const lost = await send(saleItem("key-1"));
  assert.equal(lost.status, "retry");
  assert.ok(!("uncertain" in lost && lost.uncertain));
  functions.create_sale_atomic.run = () => fail("28000", "expired");
  assert.equal(((await send(saleItem("key-1"))) as { final?: boolean }).final, true);

  functions.create_sale_atomic.run = () => fail("42703", 'column "client_sync_id" does not exist');
  assert.equal(await hasAtomicSale(), false);
  assert.deepEqual(await send(saleItem("key-1")), { status: "failed", error: "هذه العملية غير متاحة في قاعدة البيانات. يلزم تحديث قاعدة البيانات." });
  functions.complete_sale_instant_keyed = {
    args: ["p_shift_id", "p_discount", "p_payment_method", "p_items", "p_customer_id", "p_idempotency_key"],
    run: () => ({ sale_id: "old", invoice_number: 7, total: 18, paid_amount: 18, status: "paid" }),
  };
  const fallback = await send(saleItem("key-1"));
  assert.equal(fallback.status === "synced" && fallback.result?.invoice_number, "7");
  delete functions.create_sale_atomic;
  assert.equal(await hasAtomicSale(), false);
});

function compactShifts(rows: Fields[]) {
  tables.shifts = rows;
  tables["shifts:columns"] = [{ id: 1, client_sync_id: 1, opened_by: 1, status: 1, opening_cash: 1, closing_cash: 1, opened_at: 1, closed_at: 1, notes: 1 }];
  functions.upsert_shift_sync = {
    args: ["p_client_sync_id", "p_closing_cash", "p_notes", "p_opened_by", "p_opening_cash", "p_status"],
    run: (a) => {
      const known = rows.find((row) => row.client_sync_id === a.p_client_sync_id);
      if (known) {
        Object.assign(known, { status: a.p_status, closing_cash: a.p_closing_cash });
        return { ok: true, shift_id: known.id };
      }
      const open = rows.find((row) => row.status === "open");
      if (open) return { ok: true, shift_id: open.id, already_open: true };
      rows.push({ id: "db-s", client_sync_id: a.p_client_sync_id, opened_by: a.p_opened_by, status: "open", opening_cash: a.p_opening_cash });
      return { ok: true, shift_id: "db-s" };
    },
  };
}

const openShift = (id: string) => run(emptyTables(), { kind: "shift_open", payload: { id, user_id: "u1", opening_cash: "50", opened_at: NOW } }, id);
const closeShift = (id: string, key: string) => {
  const local = emptyTables();
  local.shifts.set(id, normalizeRow("shifts", { id, opened_by: "u1", status: "open", opening_cash: 50, opened_at: NOW }));
  return run(local, { kind: "shift_close", payload: { id, client_sync_id: key, user_id: "u1", opening_cash: "50", closing_cash: "60", closed_at: NOW, notes: null } });
};

test("shifts open once and close through the compact upsert_shift_sync", async () => {
  compactShifts([]);
  assert.deepEqual((await sendOperation(openShift("k1"), {})).ids, { k1: "db-s" });
  assert.deepEqual((await sendOperation(openShift("k1"), {})).ids, { k1: "db-s" });
  assert.equal(tables.shifts.length, 1);
  assert.equal((await send(closeShift("db-s", "other-key"))).status, "synced");
  assert.equal(tables.shifts.length, 1);
  assert.equal(tables.shifts[0].status, "closed");
  assert.equal(fixed(tables.shifts[0].closing_cash), 60000);
  assert.equal((await send(closeShift("db-s", "k1"))).status, "synced");
});

test("a shift never takes over another user's open shift", async () => {
  compactShifts([{ id: "orphan", client_sync_id: "o", opened_by: null, status: "open" }]);
  const sent = await sendOperation(openShift("k2"), {});
  assert.equal(sent.outcome.status, "synced");
  assert.equal(sent.ids, undefined);
  assert.equal(tables.shifts[1].opened_by, "u1");
});

test("product codes are normalized and only changed fields are sent", async () => {
  assert.equal(normalizeBarcodeInput("\u200F ab\u200B١٢\uFEFF "), "AB12");
  const current = seed().products.get("p1");
  assert.deepEqual(normalizeProductFields({ name: " شاي ", barcode: "ab1", sale_price: "10", cost_price: "7" }, current), { cost_price: "7" });
  assert.deepEqual(normalizeProductFields({ sale_price: "abc" }, current), { sale_price: "abc" });
  assert.deepEqual(normalizeProductFields({ barcode: " ", category_id: "" }), { barcode: null, category_id: null });

  tables.products = [{ id: "p1", name: "شاي", barcode: "ab1", sku: "T1" }];
  tables["products:columns"] = [{ id: 1, client_sync_id: 1, name: 1, barcode: 1, sku: 1, sell_price: 1, stock_qty: 1 }];
  const item = (operation: Operation) => ({ ...operation, id: "op", actor_id: "u1", attempts: 1, effects: [], creates: [], refs: [] }) as unknown as SyncItem;
  const create = (fields: Fields) => send(item({ kind: "product_create", payload: { id: "p2", fields: { name: "قهوة", sale_price: "5", ...fields }, opening_stock: "0" } }));
  const update = (fields: Fields) => send(item({ kind: "product_update", payload: { id: "p2", fields } }));
  assert.equal((await create({ barcode: "AB1" })).status, "conflict");
  assert.equal((await create({ sku: "t1" })).status, "conflict");
  assert.equal((await create({ barcode: " c_3 " })).status, "synced");
  assert.deepEqual([tables.products[1].barcode, tables.products[1].sell_price], ["C_3", "5"]);
  assert.equal((await update({ sale_price: "6" })).status, "synced");
  assert.equal(tables.products[1].sell_price, "6");
  assert.equal((await update({})).status, "synced");
  assert.equal((await update({ min_stock_alert: "2" })).status, "synced");
});

test("a sale the database already holds is not deducted twice", () => {
  const local = seed();
  const item = run(local, { kind: "sale_complete", payload: sale("a") }, "a");
  const products = [{ id: "p1", stock_qty: "3.000" }];
  rebase(local, { products, sales: [{ id: "db-1", idempotency_key: "a" }] }, [item], new Set());
  assert.equal(local.products.get("p1")?.stock_qty, "3.000");
  assert.equal(local.sales.size, 1);
  rebase(local, { products }, [item], new Set(), new Set(["a"]));
  assert.equal(local.products.get("p1")?.stock_qty, "3.000");
  rebase(local, { products }, [item], new Set());
  assert.equal(local.products.get("p1")?.stock_qty, "1.000");
  assert.equal(recordedRoot(item, [{ id: "z" }]), undefined);
});

test("undoing an edit keeps a later edit of the same field", () => {
  const local = seed();
  const edit = (fields: Fields) => run(local, { kind: "product_update", payload: { id: "p1", fields } });
  const first = edit({ name: "أ", sale_price: "11" });
  edit({ name: "ب" });
  first.effects.forEach((effect) => revertEffect(local, effect));
  assert.equal(local.products.get("p1")?.name, "ب");
  assert.equal(fixed(local.products.get("p1")?.sale_price), 10000);
});

test("an expired session stops the run and keeps the operation queued", async () => {
  const item = saleItem("a", 0);
  let sends = 0;
  let saved = item;
  const outcome: Outcome = { status: "retry", error: "session", final: true };
  const result = await drainQueue([item], {
    send: async () => (sends++, outcome),
    save: async (next) => void (saved = next),
    allowed: () => true,
    wait: async () => undefined,
    now: () => NOW,
  });
  assert.deepEqual([result.interrupted, sends, saved.status], [true, 1, "pending"]);
  assert.ok(isTransient({ data: null, status: 400, error: { code: "08006" } }));
  assert.ok(isTransient({ data: null, status: -1, error: { message: "TypeError: Load failed" } }));
  assert.ok(!isTransient({ data: null, status: 400, error: { code: "P0001" } }));
});

test("refreshes run one at a time and share a follow-up", async () => {
  let started = 0;
  let active = 0;
  const gates: Array<() => void> = [];
  const refresh = serialRefresh(async () => {
    started += 1;
    assert.equal(++active, 1);
    await new Promise<void>((resolve) => gates.push(resolve));
    active -= 1;
  });
  const done = refresh();
  await new Promise((resolve) => setImmediate(resolve));
  void refresh();
  void refresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, 1);
  gates.shift()?.();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, 2);
  gates.shift()?.();
  await done;
  assert.equal(started, 2);

  const errors: unknown[] = [];
  await serialRefresh(() => { throw new Error("x"); }, (cause) => errors.push(cause))();
  assert.equal(errors.length, 1);
  await serialRefresh(() => new Promise(() => undefined), undefined, 5)();
});
