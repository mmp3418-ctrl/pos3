import assert from "node:assert/strict";
import test from "node:test";

import {
  allocateRefundDiscount,
  isRefundQtyValid,
  refundLineTotalMinor,
  remainingRefundableMilli,
} from "./refund-math";

test("remaining refundable quantity never goes negative", () => {
  assert.equal(remainingRefundableMilli(3000, 1000), 2000);
  assert.equal(remainingRefundableMilli(1000, 1000), 0);
  assert.equal(remainingRefundableMilli(1000, 1500), 0);
});

test("refund quantity must be positive and within remaining", () => {
  assert.equal(isRefundQtyValid(1000, 1000), true);
  assert.equal(isRefundQtyValid(0, 1000), false);
  assert.equal(isRefundQtyValid(1001, 1000), false);
});

test("discount is allocated proportionally in minor units", () => {
  assert.equal(allocateRefundDiscount(10000, 1000, 5000), 500);
  assert.equal(allocateRefundDiscount(0, 1000, 5000), 0);
  assert.equal(allocateRefundDiscount(10000, 0, 5000), 0);
});

test("refund line totals stay in integer minor units", () => {
  assert.equal(refundLineTotalMinor(1500, 1000), 1500);
  assert.equal(refundLineTotalMinor(1500, 1250), 1875);
  assert.equal(refundLineTotalMinor(333, 1500), 500);
});
