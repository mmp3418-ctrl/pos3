import {
  formatMinorCurrency,
  getCurrencyScale,
} from "@/lib/money";
import { getSaleStatusLabel } from "@/lib/sales/status";
import {
  formatDate as formatDateBase,
  formatDateOnly as formatDateOnlyBase,
  normalizeBarcodeInput,
  toWesternDigits,
} from "@/lib/utils";
import type { DocumentStatus, PaymentMethod } from "@/types/database";

export { getCurrencyScale, normalizeBarcodeInput, toWesternDigits };
export { getSaleStatusLabel };

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "نقدًا",
  card: "بطاقة",
  transfer: "تحويل",
  credit: "آجل",
  mixed: "مختلط",
};

export function formatCurrency(
  amountMinor: number,
  currency: string,
  locale = "ar-LY",
): string {
  return formatMinorCurrency(amountMinor, currency, locale);
}

export function formatDateTime(
  value: string | Date,
  options?: {
    locale?: string;
    timeZone?: string;
  },
): string {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  return new Intl.DateTimeFormat(options?.locale ?? "ar-LY", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: options?.timeZone,
  }).format(date);
}

export function formatDateOnly(
  value: string | Date,
  timeZone?: string,
): string {
  if (!timeZone) {
    return formatDateOnlyBase(value);
  }

  return formatDateBase(value, {
    dateStyle: "medium",
    timeStyle: undefined,
    timeZone,
  });
}

export function getPaymentMethodLabel(method: PaymentMethod | string): string {
  if (method in PAYMENT_METHOD_LABELS) {
    return PAYMENT_METHOD_LABELS[method as PaymentMethod];
  }

  return method;
}

export function getDocumentStatusLabel(status: DocumentStatus): string {
  return getSaleStatusLabel(status);
}
