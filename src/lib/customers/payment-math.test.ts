import assert from "node:assert/strict";
import test from "node:test";

import {
  allocateCustomerPayment,
  isCollectionAmountValid,
} from "./payment-math";

test("collection amount must be positive and within the current balance", () => {
  assert.equal(isCollectionAmountValid(1000, 1000), true);
  assert.equal(isCollectionAmountValid(0, 1000), false);
  assert.equal(isCollectionAmountValid(1001, 1000), false);
  assert.equal(isCollectionAmountValid(500, 0), false);
});

test("customer payments allocate FIFO across remaining invoice balances", () => {
  assert.deepEqual(allocateCustomerPayment([3000, 2000], 4000), [3000, 1000]);
  assert.deepEqual(allocateCustomerPayment([0, 1500], 1500), [0, 1500]);
  assert.deepEqual(allocateCustomerPayment([1000], 0), [0]);
});
