import assert from "node:assert/strict";
import test from "node:test";

import {
  parsePercentHundredths,
  percentDiscountMinor,
  resolveDiscountMinor,
} from "./discount";

test("percent discounts stay in integer minor units", () => {
  assert.equal(parsePercentHundredths("10"), 1000);
  assert.equal(parsePercentHundredths("12.5"), 1250);
  assert.equal(parsePercentHundredths("100"), 10000);
  assert.equal(parsePercentHundredths("100.01"), null);
  assert.equal(percentDiscountMinor(1000, 1000), 100);
  assert.equal(percentDiscountMinor(1, 5000), 1);
  assert.equal(percentDiscountMinor(0, 2500), 0);
});

test("fixed and percent discount resolution rejects overflow", () => {
  const parseAmount = (value: string) =>
    value === "1.250" ? 1250 : value === "0" ? 0 : null;

  assert.deepEqual(
    resolveDiscountMinor({
      mode: "amount",
      raw: "1.250",
      subtotalMinor: 2000,
      parseAmount,
    }),
    { ok: true, discountMinor: 1250 },
  );
  assert.equal(
    resolveDiscountMinor({
      mode: "percent",
      raw: "50",
      subtotalMinor: 2000,
      parseAmount,
    }).ok,
    true,
  );
  assert.equal(
    resolveDiscountMinor({
      mode: "amount",
      raw: "1.250",
      subtotalMinor: 1000,
      parseAmount,
    }).ok,
    false,
  );
});
