import { majorToMinor, minorToDecimalString } from "@/lib/money";

/** Every stored amount and quantity is handled in thousandths, the database precision. */
export const FIXED_SCALE = 3;

export function fixed(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? majorToMinor(value.toFixed(FIXED_SCALE), FIXED_SCALE) : 0;
  }
  if (typeof value === "string" && /^-?\d*(\.\d+)?$/.test(value.trim())) {
    return majorToMinor(value.trim(), FIXED_SCALE);
  }
  return 0;
}

export function decimal(amount: number): string {
  return minorToDecimalString(amount, FIXED_SCALE);
}

export function isDecimal(value: unknown): boolean {
  return (typeof value === "number" && Number.isFinite(value)) ||
    (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim()));
}

/** Rounds half away from zero, like PostgreSQL round(). */
export function roundDiv(numerator: number, denominator: number): number {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  const negative = n < BigInt(0);
  const abs = negative ? -n : n;
  const rounded = Number((abs * BigInt(2) + d) / (d * BigInt(2)));
  return negative ? -rounded : rounded;
}

export function lineTotal(unitPrice: number, qty: number): number {
  return roundDiv(unitPrice * qty, 1000);
}
