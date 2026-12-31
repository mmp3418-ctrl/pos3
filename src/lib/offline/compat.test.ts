import assert from "node:assert/strict";
import test from "node:test";

import { normalizePermissions, parsePosSession } from "@/lib/auth/pos-user";
import { describeAuthError, envelopeToken, envelopeUser, readAuthEnvelope } from "@/lib/auth/rpc-envelope";
import { mapSettingsRow } from "@/lib/data/settings";
import { fixed } from "@/lib/offline/amounts";
import { adaptColumns } from "@/lib/offline/columns";
import { revertEffect } from "@/lib/offline/effects";
import { normalizeRow } from "@/lib/offline/normalize";
import { OperationRejected, planOperation, type Operation, type SyncItem } from "@/lib/offline/operations";
import { drainQueue, rebase } from "@/lib/offline/queue";
import { emptyTables, type MirroredTable, type Tables } from "@/lib/offline/tables";
import { normalizeCurrencyCode } from "@/lib/settings/currency";
import { toSettingsColumns } from "@/lib/settings/local-store";
import { describeSettingsError } from "@/lib/settings/write-errors";

const admin = { id: "u1", role: "admin" as const };
const cashier = { id: "u1", role: "cashier" as const };
const NOW = "2026-12-30T10:00:00.000Z";
let counter = 0;
const newId = () => `id-${++counter}`;

function put(tables: Tables, table: MirroredTable, row: Record<string, unknown>) {
  const next = normalizeRow(table, row);
  tables[table].set(next.id, next);
}

function seed(): Tables {
  const tables = emptyTables();
  put(tables, "products", { id: "p1", name: "شاي", barcode: "AB1", sku: "TEA-1", sell_price: 10, cost_price: 6, stock_qty: 5 });
  put(tables, "suppliers", { id: "v1", name: "مورد", balance: 0 });
  return tables;
}

function run(tables: Tables, operation: Operation, actor: typeof admin | typeof cashier = admin, id = newId()): SyncItem {
  const plan = planOperation(tables, operation, { id, actor, now: NOW, newId });
  return { ...operation, ...plan, id, seq: ++counter, actor_id: actor.id, status: "pending", attempts: 0, error: null, created_at: NOW } as SyncItem;
}

const rejects = (fn: () => unknown) => assert.throws(fn, OperationRejected);
const value = (tables: Tables, table: MirroredTable, id: string, key: string) => fixed(tables[table].get(id)?.[key]);

const purchase = (paid: string, extra: Record<string, unknown> = {}): Operation => ({
  kind: "purchase_complete",
  payload: { supplier_id: "v1", paid_amount: paid, payment_method: "cash", items: [{ product_id: "p1", qty: "2.5", unit_cost: "7.001" }], created_at: NOW, ...extra },
});
const pay = (amount: string): Operation => ({ kind: "supplier_payment", payload: { supplier_id: "v1", amount, payment_method: "cash", note: null } });

test("a purchase adds stock, updates cost and records supplier debt", () => {
  const tables = seed();
  const item = run(tables, purchase("7.503"), admin, "buy1");
  assert.equal(value(tables, "products", "p1", "stock_qty"), 7500);
  assert.equal(value(tables, "products", "p1", "cost_price"), 7001);
  assert.equal(value(tables, "purchases", "buy1", "total"), 17503);
  assert.equal(tables.purchases.get("buy1")?.status, "partially_paid");
  assert.equal(value(tables, "suppliers", "v1", "balance"), 10000);
  const [movement] = [...tables.stock_movements.values()];
  assert.equal(movement.movement_type, "purchase");
  assert.equal(movement.qty, "2.500");

  run(tables, pay("4"));
  assert.equal(value(tables, "purchases", "buy1", "remaining_amount"), 6000);
  rejects(() => run(tables, pay("6.001")));
  run(tables, pay("6"));
  assert.equal(tables.purchases.get("buy1")?.status, "paid");
  assert.equal(value(tables, "suppliers", "v1", "balance"), 0);

  const fresh = seed();
  run(fresh, item, admin, "buy1").effects.slice().reverse().forEach((e) => revertEffect(fresh, e));
  assert.equal(value(fresh, "products", "p1", "stock_qty"), 5000);
  assert.equal(value(fresh, "suppliers", "v1", "balance"), 0);
});

test("invalid purchases and supplier payments are rejected", () => {
  rejects(() => run(seed(), purchase("0"), cashier));
  rejects(() => run(seed(), purchase("0", { items: [] })));
  rejects(() => run(seed(), purchase("-1")));
  rejects(() => run(seed(), purchase("18")));
  rejects(() => run(seed(), purchase("0", { supplier_id: null })));
  rejects(() => run(seed(), purchase("0", { items: [{ product_id: "p1", qty: "0", unit_cost: "1" }] })));
  rejects(() => run(seed(), pay("0")));
  rejects(() => run(seed(), { kind: "supplier_create", payload: { id: "v2", fields: { name: " " } } }));
  const tables = seed();
  run(tables, purchase("17.503", { supplier_id: null }), admin, "buy2");
  assert.equal(tables.purchases.get("buy2")?.status, "paid");
});

test("a failed purchase holds back payments to the same supplier", async () => {
  const tables = seed();
  const bought = { ...run(tables, purchase("0")), status: "failed" as const };
  const paid = run(tables, pay("1"));
  const sent: string[] = [];
  await drainQueue([bought, paid], {
    send: async (item) => {
      sent.push(item.id);
      return { status: "synced" };
    },
    save: async () => undefined,
    allowed: () => true,
    wait: async () => undefined,
    now: () => NOW,
  });
  assert.deepEqual(sent, []);
});

test("shifts on the compact schema keep their owner and totals", () => {
  const tables = seed();
  put(tables, "shifts", { id: "s1", opened_by: "u1", status: "open", opening_cash: 50, opened_at: NOW });
  assert.equal(tables.shifts.get("s1")?.cashier_id, "u1");
  rejects(() => run(tables, { kind: "shift_open", payload: { id: "s2", user_id: "u1", opening_cash: "0", opened_at: NOW } }));
  const sale = (id: string, method: string): Operation => ({
    kind: "sale_complete",
    payload: { id, shift_id: "s1", customer_id: null, discount: "0", paid_amount: "10", payment_method: method, items: [{ product_id: "p1", qty: 1, unit_price: "10" }], store_snapshot: null, created_at: NOW },
  });
  run(tables, sale("a", "cash"), admin, "a");
  run(tables, sale("b", "card"), admin, "b");
  assert.equal(tables.sales.get("a")?.client_sync_id, "a");
  assert.ok([...tables.sale_items.values()].some((row) => row.client_sync_id === "a:p1"));
  run(tables, { kind: "expense_create", payload: { id: "e1", shift_id: "s1", category: "نقل", amount: "3", notes: null, created_at: NOW } });
  run(tables, { kind: "shift_close", payload: { id: "s1", client_sync_id: "s1", user_id: "u1", opening_cash: "50", closing_cash: "55", closed_at: NOW, notes: null } });
  const shift = tables.shifts.get("s1");
  assert.equal(shift?.status, "closed");
  assert.equal(shift?.closed_at, NOW);
  assert.equal(fixed(shift?.expected_cash), 57000);
  assert.equal(fixed(shift?.difference), -2000);
  assert.equal(fixed(shift?.sales_total), 20000);
});

test("barcodes and SKUs are unique after normalization", () => {
  const create = (fields: Record<string, unknown>): Operation => ({ kind: "product_create", payload: { id: "p2", fields: { name: "قهوة", sale_price: "5", ...fields }, opening_stock: "0" } });
  rejects(() => run(seed(), create({ barcode: " ab ١ " })));
  rejects(() => run(seed(), create({ sku: "tea-1" })));
  rejects(() => run(seed(), create({ category_id: "missing" })));
  run(seed(), create({ barcode: "", sku: null }));
});

test("a remote refresh keeps newer local edits", () => {
  const tables = seed();
  const edit = run(tables, { kind: "product_update", payload: { id: "p1", fields: { name: "جديد" } } });
  rebase(tables, { products: [normalizeRow("products", { id: "p1", name: "قديم", stock_qty: 9 })] }, [edit], new Set());
  assert.equal(tables.products.get("p1")?.name, "جديد");
  assert.equal(value(tables, "products", "p1", "stock_qty"), 9000);
});

test("compact columns are read and written under their own names", () => {
  assert.equal(normalizeRow("products", { id: "1", sell_price: 3 }).sale_price, "3.000");
  assert.equal(normalizeRow("expenses", { id: "1", title: "نقل" }).category, "نقل");
  assert.equal(normalizeRow("stock_movements", { id: "1", delta_qty: -2, reason: "sale" }).qty, "-2.000");
  assert.equal(normalizeRow("purchases", { id: "1", total: 8 }).remaining_amount, "0.000");

  const missing = (column: string) => ({ code: "PGRST204", message: `Could not find the '${column}' column of 't' in the schema cache` });
  const shift: Record<string, unknown> = { cashier_id: "u1" };
  assert.ok(adaptColumns("shifts", shift, missing("cashier_id")));
  assert.ok(adaptColumns("shifts", shift, missing("user_id")));
  assert.deepEqual(shift, { opened_by: "u1" });
  assert.equal(adaptColumns("shifts", shift, missing("opened_by")), false);
  const product: Record<string, unknown> = { sale_price: "1", min_stock_alert: "0" };
  assert.ok(adaptColumns("products", product, missing("sale_price")));
  assert.ok(adaptColumns("products", product, missing("min_stock_alert")));
  assert.deepEqual(product, { sell_price: "1" });
  const customer: Record<string, unknown> = { phone: null };
  assert.ok(adaptColumns("customers", customer, { code: "23502", message: 'null value in column "phone" of relation "customers"' }));
  assert.equal(customer.phone, "");
});

test("user function answers are read in every supported shape", () => {
  const user = { id: "u1", username: "ali", role: "cashier", permissions: ["pos"] };
  for (const answer of [{ ok: true, user }, { success: true, ...user }, [user], { ok: true, data: user }]) {
    const envelope = readAuthEnvelope(answer, "x");
    assert.ok(envelope.ok);
    const session = parsePosSession({ user: envelopeUser(envelope.body), token: envelopeToken(envelope.body) });
    assert.equal(session?.user.id, "u1");
    assert.equal(session?.user.permissions.products, false);
  }
  for (const answer of [null, [], { ok: false }, { success: false, error: "invalid_login" }, { error: "nope" }]) {
    assert.equal(readAuthEnvelope(answer, "خطأ").ok, false);
  }
  assert.equal(describeAuthError("username_taken", "x"), "اسم المستخدم مستخدم بالفعل.");
  assert.equal(describeAuthError("something odd", "x"), "x");
  assert.equal(normalizePermissions('{"sales":false}', "cashier").sales, false);
  assert.equal(normalizePermissions("{broken", "cashier").sales, true);
});

test("compact settings map onto the app's settings", () => {
  assert.equal(normalizeCurrencyCode("د.ل"), "LYD");
  assert.equal(normalizeCurrencyCode(" usd "), "USD");
  assert.equal(normalizeCurrencyCode("??"), "LYD");
  assert.equal(normalizeCurrencyCode(null), "LYD");
  const row = { id: "default", store_name: "متجر", currency: "ر.س", activity_type: "general", default_discount_mode: "percent", phone: "" };
  const mapped = mapSettingsRow(row);
  assert.equal(mapped.currency_code, "SAR");
  assert.equal(mapped.default_discount_type, "percent");
  assert.equal(mapped.phone, null);
  assert.deepEqual(toSettingsColumns({ currency_code: "LYD", business_activity: null, locale: "ar", id: "x" }, row), { currency: "LYD", activity_type: "general" });
  assert.match(describeSettingsError({ code: "XX000", message: "internal failure" }), /[\u0600-\u06FF]/);
  assert.equal(describeSettingsError({ code: "P0001", message: "أدخل اسم المتجر" }), "أدخل اسم المتجر");
});
