import assert from "node:assert/strict";
import test from "node:test";

import { buildEan13Bars, ean13Checksum, isValidEan13, normalizeEan13 } from "./ean13";

test("ean13 checksum matches a known retail code", () => {
  assert.equal(ean13Checksum("590123412345"), "7");
  assert.equal(isValidEan13("5901234123457"), true);
});

test("normalizeEan13 adds a checksum to 12 digits", () => {
  const result = normalizeEan13("590123412345");
  assert.equal(result.value, "5901234123457");
  assert.equal(result.source, "checksum");
});

test("normalizeEan13 falls back for non-numeric barcodes", () => {
  const result = normalizeEan13("SKU-AB");
  assert.equal(result.value.length, 13);
  assert.equal(isValidEan13(result.value), true);
  assert.equal(result.source, "fallback");
});

test("buildEan13Bars returns a 95-module pattern", () => {
  const encoded = buildEan13Bars("5901234123457");
  assert.equal(encoded.width, 95);
  assert.ok(encoded.bars.length > 0);
});
