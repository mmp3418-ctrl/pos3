import assert from "node:assert/strict";
import test from "node:test";

import { isNetworkCheckoutFailure } from "./checkout-network";

test("treats fetch and timeout messages as retryable network failures", () => {
  assert.equal(isNetworkCheckoutFailure("Failed to fetch"), true);
  assert.equal(isNetworkCheckoutFailure("NetworkError when attempting to fetch resource."), true);
  assert.equal(isNetworkCheckoutFailure("المخزون غير كافٍ للصنف: حليب"), false);
  assert.equal(isNetworkCheckoutFailure(""), false);
});
