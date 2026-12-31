import { assertMinor } from "@/lib/math";
import { toWesternDigits } from "@/lib/utils";

export const ROUNDING_RULES = ["none", "nearest_0_5", "nearest_1"] as const;
export type RoundingRule = (typeof ROUNDING_RULES)[number];

export const ROUNDING_LABELS: Record<RoundingRule, string> = {
  none: "بدون تقريب",
  nearest_0_5: "لأقرب 0.5",
  nearest_1: "لأقرب 1",
};

export function isRoundingRule(value: unknown): value is RoundingRule {
  return (ROUNDING_RULES as readonly unknown[]).includes(value);
}

function roundingStepMinor(rule: RoundingRule, scale: number): number {
  const unit = 10 ** scale;
  if (rule === "nearest_1") {
    return unit;
  }
  if (rule === "nearest_0_5" && scale > 0) {
    return unit / 2;
  }
  return 0;
}

/**
 * Returns the change applied to the discount so the total lands on a step.
 * The ledger stores total = subtotal - discount, so rounding up is only
 * possible by giving back part of an existing discount. Otherwise the total
 * rounds down, and a positive total is never rounded to zero.
 */
export function roundingAdjustmentMinor(input: {
  subtotalMinor: number;
  discountMinor: number;
  rule: RoundingRule;
  scale: number;
}): number {
  const total = assertMinor(input.subtotalMinor) - assertMinor(input.discountMinor);
  const step = roundingStepMinor(input.rule, input.scale);
  if (step <= 1 || total <= 0 || input.discountMinor < 0) {
    return 0;
  }

  const remainder = total % step;
  if (remainder === 0) {
    return 0;
  }

  const upward = step - remainder;
  if (remainder * 2 >= step && upward <= input.discountMinor) {
    return -upward;
  }

  return total - remainder > 0 ? remainder : 0;
}

export function taxRateToBps(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) {
    return 0;
  }
  return Math.min(10_000, Math.round(rate * 10_000));
}

/** Tax contained in a tax-inclusive total, rounded half-up once per invoice. */
export function includedTaxMinor(totalMinor: number, rate: number): number {
  assertMinor(totalMinor);
  const bps = taxRateToBps(rate);
  if (bps === 0 || totalMinor <= 0) {
    return 0;
  }

  const denominator = 10_000 + bps;
  return Math.floor((totalMinor * bps * 2 + denominator) / (denominator * 2));
}

/** Parses a percentage such as "15" or "7.25" into a 0–1 rate. */
export function parseTaxPercent(raw: string): number | null {
  const normalized = toWesternDigits(raw).trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const [whole, fraction = ""] = normalized.split(".");
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return bps <= 10_000 ? bps / 10_000 : null;
}

export function formatTaxPercent(rate: number): string {
  const bps = taxRateToBps(rate);
  const fraction = String(bps % 100).padStart(2, "0").replace(/0+$/, "");
  return fraction ? `${Math.trunc(bps / 100)}.${fraction}` : String(bps / 100);
}
