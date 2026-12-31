import assert from "node:assert/strict";
import test from "node:test";

import { formatCurrency } from "@/lib/format";
import { normalizeStoreOptions, validateStoreOptions } from "@/lib/settings/options";
import { rowsToCsv } from "@/lib/settings/backup-csv";
import { buildBalancesDocument, buildStatementDocument, printContextOf, statementSnapshotRef } from "./documents";
import { SAMPLE_KINDS, buildSampleDocument } from "./sample-documents";
import { captureStoreSnapshot, parseStoreSnapshot } from "./store-snapshot";

const settings = {
  currency_code: "LYD",
  locale: "ar-LY",
  timezone: "Africa/Tripoli",
  show_discount_on_invoice: true,
  show_tax_on_invoice: true,
  show_sku_on_receipt: true,
  tax_enabled: true,
  tax_rate: 0.1,
  invoice_prefix: "INV-",
  rounding_rule: "nearest_1" as const,
};
const customer = { id: "c1", name: "سالم", phone: null, balance_minor: 5000 };
const ledger = { sales: [], payments: [], payments_unavailable: false };
const money = (minor: number) => formatCurrency(minor, "LYD", "ar-LY");

test("every sample document has aligned cells and one total", () => {
  for (const { id, label } of SAMPLE_KINDS) {
    const doc = buildSampleDocument(id, settings);
    assert.equal(doc.title, label);
    assert.equal(doc.summary.filter((row) => row.total).length, 1);
    assert.ok(!doc.warning);
    for (const section of doc.sections) {
      for (const row of section.rows) {
        assert.equal(row.cells.length, section.columns.length);
      }
    }
  }
});

test("invoice options control code, discount, and tax rows", () => {
  const full = buildSampleDocument("sale", settings);
  assert.ok(full.summary.some((row) => row.label.includes("10%")));
  assert.equal(full.summary.find((row) => row.total)?.value, money(61000));

  const plain = buildSampleDocument("sale", {
    ...settings,
    show_discount_on_invoice: false,
    show_sku_on_receipt: false,
    tax_enabled: false,
  });
  assert.ok(!plain.summary.some((row) => row.label === "الخصم" || row.label.includes("ضريبة")));
  const cell = plain.sections[0].rows[0].cells[0];
  assert.ok(typeof cell !== "string" && !cell.code);
});

test("a frozen tax rate wins over current settings", () => {
  assert.equal(printContextOf(settings, 0).taxRate, 0);
  assert.equal(printContextOf(settings, 0.2).taxRate, 0.2);
});

test("statements handle empty ledgers and balances ignore credit", () => {
  const ctx = printContextOf(settings);
  const statement = buildStatementDocument(customer, ledger, "2026-12-30T10:00:00Z", ctx);
  assert.equal(statement.summary.at(-1)?.value, money(5000));
  assert.notEqual(
    statementSnapshotRef(customer, ledger).key,
    statementSnapshotRef({ ...customer, balance_minor: 0 }, ledger).key,
  );

  const balances = buildBalancesDocument(
    [customer, { ...customer, id: "c2", balance_minor: -2000 }],
    "2026-12-30T10:00:00Z",
    ctx,
  );
  assert.equal(balances.summary.at(-1)?.value, money(5000));
});

test("store snapshots are frozen and survive a round trip", () => {
  const snapshot = captureStoreSnapshot({
    store_name: "متجر",
    logo_url: null,
    phone: "091",
    address: "طرابلس",
    business_activity: "ملابس",
    receipt_footer: "شكرًا",
    tax_enabled: true,
    tax_rate: 0.15,
  });
  assert.ok(Object.isFrozen(snapshot));
  assert.equal(snapshot.invoice_footer, "شكرًا");
  assert.deepEqual(parseStoreSnapshot(JSON.parse(JSON.stringify(snapshot))), snapshot);
  assert.equal(parseStoreSnapshot({ store_name: "قديم" })?.tax_rate, undefined);
  assert.equal(parseStoreSnapshot(null), null);
  assert.equal(parseStoreSnapshot({ store_name: " " }), null);
});

test("store options reject out-of-range values", () => {
  assert.equal(normalizeStoreOptions({ receipt_copies: 9, rounding_rule: "x" }).receipt_copies, 1);
  assert.ok(validateStoreOptions({ receipt_copies: 0 }));
  assert.equal(validateStoreOptions({ receipt_copies: 5, rounding_rule: "nearest_0_5" }), null);
});

test("backup CSV neutralizes formulas and keeps negative numbers", () => {
  const csv = rowsToCsv([{ name: "=SUM(A1)", balance: -5 }]);
  assert.ok(csv.includes(`"'=SUM(A1)","-5"`));
});
