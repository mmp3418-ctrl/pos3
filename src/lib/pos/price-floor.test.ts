import assert from "node:assert/strict";
import test from "node:test";

import { collectPriceFloorWarnings, formatPriceFloorWarning } from "./price-floor";
import type { CartItem, PosProduct } from "./types";

const product: PosProduct = {
  id: "p1",
  category_id: null,
  name: "حليب",
  barcode: "2001",
  sku: null,
  sale_price_minor: 1000,
  wholesale_price_minor: 1200,
  cost_price_minor: 900,
  stock_qty: 5,
  is_active: true,
};

const item: CartItem = {
  product_id: "p1",
  name: "حليب",
  barcode: "2001",
  unit_price_minor: 1000,
  qty: 1,
};

test("warns when the sold price is below wholesale", () => {
  const warnings = collectPriceFloorWarnings([item], [product], 0, 1000);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]?.belowWholesale, true);
  assert.equal(warnings[0]?.belowCost, false);
  assert.match(formatPriceFloorWarning(warnings) ?? "", /سعر الجملة/);
});

test("warns when a discount pushes the item below cost", () => {
  const cheaper: PosProduct = { ...product, wholesale_price_minor: 800, cost_price_minor: 950 };
  const warnings = collectPriceFloorWarnings([item], [cheaper], 100, 1000);
  assert.equal(warnings[0]?.belowCost, true);
});

test("stays silent when prices stay at or above the floors", () => {
  const safe: PosProduct = { ...product, wholesale_price_minor: 800, cost_price_minor: 700 };
  assert.deepEqual(collectPriceFloorWarnings([item], [safe], 0, 1000), []);
  assert.equal(formatPriceFloorWarning([]), null);
});
