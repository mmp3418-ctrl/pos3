import { getCurrencyScale, majorToMinor, minorToDecimalString } from "@/lib/money";
import { refundLineTotalMinor } from "@/lib/sales/refund-math";
import { qtyToMilli } from "@/lib/qty";

export function assertMinor(amountMinor: number, label = "amount"): number {
  if (!Number.isInteger(amountMinor)) {
    throw new Error(`${label} must be an integer minor-unit value.`);
  }

  return amountMinor;
}

export function addMinor(...amounts: number[]): number {
  return amounts.reduce((sum, amount) => sum + assertMinor(amount), 0);
}

export function subtractMinor(left: number, right: number): number {
  return assertMinor(left) - assertMinor(right);
}

export function minMinor(left: number, right: number): number {
  return Math.min(assertMinor(left), assertMinor(right));
}

export function maxMinor(left: number, right: number): number {
  return Math.max(assertMinor(left), assertMinor(right));
}

/**
 * Round a major-unit amount to the currency scale using integer minor units.
 * LYD uses 3 decimal places in this store; callers must pass the live scale.
 */
export function roundMoney(
  amountMajor: string | number,
  scale: number,
): number {
  return majorToMinor(amountMajor, scale);
}

export function roundMoneyToScale(
  amountMinor: number,
  fromScale: number,
  toScale: number,
): number {
  assertMinor(amountMinor);
  if (fromScale === toScale) {
    return amountMinor;
  }

  const decimal = minorToDecimalString(amountMinor, fromScale);
  return majorToMinor(decimal, toScale);
}

export function taxMinor(netMinor: number, taxRate: number): number {
  assertMinor(netMinor);
  if (!Number.isFinite(taxRate) || taxRate <= 0) {
    return 0;
  }

  const rateBps = Math.round(taxRate * 10_000);
  const product = netMinor * rateBps;
  const base = Math.trunc(product / 10_000);
  const remainder = product % 10_000;
  return remainder * 2 >= 10_000 ? base + 1 : base;
}

export function lineTotalMinor(unitPriceMinor: number, qty: number): number {
  if (!Number.isInteger(unitPriceMinor) || !Number.isInteger(qty)) {
    throw new Error("Line totals require integer minor units and integer quantities.");
  }

  return unitPriceMinor * qty;
}

export function fractionalLineTotalMinor(
  unitPriceMinor: number,
  qty: string | number,
): number {
  return refundLineTotalMinor(unitPriceMinor, qtyToMilli(qty));
}

export function expectedCashMinor(input: {
  openingCashMinor: number;
  cashSalesMinor: number;
  cashExpensesMinor: number;
}): number {
  return (
    assertMinor(input.openingCashMinor) +
    assertMinor(input.cashSalesMinor) -
    assertMinor(input.cashExpensesMinor)
  );
}

export function cashDifferenceMinor(
  actualCashMinor: number,
  expectedCashMinorValue: number,
): number {
  return assertMinor(actualCashMinor) - assertMinor(expectedCashMinorValue);
}

export function cogsMinor(unitCostMinor: number, qty: number): number {
  return lineTotalMinor(unitCostMinor, qty);
}

export function validateCheckoutTotals(input: {
  items: Array<{ unit_price_minor: number; qty: number }>;
  discountMinor: number;
  tenderedMinor: number;
  submittedPaidMinor: number;
}): { ok: true } | { ok: false; error: string } {
  const subtotalMinor = input.items.reduce(
    (sum, item) => sum + lineTotalMinor(item.unit_price_minor, item.qty),
    0,
  );

  if (input.discountMinor < 0 || input.discountMinor > subtotalMinor) {
    return { ok: false, error: "الخصم غير صالح مقارنة بإجمالي السلة." };
  }

  const totalMinor = subtotalMinor - input.discountMinor;
  const paidMinor = Math.min(input.tenderedMinor, totalMinor);

  if (paidMinor !== input.submittedPaidMinor) {
    return { ok: false, error: "المبلغ المحتسب لا يطابق إجمالي السلة قبل الإرسال." };
  }

  return { ok: true };
}

export function currencyScaleFor(currency: string, locale = "ar-LY"): number {
  return getCurrencyScale(currency, locale);
}
