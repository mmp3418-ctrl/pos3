import { majorToMinor, minorToDecimalString, parseMoneyInput } from "./money";
import { toWesternDigits } from "./utils";

export const QTY_SCALE = 3;

export function qtyToMilli(value: string | number): number {
  return majorToMinor(value, QTY_SCALE);
}

export function milliToQtyString(qtyMilli: number): string {
  return minorToDecimalString(qtyMilli, QTY_SCALE);
}

export function parseQtyInput(raw: string): number | null {
  return parseMoneyInput(raw, QTY_SCALE);
}

export function parseSignedQtyInput(raw: string): number | null {
  const normalized = toWesternDigits(raw).trim().replace(",", ".");

  if (!normalized) {
    return 0;
  }

  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const parsed = parseMoneyInput(unsigned, QTY_SCALE);

  if (parsed === null) {
    return null;
  }

  return negative ? -parsed : parsed;
}

export function formatQty(qtyMilli: number): string {
  if (!Number.isInteger(qtyMilli)) {
    throw new Error("Quantities must be integer thousandths.");
  }

  const sign = qtyMilli < 0 ? "-" : "";
  const absolute = Math.abs(qtyMilli);
  const whole = Math.trunc(absolute / 10 ** QTY_SCALE);
  const fraction = absolute % 10 ** QTY_SCALE;

  if (fraction === 0) {
    return `${sign}${whole}`;
  }

  return `${sign}${whole}.${String(fraction).padStart(QTY_SCALE, "0").replace(/0+$/, "")}`;
}
