import assert from "node:assert/strict";
import test from "node:test";

import {
  allocateInvoiceDiscount,
  assertInvoiceParity,
  buildInvoiceLines,
} from "./invoice-math";
import type { CompletedReceipt } from "@/lib/pos/types";

test("invoice discount allocation stays in integer minor units", () => {
  assert.deepEqual(allocateInvoiceDiscount([1000, 1000], 1), [0, 1]);
  assert.deepEqual(allocateInvoiceDiscount([700, 300], 100), [70, 30]);
  assert.deepEqual(allocateInvoiceDiscount([500], 0), [0]);
});

test("invoice parity requires recorded totals", () => {
  const receipt: CompletedReceipt = {
    invoice_number: "INV-000001",
    created_at: "2026-12-30T00:00:00.000Z",
    cashier_name: "admin",
    customer_name: null,
    items: [
      {
        product_id: "p1",
        name: "صنف",
        barcode: null,
        unit_price_minor: 1000,
        qty: 2,
      },
    ],
    subtotal_minor: 2000,
    discount_minor: 200,
    total_minor: 1800,
    paid_minor: 1800,
    tendered_minor: 1800,
    change_minor: 0,
    remaining_minor: 0,
    payment_method: "cash",
  };

  assert.equal(assertInvoiceParity(receipt).ok, true);
  assert.equal(
    assertInvoiceParity({ ...receipt, total_minor: 1700 }).ok,
    false,
  );
  assert.equal(
    buildInvoiceLines(receipt).reduce((sum, line) => sum + line.line_total_minor, 0),
    receipt.total_minor,
  );
});
