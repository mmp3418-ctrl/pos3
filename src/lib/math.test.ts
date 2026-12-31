import assert from "node:assert/strict";
import test from "node:test";

import {
  cashDifferenceMinor,
  cogsMinor,
  expectedCashMinor,
  lineTotalMinor,
  roundMoney,
  taxMinor,
  validateCheckoutTotals,
} from "./math";

test("line totals stay in integer minor units", () => {
  assert.equal(lineTotalMinor(1250, 3), 3750);
  assert.equal(cogsMinor(400, 3), 1200);
  assert.equal(roundMoney("1.250", 3), 1250);
});

test("tax uses half-up integer rounding", () => {
  assert.equal(taxMinor(1000, 0.15), 150);
  assert.equal(taxMinor(1, 0.5), 1);
  assert.equal(taxMinor(1000, 0), 0);
});

test("shift expected cash and difference stay exact", () => {
  assert.equal(
    expectedCashMinor({
      openingCashMinor: 10000,
      cashSalesMinor: 2500,
      cashExpensesMinor: 1000,
    }),
    11500,
  );
  assert.equal(cashDifferenceMinor(11000, 11500), -500);
});

test("checkout validation rejects mismatched paid amounts", () => {
  const mismatch = validateCheckoutTotals({
    items: [{ unit_price_minor: 1000, qty: 2 }],
    discountMinor: 0,
    tenderedMinor: 2000,
    submittedPaidMinor: 1500,
  });
  assert.equal(mismatch.ok, false);

  const match = validateCheckoutTotals({
    items: [{ unit_price_minor: 1000, qty: 2 }],
    discountMinor: 200,
    tenderedMinor: 1800,
    submittedPaidMinor: 1800,
  });
  assert.equal(match.ok, true);
});
