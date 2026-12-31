import assert from "node:assert/strict";
import test from "node:test";

import { formatTaxPercent, includedTaxMinor, parseTaxPercent, roundingAdjustmentMinor } from "./pricing";

test("rounding is a no-op when disabled, empty, or already aligned", () => {
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 1234, discountMinor: 0, rule: "none", scale: 3 }), 0);
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 0, discountMinor: 0, rule: "nearest_1", scale: 3 }), 0);
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 1500, discountMinor: 0, rule: "nearest_0_5", scale: 3 }), 0);
});

test("rounding lowers the total when no discount can absorb an increase", () => {
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 2800, discountMinor: 0, rule: "nearest_1", scale: 3 }), 800);
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 280, discountMinor: 0, rule: "nearest_0_5", scale: 2 }), 30);
});

test("rounding raises the total by returning part of the discount", () => {
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 3300, discountMinor: 500, rule: "nearest_1", scale: 3 }), -200);
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 3000, discountMinor: 500, rule: "nearest_1", scale: 3 }), -500);
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 2900, discountMinor: 100, rule: "nearest_1", scale: 3 }), 800);
});

test("rounding never zeroes a positive total", () => {
  assert.equal(roundingAdjustmentMinor({ subtotalMinor: 300, discountMinor: 0, rule: "nearest_1", scale: 3 }), 0);
});

test("included tax is extracted from the total and rounded half-up", () => {
  assert.equal(includedTaxMinor(11500, 0.15), 1500);
  assert.equal(includedTaxMinor(0, 0.15), 0);
  assert.equal(includedTaxMinor(1000, 0), 0);
  assert.equal(includedTaxMinor(1, 1), 1);
  assert.equal(includedTaxMinor(1000, 0.05), 48);
});

test("tax percentages parse within 0 to 100", () => {
  assert.equal(parseTaxPercent("15"), 0.15);
  assert.equal(parseTaxPercent("7.25"), 0.0725);
  assert.equal(parseTaxPercent("١٠"), 0.1);
  assert.equal(parseTaxPercent("0"), 0);
  assert.equal(parseTaxPercent("100"), 1);
  for (const invalid of ["", "-1", "100.01", "1.234", "abc"]) {
    assert.equal(parseTaxPercent(invalid), null);
  }
  assert.equal(formatTaxPercent(0.0725), "7.25");
  assert.equal(formatTaxPercent(0.15), "15");
});
