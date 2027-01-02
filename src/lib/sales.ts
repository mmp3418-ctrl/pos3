import { fromMinor, toMinor } from "@/lib/money";
import { grandTotalMinor, lineTotalMinor } from "@/lib/pos/cart-math";
import type { CartItem, PaymentMethod, SalePayload } from "@/lib/pos/types";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { readList, writeJson } from "@/lib/json-store";
import { toSaleRpcPayload } from "@/lib/sale-rpc";
import { isRefundedSale } from "@/lib/return-rpc";
import { mergeByKey, pickRemoteOrCache } from "@/lib/sync-logic";
import { commitOp, deviceId, pendingOf } from "@/lib/syncEngine";

export const SALES_OUTBOX_KEY = "cafe7070.sales-outbox";
export const SALES_LEDGER_KEY = "cafe7070.sales";
export const SALES_CHANGED_EVENT = "cafe7070-sales-changed";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function mapMethod(value: unknown): PaymentMethod {
  return value === "card" || value === "bank_transfer" || value === "split" ? value : "cash";
}

export function mapSale(row: unknown): SalePayload | null {
  const data = asRecord(row) ?? asRecord(asRecord(row)?.payload);
  if (!data) {
    return null;
  }
  const itemsRaw = Array.isArray(data.items) ? data.items : [];
  const items = itemsRaw
    .map((item) => {
      const line = asRecord(item);
      if (!line) {
        return null;
      }
      const name = String(line.name ?? "").trim();
      const qty = Number(line.qty ?? 0);
      const unit = toMinor(line.unit_price as string | number | undefined) ?? 0;
      const total = toMinor(line.line_total as string | number | undefined) ?? unit * qty;
      if (!name || qty <= 0) {
        return null;
      }
      return {
        product_id: String(line.product_id ?? ""),
        name,
        qty,
        unit_price: fromMinor(unit),
        line_total: fromMinor(total),
      };
    })
    .filter((item): item is SalePayload["items"][number] => Boolean(item));
  const total = toMinor(data.total as string | number | undefined);
  if (total === null) {
    return null;
  }
  const id = String(data.idempotency_key ?? data.id ?? "").trim();
  if (!id) {
    return null;
  }
  const invoiceNumber = Number(data.invoice_number);
  return {
    id: String(data.id ?? "").trim() || undefined,
    invoice_number: Number.isInteger(invoiceNumber) && invoiceNumber > 0 ? invoiceNumber : null,
    idempotency_key: id,
    cashier: String(data.cashier_username ?? data.cashier ?? ""),
    created_at: String(data.created_at ?? new Date().toISOString()),
    status: data.status === "refunded" ? "refunded" : "completed",
    items,
    subtotal: fromMinor(toMinor(data.subtotal as string | number | undefined) ?? total),
    discount: fromMinor(toMinor(data.discount as string | number | undefined) ?? 0),
    total: fromMinor(total),
    payment_method: mapMethod(data.payment_method),
    cash_amount: fromMinor(toMinor(data.cash_amount as string | number | undefined) ?? 0),
    card_amount: fromMinor(toMinor(data.card_amount as string | number | undefined) ?? 0),
    bank_transfer_amount: fromMinor(toMinor(data.bank_transfer_amount as string | number | undefined) ?? 0),
  };
}

export function readSales(): SalePayload[] {
  return readList(SALES_LEDGER_KEY)
    .map(mapSale)
    .filter((sale): sale is SalePayload => Boolean(sale))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function writeSales(sales: SalePayload[]): SalePayload[] {
  writeJson(SALES_LEDGER_KEY, sales);
  emitEvent(SALES_CHANGED_EVENT);
  return sales;
}

export function recordSale(payload: SalePayload): SalePayload[] {
  const current = readSales();
  if (current.some((sale) => sale.idempotency_key === payload.idempotency_key)) {
    return current;
  }
  return writeSales([payload, ...current]);
}

export function buildSale(input: {
  cashier: string;
  items: CartItem[];
  discountInput: string;
  paymentMethod: PaymentMethod;
  cashMinor: number;
  cardMinor: number;
  bankMinor: number;
}): SalePayload {
  const totals = grandTotalMinor(input.items, input.discountInput);
  return {
    idempotency_key: crypto.randomUUID(),
    cashier: input.cashier,
    status: "completed",
    created_at: new Date().toISOString(),
    items: input.items.map((item) => ({
      product_id: item.product_id,
      name: item.name,
      qty: item.qty,
      unit_price: fromMinor(item.unit_price_minor),
      line_total: fromMinor(lineTotalMinor(item)),
    })),
    subtotal: fromMinor(totals.subtotal),
    discount: fromMinor(totals.discount),
    total: fromMinor(totals.total),
    payment_method: input.paymentMethod,
    cash_amount: fromMinor(input.cashMinor),
    card_amount: fromMinor(input.cardMinor),
    bank_transfer_amount: fromMinor(input.bankMinor),
  };
}

export async function sendSale(
  payload: SalePayload,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  const device_id = meta?.device_id?.trim() || deviceId();
  if (!payload.idempotency_key.trim() || payload.items.length === 0) {
    return { ok: false, error: "بيانات الفاتورة غير مكتملة" };
  }
  const result = await callRpc("cafe_create_sale", [{ p_payload: toSaleRpcPayload(payload, device_id) }]);
  if (!result.ok) {
    console.error("[cafe_create_sale]", result.error, payload.idempotency_key);
  }
  return result;
}

export function enqueueSale(payload: SalePayload): void {
  recordSale(payload);
}

export async function commitSale(payload: SalePayload): Promise<{ synced: boolean; error: string | null }> {
  recordSale(payload);
  const result = await commitOp({
    type: "sale",
    payload,
    op_key: payload.idempotency_key,
    entity_id: payload.idempotency_key,
  });
  if (!result.synced) {
    console.error("[cafe_create_sale]", result.error, toSaleRpcPayload(payload, deviceId()));
  }
  return { synced: result.synced, error: result.error };
}

export async function fetchSales(): Promise<SalePayload[]> {
  const cached = readSales();
  const result = await fetchTable("cafe_sales");
  const remote = pickRemoteOrCache(result, cached, mapSale);
  const pending = pendingOf("sale").map((item) => mapSale(item.payload)).filter((sale): sale is SalePayload => Boolean(sale));
  const refunded = new Set(
    cached.filter((sale) => sale.status === "refunded").map((sale) => sale.idempotency_key),
  );
  const returns = readList("cafe7070.returns").map((row) => {
    const data = asRecord(row);
    const invoice = Number(data?.invoice_number);
    return {
      sale_id: String(data?.sale_id ?? ""),
      invoice_number: Number.isInteger(invoice) && invoice > 0 ? invoice : null,
    };
  });
  return writeSales(
    mergeByKey(remote, pending, (sale) => sale.idempotency_key)
      .map((sale) =>
        refunded.has(sale.idempotency_key) || sale.status === "refunded" || isRefundedSale(sale, returns)
          ? { ...sale, status: "refunded" as const }
          : sale,
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );
}

export function markSaleRefunded(sale: SalePayload): SalePayload[] {
  return writeSales(
    readSales().map((row) =>
      row.idempotency_key === sale.idempotency_key || (sale.id && row.id === sale.id)
        ? { ...row, status: "refunded" }
        : row,
    ),
  );
}

export function subscribeSales(onChange: () => void): () => void {
  return subscribeEvent(SALES_CHANGED_EVENT, onChange);
}
