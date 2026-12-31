import assert from "node:assert/strict";
import test from "node:test";

import { formatQty, parseQtyInput, parseSignedQtyInput, qtyToMilli } from "./qty";

test("parseQtyInput accepts Arabic digits and three decimal places", () => {
  assert.equal(parseQtyInput("٢.٥"), 2500);
  assert.equal(parseQtyInput("1.250"), 1250);
  assert.equal(parseQtyInput(""), 0);
});

test("parseQtyInput rejects extra precision and negatives", () => {
  assert.equal(parseQtyInput("1.2501"), null);
  assert.equal(parseQtyInput("-1"), null);
});

test("parseSignedQtyInput allows a negative adjustment", () => {
  assert.equal(parseSignedQtyInput("-2.5"), -2500);
  assert.equal(parseSignedQtyInput("3"), 3000);
  assert.equal(parseSignedQtyInput("abc"), null);
});

test("qty helpers round-trip thousandths without losing zeros", () => {
  assert.equal(qtyToMilli("10.000"), 10000);
  assert.equal(formatQty(10000), "10");
  assert.equal(formatQty(1250), "1.25");
  assert.equal(formatQty(0), "0");
});
