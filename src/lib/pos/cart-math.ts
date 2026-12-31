import { lineTotalMinor as exactLineTotalMinor, subtractMinor } from "@/lib/math";
import type { CartItem } from "./types";

export type CartTotals = {
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  tenderedMinor: number;
  paidMinor: number;
  changeMinor: number;
  remainingMinor: number;
};

export type CartTotalsResult =
  | { ok: true; totals: CartTotals }
  | { ok: false; error: string };

export function lineTotalMinor(unitPriceMinor: number, qty: number): number {
  return exactLineTotalMinor(unitPriceMinor, qty);
}

export function sumCartSubtotal(items: CartItem[]): number {
  return items.reduce(
    (sum, item) => sum + lineTotalMinor(item.unit_price_minor, item.qty),
    0,
  );
}

export function computeCartTotals(input: {
  items: CartItem[];
  discountMinor: number | null;
  tenderedMinor: number | null;
}): CartTotalsResult {
  if (input.discountMinor === null || input.tenderedMinor === null) {
    return { ok: false, error: "أدخل مبالغ صحيحة دون تجاوز الدقة المسموحة." };
  }

  if (input.discountMinor < 0 || input.tenderedMinor < 0) {
    return { ok: false, error: "لا يمكن إدخال مبلغ سالب." };
  }

  const subtotalMinor = sumCartSubtotal(input.items);

  if (input.discountMinor > subtotalMinor) {
    return { ok: false, error: "الخصم لا يمكن أن يتجاوز المجموع الفرعي." };
  }

  const totalMinor = subtractMinor(subtotalMinor, input.discountMinor);
  const paidMinor = Math.min(input.tenderedMinor, totalMinor);
  const changeMinor = Math.max(0, subtractMinor(input.tenderedMinor, totalMinor));
  const remainingMinor = subtractMinor(totalMinor, paidMinor);

  return {
    ok: true,
    totals: {
      subtotalMinor,
      discountMinor: input.discountMinor,
      totalMinor,
      tenderedMinor: input.tenderedMinor,
      paidMinor,
      changeMinor,
      remainingMinor,
    },
  };
}

export function customerRequired(
  paymentMethod: string,
  remainingMinor: number,
): boolean {
  return paymentMethod === "credit" || remainingMinor > 0;
}
