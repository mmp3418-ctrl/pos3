export function remainingRefundableMilli(
  soldMilli: number,
  refundedMilli: number,
): number {
  return Math.max(0, soldMilli - refundedMilli);
}

export function isRefundQtyValid(
  requestedMilli: number,
  remainingMilli: number,
): boolean {
  return (
    Number.isInteger(requestedMilli) &&
    requestedMilli > 0 &&
    requestedMilli <= remainingMilli
  );
}

export function refundLineTotalMinor(
  unitPriceMinor: number,
  qtyMilli: number,
): number {
  if (!Number.isInteger(unitPriceMinor) || !Number.isInteger(qtyMilli)) {
    throw new Error("Refund line totals require integer minor units.");
  }

  const product = unitPriceMinor * qtyMilli;
  const base = Math.trunc(product / 1000);
  const remainder = product % 1000;
  return remainder * 2 >= 1000 ? base + 1 : base;
}

export function allocateRefundDiscount(
  saleSubtotalMinor: number,
  saleDiscountMinor: number,
  refundSubtotalMinor: number,
): number {
  if (saleSubtotalMinor <= 0 || refundSubtotalMinor <= 0 || saleDiscountMinor <= 0) {
    return 0;
  }

  return Math.min(
    refundSubtotalMinor,
    Math.round((saleDiscountMinor * refundSubtotalMinor) / saleSubtotalMinor),
  );
}
