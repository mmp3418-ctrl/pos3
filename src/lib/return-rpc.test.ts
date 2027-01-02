import assert from "node:assert/strict";
import test from "node:test";

import { isRefundedSale, openSales, returnMatchesSale, toReturnRpcPayload } from "./return-rpc.ts";
import type { SalePayload } from "./pos/types.ts";

const sale: SalePayload = {
  id: "sale-uuid",
  invoice_number: 3,
  idempotency_key: "sale-key",
  cashier: "admin",
  created_at: "2027-01-02T08:00:00.000Z",
  status: "completed",
  items: [{ product_id: "p1", name: "لاتيه", qty: 1, unit_price: "6.500", line_total: "6.500" }],
  subtotal: "6.500",
  discount: "0.000",
  total: "6.500",
  payment_method: "cash",
  cash_amount: "6.500",
  card_amount: "0.000",
  bank_transfer_amount: "0.000",
};

test("refunded sales leave the open sales list", () => {
  const returns = [{ sale_id: "sale-uuid", invoice_number: 3 }];
  assert.equal(returnMatchesSale(sale, returns[0]!), true);
  assert.equal(isRefundedSale(sale, returns), true);
  assert.equal(openSales([sale], returns).length, 0);
  assert.equal(openSales([{ ...sale, status: "refunded" }], []).length, 0);
  assert.equal(openSales([sale], []).length, 1);
});

test("cafe_create_return payload uses sale uuid and cashier_username", () => {
  const payload = toReturnRpcPayload(
    {
      idempotency_key: "ret-1",
      sale_id: "sale-key",
      invoice_number: 3,
      cashier: "admin",
      reason: "طلب الزبون",
      items: sale.items,
      total: "6.500",
      created_at: sale.created_at,
    },
    "device-1",
    sale,
  );
  assert.equal(payload.sale_id, "sale-uuid");
  assert.equal(payload.cashier_username, "admin");
  assert.equal(payload.refund_total, "6.500");
  assert.equal(payload.invoice_number, 3);
});
