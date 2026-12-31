import assert from "node:assert/strict";
import test from "node:test";

import { pendingOfflineSales, type QueuedOfflineSale } from "./offline-queue";

const queued: QueuedOfflineSale = {
  id: "11111111-1111-4111-8111-111111111111",
  idempotency_key: "11111111-1111-4111-8111-111111111111",
  queued_at: "2026-12-30T00:00:00.000Z",
  status: "pending",
  error: null,
  shift_id: "shift",
  discount: "0",
  paid_amount: "1.000",
  payment_method: "cash",
  items: [{ product_id: "p1", qty: 1, unit_price: "1.000" }],
  cart_items: [
    {
      product_id: "p1",
      name: "حليب",
      barcode: "2001",
      unit_price_minor: 1000,
      qty: 1,
    },
  ],
  receipt: {
    invoice_number: "محلي-11111111",
    created_at: "2026-12-30T00:00:00.000Z",
    cashier_name: "admin",
    customer_name: null,
    items: [],
    subtotal_minor: 1000,
    discount_minor: 0,
    total_minor: 1000,
    paid_minor: 1000,
    tendered_minor: 1000,
    change_minor: 0,
    remaining_minor: 0,
    payment_method: "cash",
  },
  snapshot: {
    store_name: "متجري",
    logo_url: null,
    phone: null,
    address: null,
    invoice_footer: null,
  },
};

test("pending queue keeps failed sales available for retry", () => {
  const failed = { ...queued, id: "22222222-2222-4222-8222-222222222222", status: "failed" as const };
  const synced = { ...queued, id: "33333333-3333-4333-8333-333333333333", status: "synced" as const };
  const interrupted = {
    ...queued,
    id: "44444444-4444-4444-8444-444444444444",
    status: "syncing" as const,
  };
  assert.deepEqual(
    pendingOfflineSales([queued, failed, synced, interrupted]).map((sale) => sale.id),
    [queued.id, failed.id, interrupted.id],
  );
});
