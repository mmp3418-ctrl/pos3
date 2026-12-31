import { toWesternDigits } from "./utils";

export function getCurrencyScale(currency: string, locale = "ar-LY"): number {
  return (
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 3
  );
}

export function majorToMinor(
  value: string | number,
  scale: number,
): number {
  const normalized = toWesternDigits(String(value)).trim().replace(",", ".");

  if (!normalized) {
    return 0;
  }

  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [wholePart, fractionPart = ""] = unsigned.split(".");
  const whole = Number.parseInt(wholePart || "0", 10);
  const fraction = Number.parseInt(
    fractionPart.padEnd(scale, "0").slice(0, scale) || "0",
    10,
  );
  const minor = whole * 10 ** scale + fraction;

  return negative ? -minor : minor;
}

export function minorToDecimalString(amountMinor: number, scale: number): string {
  if (!Number.isInteger(amountMinor) || !Number.isInteger(scale) || scale < 0) {
    throw new Error("Currency amounts must be integer minor units.");
  }

  const sign = amountMinor < 0 ? "-" : "";
  const absolute = Math.abs(amountMinor);
  const whole = Math.trunc(absolute / 10 ** scale);
  const fraction = String(absolute % 10 ** scale).padStart(scale, "0");
  return `${sign}${whole}.${fraction}`;
}

export function minorToMajorNumber(amountMinor: number, scale: number): number {
  return Number(minorToDecimalString(amountMinor, scale));
}

export function parseMoneyInput(
  raw: string,
  scale: number,
): number | null {
  const normalized = toWesternDigits(raw).trim().replace(",", ".");

  if (!normalized) {
    return 0;
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }

  const fraction = normalized.split(".")[1] ?? "";
  if (fraction.length > scale) {
    return null;
  }

  return majorToMinor(normalized, scale);
}

export function formatMinorCurrency(
  amountMinor: number,
  currency: string,
  locale = "ar-LY",
): string {
  if (!Number.isInteger(amountMinor)) {
    throw new Error("Currency amounts must be integer minor units.");
  }

  const scale = getCurrencyScale(currency, locale);
  const sign = amountMinor < 0 ? -1 : 1;
  const absolute = Math.abs(amountMinor);
  const whole = Math.trunc(absolute / 10 ** scale);
  const fraction = absolute % 10 ** scale;
  const major = sign * Number(`${whole}.${String(fraction).padStart(scale, "0")}`);

  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  }).format(major);
}
