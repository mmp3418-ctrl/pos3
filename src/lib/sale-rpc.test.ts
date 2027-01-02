import assert from "node:assert/strict";
import test from "node:test";

import { toSaleRpcPayload } from "./sale-rpc.ts";
import type { SalePayload } from "./pos/types.ts";

const sale: SalePayload = {
  idempotency_key: "sale-1",
  cashier: "admin",
  created_at: "2027-01-02T08:00:00.000Z",
  items: [{ product_id: "p1", name: "إسبريسو", qty: 1, unit_price: "5.000", line_total: "5.000" }],
  subtotal: "5.000",
  discount: "0.000",
  total: "5.000",
  payment_method: "cash",
  cash_amount: "5.000",
  card_amount: "0.000",
  bank_transfer_amount: "0.000",
};

test("cafe_create_sale payload uses cashier_username and payment fields", () => {
  const payload = toSaleRpcPayload(sale, "device-1");
  assert.deepEqual(Object.keys(payload).sort(), [
    "bank_transfer_amount",
    "card_amount",
    "cash_amount",
    "cashier_username",
    "created_at",
    "device_id",
    "discount",
    "idempotency_key",
    "items",
    "payment_method",
    "subtotal",
    "total",
  ]);
  assert.equal(payload.cashier_username, "admin");
  assert.equal(payload.device_id, "device-1");
  assert.equal(payload.idempotency_key, "sale-1");
  assert.equal("cashier" in payload, false);
});

test("card, bank, and split payments keep unique idempotency keys", () => {
  for (const method of ["cash", "card", "bank_transfer", "split"] as const) {
    const payload = toSaleRpcPayload({ ...sale, payment_method: method, idempotency_key: `sale-${method}` }, "dev");
    assert.equal(payload.payment_method, method);
    assert.equal(payload.idempotency_key, `sale-${method}`);
  }
});
