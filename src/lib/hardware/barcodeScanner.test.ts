import assert from "node:assert/strict";
import test from "node:test";

import { stripScannerAffixes } from "./barcodeScanner";
import { normalizeBarcodeInput } from "../utils";

test("scanner affixes and Arabic digits normalize cleanly", () => {
  assert.equal(stripScannerAffixes("*123\n"), "123");
  assert.equal(normalizeBarcodeInput("١٢٣"), "123");
  assert.equal(normalizeBarcodeInput(stripScannerAffixes("  ab-12  ")), "AB-12");
});
