import { decimal, fixed, lineTotal } from "@/lib/offline/amounts";
import type { OperationPayloads } from "@/lib/offline/operations";

type Fields = Record<string, unknown>;
type SalePayload = OperationPayloads["sale_complete"];

export const asFields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};

/** The object a function answered with, whether bare or in a one-row list. */
export const rpcBody = (data: unknown): Fields => asFields(Array.isArray(data) ? data[0] : data);

const KNOWN_ERRORS: Array<[RegExp, string]> = [
  [/stock|insufficient/i, "المخزون غير كافٍ لإتمام العملية."],
  [/shift.*(closed|not.?open)|closed.?shift|no.?open.?shift/i, "لا يمكن تنفيذ العملية على وردية مغلقة."],
  [/not.?found|missing.?shift|no.?such/i, "سجل مرتبط بهذه العملية غير موجود في قاعدة البيانات."],
  [/forbidden|denied|unauthori[sz]ed|not.?allowed|permission/i, "ليست لديك صلاحية تنفيذ هذه العملية في قاعدة البيانات."],
  [/empty|no.?items/i, "أضف صنفًا واحدًا على الأقل."],
  [/mismatch|total/i, "إجمالي الفاتورة في قاعدة البيانات لا يطابق المبلغ المحصّل."],
  [/duplicate|exists|conflict/i, "السجل موجود مسبقًا في قاعدة البيانات."],
];

/** The message of a function that reported failure in its answer, or null when it succeeded. */
export function rpcRejection(data: unknown, fallback: string): string | null {
  if (data === false) {
    return fallback;
  }
  const body = rpcBody(data);
  const flag = body.ok ?? body.success;
  const error = body.error ?? body.error_message ?? body.error_code;
  const status = typeof body.status === "string" ? body.status.toLowerCase() : "";
  if (flag !== false && !["error", "failed", "fail"].includes(status) && !(error && flag !== true)) {
    return null;
  }
  const message = [error, body.message, body.code].find((v): v is string => typeof v === "string" && v.trim() !== "")?.trim() ?? "";
  if (/[\u0600-\u06FF]/.test(message)) {
    return message;
  }
  return KNOWN_ERRORS.find(([pattern]) => pattern.test(message))?.[1] ?? fallback;
}

/** An answer saying the database already holds this same operation. */
export function isDuplicateAnswer(data: unknown): boolean {
  const body = rpcBody(data);
  return body.duplicate === true || body.is_duplicate === true || body.already_synced === true || body.already_processed === true;
}

/** Whether an answer from a function that always returns an object confirms the write. */
export function confirmsWrite(data: unknown): boolean {
  return Boolean(data) && typeof data === "object" && (!Array.isArray(data) || (data.length > 0 && typeof data[0] === "object" && data[0] !== null));
}

/** A function that exists but refers to a column or table its schema lacks. */
export function isBrokenFunction(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42703" || error?.code === "42P01" || error?.code === "42883";
}

/** Lines merged per product and totals recalculated, as the database does. */
export function saleTotals(p: Pick<SalePayload, "items" | "discount">) {
  const lines = new Map<string, { qty: number; price: number }>();
  for (const item of p.items) {
    lines.set(item.product_id, { qty: (lines.get(item.product_id)?.qty ?? 0) + fixed(item.qty), price: fixed(item.unit_price) });
  }
  let subtotal = 0;
  const items = [...lines].map(([product_id, line]) => {
    const total = lineTotal(line.price, line.qty);
    subtotal += total;
    return { product_id, qty: decimal(line.qty), unit_price: decimal(line.price), total: decimal(total), line_total: decimal(total) };
  });
  const discount = fixed(p.discount);
  return { items, subtotal: decimal(subtotal), discount: decimal(discount), total: decimal(subtotal - discount) };
}

/** The argument of create_sale_atomic. */
export function salePayload(key: string, p: SalePayload, actorId: string | null): Fields {
  const totals = saleTotals(p);
  return {
    id: p.id,
    idempotency_key: key,
    client_sync_id: key,
    shift_id: p.shift_id,
    customer_id: p.customer_id,
    ...(actorId ? { cashier_id: actorId, created_by: actorId } : {}),
    ...totals,
    tax: decimal(0),
    paid_amount: decimal(fixed(p.paid_amount)),
    payment_method: p.payment_method,
    store_snapshot: p.store_snapshot,
    created_at: p.created_at,
  };
}

/** The sale inside an answer, whether nested or flat. */
export function saleAnswer(data: unknown): { id: string | null; fields: Fields } {
  const body = rpcBody(data);
  const nested = asFields(body.sale ?? body.data);
  const fields = { ...body, ...nested };
  const id = fields.sale_id ?? fields.id ?? (typeof data === "string" ? data : null);
  return { id: typeof id === "string" && id ? id : null, fields };
}

const SALE_STATUSES = new Set(["draft", "issued", "paid", "partially_paid", "void", "refunded", "partial_refund"]);

/** Schemas without payment states report a finished sale as "completed" or not at all. */
export const saleStatus = (status: unknown): string => (typeof status === "string" && SALE_STATUSES.has(status) ? status : "paid");

export function shiftAnswer(data: unknown): string | null {
  const body = rpcBody(data);
  const id = body.shift_id ?? body.id ?? asFields(body.shift).id ?? (typeof data === "string" ? data : null);
  return typeof id === "string" && id ? id : null;
}

/** Arguments of the upsert_shift_sync that ships with the compact schema. */
export function compactShiftArgs(input: {
  clientSyncId: string;
  owner: string;
  status: "open" | "closed";
  openingCash: unknown;
  closingCash?: unknown;
  notes?: unknown;
}): Fields {
  return {
    p_client_sync_id: input.clientSyncId,
    p_opened_by: input.owner,
    p_status: input.status,
    p_opening_cash: decimal(fixed(input.openingCash)),
    p_closing_cash: input.status === "closed" ? decimal(fixed(input.closingCash)) : null,
    p_notes: typeof input.notes === "string" ? input.notes : "",
  };
}
