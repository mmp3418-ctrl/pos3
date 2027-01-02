import assert from "node:assert/strict";
import test from "node:test";

function lineTotalMinor(unit: number, qty: number): number {
  return unit * qty;
}

function discountMinor(parsed: number, subtotal: number): number {
  return Math.min(Math.max(0, parsed), subtotal);
}

function remainingMinor(total: number, cash: number, card: number, bank: number): number {
  return total - cash - card - bank;
}

test("line totals stay in integer minor units", () => {
  assert.equal(lineTotalMinor(1500, 2), 3000);
  assert.equal(lineTotalMinor(0, 4), 0);
});

test("discounts cannot push the invoice below zero", () => {
  assert.equal(discountMinor(500, 400), 400);
  assert.equal(discountMinor(0, 400), 0);
});

test("split confirm is valid only when the remainder is zero", () => {
  assert.equal(remainingMinor(10000, 4000, 4000, 2000), 0);
  assert.equal(remainingMinor(10000, 4000, 4000, 1000), 1000);
  assert.equal(remainingMinor(10000, 6000, 5000, 0), -1000);
});
