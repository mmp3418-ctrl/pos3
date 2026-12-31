import assert from "node:assert/strict";
import test from "node:test";

import { buildCode39Bars, canEncodeCode39 } from "./code39";

test("Code 39 accepts normalized POS barcodes", () => {
  assert.equal(canEncodeCode39("ABC-123"), true);
  assert.equal(canEncodeCode39("abc"), false);
  assert.equal(canEncodeCode39(""), false);
});

test("buildCode39Bars returns printable bars for a valid code", () => {
  const result = buildCode39Bars("A1");
  assert.ok(result);
  assert.ok((result?.bars.length ?? 0) > 0);
  assert.ok((result?.width ?? 0) > 0);
});
