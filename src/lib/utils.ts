const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export const DEFAULT_LOCALE = "ar-EG";
export const DEFAULT_CURRENCY = "EGP";
export const DEFAULT_TIME_ZONE = "Africa/Cairo";

export function cn(
  ...classes: Array<string | false | null | undefined>
): string {
  return classes.filter(Boolean).join(" ");
}

export function toWesternDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => {
    const arabicIndex = ARABIC_INDIC_DIGITS.indexOf(digit);
    if (arabicIndex >= 0) {
      return String(arabicIndex);
    }

    const easternIndex = EASTERN_ARABIC_DIGITS.indexOf(digit);
    return easternIndex >= 0 ? String(easternIndex) : digit;
  });
}

/**
 * Normalize barcode / SKU scanner input for lookup.
 * Converts Arabic-Indic digits, strips control and invisible direction characters and whitespace,
 * and keeps Latin letters in a consistent uppercase form.
 */
export function normalizeBarcodeInput(raw: string): string {
  return toWesternDigits(raw)
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, "")
    .trim()
    .toUpperCase();
}

function getCurrencyFractionDigits(
  currency: string,
  locale: string,
): number {
  return (
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2
  );
}

/**
 * Format money stored as integer minor units (for EGP: qirsh).
 * Never pass floating-point major-unit amounts into this helper.
 */
export function formatCurrency(
  amountMinor: number,
  options?: {
    currency?: string;
    locale?: string;
  },
): string {
  if (!Number.isInteger(amountMinor)) {
    throw new Error("Currency amounts must be integer minor units.");
  }

  const currency = options?.currency ?? DEFAULT_CURRENCY;
  const locale = options?.locale ?? DEFAULT_LOCALE;
  const fractionDigits = getCurrencyFractionDigits(currency, locale);
  const divisor = 10 ** fractionDigits;
  const sign = amountMinor < 0 ? -1 : 1;
  const absolute = Math.abs(amountMinor);
  const major = Math.trunc(absolute / divisor);
  const minor = absolute % divisor;
  const majorAmount = sign * (major + minor / divisor);

  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(majorAmount);
}

export function formatDate(
  value: string | Date,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  return new Intl.DateTimeFormat(DEFAULT_LOCALE, {
    timeZone: DEFAULT_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
    ...options,
  }).format(date);
}

export function formatDateOnly(value: string | Date): string {
  return formatDate(value, {
    dateStyle: "medium",
    timeStyle: undefined,
  });
}
