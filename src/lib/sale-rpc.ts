import type { SalePayload } from "@/lib/pos/types";

export type SaleRpcPayload = {
  idempotency_key: string;
  payment_method: SalePayload["payment_method"];
  cash_amount: string;
  card_amount: string;
  bank_transfer_amount: string;
  subtotal: string;
  discount: string;
  total: string;
  items: SalePayload["items"];
  cashier_username: string;
  device_id: string;
  created_at: string;
};

export function toSaleRpcPayload(payload: SalePayload, device_id: string): SaleRpcPayload {
  return {
    idempotency_key: payload.idempotency_key,
    payment_method: payload.payment_method,
    cash_amount: payload.cash_amount,
    card_amount: payload.card_amount,
    bank_transfer_amount: payload.bank_transfer_amount,
    subtotal: payload.subtotal,
    discount: payload.discount,
    total: payload.total,
    items: payload.items,
    cashier_username: payload.cashier,
    device_id,
    created_at: payload.created_at,
  };
}
