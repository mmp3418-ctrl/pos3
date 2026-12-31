import assert from "node:assert/strict";
import test from "node:test";

import { computeCartTotals, customerRequired, sumCartSubtotal } from "./cart-math";
import type { CartItem } from "./types";

const items: CartItem[] = [
  {
    product_id: "p1",
    name: "ماء",
    barcode: "1001",
    unit_price_minor: 1500,
    qty: 2,
  },
  {
    product_id: "p2",
    name: "خبز",
    barcode: "1002",
    unit_price_minor: 750,
    qty: 1,
  },
];

test("sumCartSubtotal uses integer millimes", () => {
  assert.equal(sumCartSubtotal(items), 3750);
  assert.equal(sumCartSubtotal([]), 0);
});

test("cash overpay produces change and a fully paid invoice", () => {
  const result = computeCartTotals({
    items,
    discountMinor: 250,
    tenderedMinor: 4000,
  });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  assert.deepEqual(result.totals, {
    subtotalMinor: 3750,
    discountMinor: 250,
    totalMinor: 3500,
    tenderedMinor: 4000,
    paidMinor: 3500,
    changeMinor: 500,
    remainingMinor: 0,
  });
});

test("partial payment leaves remaining debt", () => {
  const result = computeCartTotals({
    items,
    discountMinor: 0,
    tenderedMinor: 1000,
  });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  assert.equal(result.totals.paidMinor, 1000);
  assert.equal(result.totals.remainingMinor, 2750);
  assert.equal(result.totals.changeMinor, 0);
});

test("zero tender on a non-empty cart is valid and unpaid", () => {
  const result = computeCartTotals({
    items,
    discountMinor: 0,
    tenderedMinor: 0,
  });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  assert.equal(result.totals.totalMinor, 3750);
  assert.equal(result.totals.remainingMinor, 3750);
});

test("discount cannot exceed subtotal or be invalid", () => {
  assert.equal(
    computeCartTotals({ items, discountMinor: 4000, tenderedMinor: 0 }).ok,
    false,
  );
  assert.equal(
    computeCartTotals({ items, discountMinor: null, tenderedMinor: 0 }).ok,
    false,
  );
  assert.equal(
    computeCartTotals({ items, discountMinor: -1, tenderedMinor: 0 }).ok,
    false,
  );
});

test("credit or remaining debt requires a customer", () => {
  assert.equal(customerRequired("credit", 0), true);
  assert.equal(customerRequired("cash", 100), true);
  assert.equal(customerRequired("cash", 0), false);
});
