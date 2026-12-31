import { toWesternDigits } from "@/lib/utils";

export type DiscountMode = "percent" | "amount";

export function parsePercentHundredths(raw: string): number | null {
  const normalized = toWesternDigits(raw).trim().replace(",", ".");

  if (!normalized) {
    return 0;
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const [wholePart, fractionPart = ""] = normalized.split(".");
  const whole = Number.parseInt(wholePart || "0", 10);
  const fraction = Number.parseInt(fractionPart.padEnd(2, "0").slice(0, 2) || "0", 10);
  const hundredths = whole * 100 + fraction;

  if (hundredths < 0 || hundredths > 10_000) {
    return null;
  }

  return hundredths;
}

export function percentDiscountMinor(
  subtotalMinor: number,
  percentHundredths: number,
): number {
  if (!Number.isInteger(subtotalMinor) || !Number.isInteger(percentHundredths)) {
    throw new Error("Percent discounts require integer minor units.");
  }

  const product = subtotalMinor * percentHundredths;
  const base = Math.trunc(product / 10_000);
  const remainder = product % 10_000;
  return remainder * 2 >= 10_000 ? base + 1 : base;
}

export function resolveDiscountMinor(input: {
  mode: DiscountMode;
  raw: string;
  subtotalMinor: number;
  parseAmount: (value: string) => number | null;
}): { ok: true; discountMinor: number } | { ok: false; error: string } {
  if (input.mode === "percent") {
    const hundredths = parsePercentHundredths(input.raw);
    if (hundredths === null) {
      return { ok: false, error: "أدخل نسبة خصم صحيحة بين 0 و 100." };
    }

    const discountMinor = percentDiscountMinor(input.subtotalMinor, hundredths);
    if (discountMinor > input.subtotalMinor) {
      return { ok: false, error: "الخصم لا يمكن أن يتجاوز المجموع الفرعي." };
    }

    return { ok: true, discountMinor };
  }

  const amount = input.parseAmount(input.raw);
  if (amount === null) {
    return { ok: false, error: "أدخل مبلغ خصم صحيحًا دون تجاوز دقة العملة." };
  }

  if (amount < 0 || amount > input.subtotalMinor) {
    return { ok: false, error: "الخصم لا يمكن أن يتجاوز المجموع الفرعي." };
  }

  return { ok: true, discountMinor: amount };
}
