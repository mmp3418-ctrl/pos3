import assert from "node:assert/strict";
import test from "node:test";

import { liveTable, logicalTable, POS3_STORE_NAME } from "./schema";
import { explodeSaleItems, expandSettingsRow, toLiveWrite } from "./rows";

test("logical product and settings names map onto pos3_* relations", () => {
  assert.equal(liveTable("products"), "pos3_products");
  assert.equal(liveTable("store_settings"), "pos3_settings");
  assert.equal(liveTable("sale_refunds"), "pos3_returns");
  assert.equal(liveTable("pos3_sales"), "pos3_sales");
  assert.equal(logicalTable("pos3_customers"), "customers");
  assert.equal(POS3_STORE_NAME, "محل احمد لمواد التنظيف");
});

test("product writes send price plus stock and quantity together", () => {
  assert.deepEqual(
    toLiveWrite("products", { id: "p1", name: "صابون", sale_price: "1.500", stock_qty: "4", wholesale_price: "1.000" }),
    {
      id: "p1",
      name: "صابون",
      price: "1.500",
      wholesale_price: "1.000",
      stock: "4",
      quantity: "4",
    },
  );
});

test("embedded sale lines explode into local sale_items", () => {
  const items = explodeSaleItems([
    {
      id: "s1",
      items: [{ product_id: "p1", qty: "2", unit_price: "1.500", total: "3.000" }],
    },
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.product_id, "p1");
  assert.equal(items[0]?.sale_id, "s1");
});

test("invoice_settings flatten into receipt fields", () => {
  const row = expandSettingsRow({
    store_name: "محل احمد لمواد التنظيف",
    currency: "د.ل",
    invoice_settings: { header_text: "ترويسة", footer_text: "شكراً", auto_print: true, show_tax: false },
  });
  assert.equal(row.currency_code, "د.ل");
  assert.equal(row.receipt_header, "ترويسة");
  assert.equal(row.auto_print_receipt, true);
});
