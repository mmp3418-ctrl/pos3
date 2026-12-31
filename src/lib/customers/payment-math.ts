export function isCollectionAmountValid(
  amountMinor: number,
  balanceMinor: number,
): boolean {
  return (
    Number.isInteger(amountMinor) &&
    Number.isInteger(balanceMinor) &&
    amountMinor > 0 &&
    balanceMinor > 0 &&
    amountMinor <= balanceMinor
  );
}

export function allocateCustomerPayment(
  remainingBalances: number[],
  paymentMinor: number,
): number[] {
  let left = paymentMinor;

  return remainingBalances.map((remaining) => {
    if (left <= 0 || remaining <= 0) {
      return 0;
    }

    const applied = Math.min(left, remaining);
    left -= applied;
    return applied;
  });
}
