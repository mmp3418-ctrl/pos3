import assert from "node:assert/strict";
import test from "node:test";

import {
  majorToMinor,
  minorToDecimalString,
  parseMoneyInput,
} from "./money";

test("parseMoneyInput accepts Arabic-Indic digits and LYD scale", () => {
  assert.equal(parseMoneyInput("١٢.٣٤٥", 3), 12345);
  assert.equal(parseMoneyInput("12.345", 3), 12345);
});

test("parseMoneyInput rejects extra fraction digits and invalid text", () => {
  assert.equal(parseMoneyInput("1.2345", 3), null);
  assert.equal(parseMoneyInput("abc", 3), null);
  assert.equal(parseMoneyInput("-1", 3), null);
});

test("parseMoneyInput treats empty input as zero", () => {
  assert.equal(parseMoneyInput("", 3), 0);
  assert.equal(parseMoneyInput("   ", 3), 0);
});

test("majorToMinor and minorToDecimalString round-trip millimes", () => {
  assert.equal(majorToMinor("0", 3), 0);
  assert.equal(majorToMinor("1.5", 3), 1500);
  assert.equal(minorToDecimalString(1500, 3), "1.500");
  assert.equal(minorToDecimalString(0, 3), "0.000");
});
