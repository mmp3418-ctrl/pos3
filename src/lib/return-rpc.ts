import type { ReturnPayload } from "@/lib/returns";
import type { SalePayload } from "@/lib/pos/types";

export type ReturnRpcPayload = {
  idempotency_key: string;
  sale_id: string;
  invoice_number: number | null;
  items: ReturnPayload["items"];
  refund_total: string;
  total: string;
  reason: string;
  cashier_username: string;
  device_id: string;
  created_at: string;
};

export function saleLookupKeys(sale: Pick<SalePayload, "id" | "idempotency_key" | "invoice_number">): string[] {
  return [sale.id, sale.idempotency_key, sale.invoice_number != null ? String(sale.invoice_number) : ""]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);
}

export function returnMatchesSale(
  sale: Pick<SalePayload, "id" | "idempotency_key" | "invoice_number">,
  row: Pick<ReturnPayload, "sale_id" | "invoice_number">,
): boolean {
  const keys = new Set(saleLookupKeys(sale));
  if (row.sale_id && keys.has(row.sale_id)) {
    return true;
  }
  return row.invoice_number != null && sale.invoice_number === row.invoice_number;
}

export function isRefundedSale(
  sale: SalePayload,
  returns: Array<Pick<ReturnPayload, "sale_id" | "invoice_number">>,
): boolean {
  if (sale.status === "refunded") {
    return true;
  }
  return returns.some((row) => returnMatchesSale(sale, row));
}

export function openSales<T extends SalePayload>(
  sales: T[],
  returns: Array<Pick<ReturnPayload, "sale_id" | "invoice_number">>,
): T[] {
  return sales.filter((sale) => !isRefundedSale(sale, returns));
}

export function toReturnRpcPayload(
  payload: ReturnPayload,
  device_id: string,
  sale?: Pick<SalePayload, "id" | "invoice_number"> | null,
): ReturnRpcPayload {
  return {
    idempotency_key: payload.idempotency_key,
    sale_id: sale?.id?.trim() || payload.sale_id,
    invoice_number: sale?.invoice_number ?? payload.invoice_number ?? null,
    items: payload.items,
    refund_total: payload.total,
    total: payload.total,
    reason: payload.reason,
    cashier_username: payload.cashier,
    device_id,
    created_at: payload.created_at,
  };
}
