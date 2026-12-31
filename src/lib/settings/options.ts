import { isRoundingRule, type RoundingRule } from "@/lib/pricing";

export const MAX_RECEIPT_COPIES = 5;
export const MAX_ACTIVITY_LENGTH = 60;

export type StoreOptions = {
  business_activity: string | null;
  tax_enabled: boolean;
  rounding_rule: RoundingRule;
  low_stock_alert_enabled: boolean;
  receipt_copies: number;
  show_sku_on_receipt: boolean;
};

export const STORE_OPTION_KEYS = [
  "business_activity",
  "tax_enabled",
  "rounding_rule",
  "low_stock_alert_enabled",
  "receipt_copies",
  "show_sku_on_receipt",
] as const satisfies ReadonlyArray<keyof StoreOptions>;

export const DEFAULT_STORE_OPTIONS: StoreOptions = {
  business_activity: null,
  tax_enabled: false,
  rounding_rule: "none",
  low_stock_alert_enabled: false,
  receipt_copies: 1,
  show_sku_on_receipt: false,
};

/** Column names used by databases where these settings were added by hand. */
export const OPTION_COLUMN_ALIASES: Record<string, string> = {
  business_activity: "business_category",
  rounding_rule: "rounding_mode",
  show_sku_on_receipt: "show_barcode_on_receipt",
};

const ROUNDING_ALIASES: Record<string, RoundingRule> = {
  "nearest_0.5": "nearest_0_5",
  "0.5": "nearest_0_5",
  half: "nearest_0_5",
  "1": "nearest_1",
  nearest: "nearest_1",
  whole: "nearest_1",
};

export function withOptionAliases(row: Record<string, unknown>): Record<string, unknown> {
  const mapped = { ...row };
  for (const [key, alias] of Object.entries(OPTION_COLUMN_ALIASES)) {
    if (!(key in row) && alias in row) {
      mapped[key] = row[alias];
    }
  }
  if (typeof mapped.rounding_rule === "string" && !isRoundingRule(mapped.rounding_rule)) {
    mapped.rounding_rule = ROUNDING_ALIASES[mapped.rounding_rule];
  }
  return mapped;
}

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function isReceiptCopies(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_RECEIPT_COPIES
  );
}

export function normalizeStoreOptions(
  source: Partial<Record<keyof StoreOptions, unknown>> | null | undefined,
  fallback: StoreOptions = DEFAULT_STORE_OPTIONS,
): StoreOptions {
  const row = source ?? {};
  return {
    business_activity:
      "business_activity" in row && row.business_activity !== undefined
        ? text(row.business_activity, MAX_ACTIVITY_LENGTH)
        : fallback.business_activity,
    tax_enabled: flag(row.tax_enabled, fallback.tax_enabled),
    rounding_rule: isRoundingRule(row.rounding_rule) ? row.rounding_rule : fallback.rounding_rule,
    low_stock_alert_enabled: flag(row.low_stock_alert_enabled, fallback.low_stock_alert_enabled),
    receipt_copies: isReceiptCopies(row.receipt_copies) ? row.receipt_copies : fallback.receipt_copies,
    show_sku_on_receipt: flag(row.show_sku_on_receipt, fallback.show_sku_on_receipt),
  };
}

export function validateStoreOptions(options: Partial<StoreOptions>): string | null {
  if (options.rounding_rule !== undefined && !isRoundingRule(options.rounding_rule)) {
    return "اختر قاعدة تقريب صالحة.";
  }
  if (options.receipt_copies !== undefined && !isReceiptCopies(options.receipt_copies)) {
    return `عدد نسخ الإيصال يجب أن يكون بين 1 و ${MAX_RECEIPT_COPIES}.`;
  }
  if ((options.business_activity?.trim().length ?? 0) > MAX_ACTIVITY_LENGTH) {
    return `نشاط المحل يجب ألا يتجاوز ${MAX_ACTIVITY_LENGTH} حرفًا.`;
  }
  return null;
}

export function effectiveTaxRate(settings: {
  tax_enabled?: boolean;
  tax_rate: number;
}): number {
  return settings.tax_enabled && settings.tax_rate > 0 ? settings.tax_rate : 0;
}
