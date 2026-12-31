import type { CompleteSaleResult, DocumentStatus, PaymentMethod } from "@/types/database";

const DOCUMENT_STATUSES: DocumentStatus[] = [
  "draft",
  "issued",
  "paid",
  "partially_paid",
  "void",
  "refunded",
  "partial_refund",
];

const PAYMENT_METHODS: PaymentMethod[] = [
  "cash",
  "card",
  "transfer",
  "credit",
  "mixed",
];

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

export function parseCompleteSaleResult(value: unknown): CompleteSaleResult | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const result = value as Record<string, unknown>;
  const subtotal = asNumber(result.subtotal);
  const discount = asNumber(result.discount);
  const total = asNumber(result.total);
  const paidAmount = asNumber(result.paid_amount);
  const remainingAmount = asNumber(result.remaining_amount);

  if (
    typeof result.sale_id !== "string" ||
    typeof result.invoice_number !== "string" ||
    subtotal === null ||
    discount === null ||
    total === null ||
    paidAmount === null ||
    remainingAmount === null ||
    typeof result.status !== "string" ||
    !DOCUMENT_STATUSES.includes(result.status as DocumentStatus) ||
    typeof result.payment_method !== "string" ||
    !PAYMENT_METHODS.includes(result.payment_method as PaymentMethod)
  ) {
    return null;
  }

  return {
    sale_id: result.sale_id,
    invoice_number: result.invoice_number,
    subtotal,
    discount,
    total,
    paid_amount: paidAmount,
    remaining_amount: remainingAmount,
    status: result.status as DocumentStatus,
    payment_method: result.payment_method as PaymentMethod,
  };
}
