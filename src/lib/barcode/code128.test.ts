import assert from "node:assert/strict";
import test from "node:test";

import { buildCode128Bars, canEncodeCode128 } from "./code128";

test("canEncodeCode128 accepts printable ASCII", () => {
  assert.equal(canEncodeCode128("ABC-123"), true);
  assert.equal(canEncodeCode128(""), false);
  assert.equal(canEncodeCode128("سعر"), false);
});

test("buildCode128Bars returns a wider pattern than the payload", () => {
  const encoded = buildCode128Bars("200123456789");
  assert.ok(encoded);
  assert.ok((encoded?.width ?? 0) > 40);
  assert.ok((encoded?.bars.length ?? 0) > 10);
});
