import { normalizeCurrencyCode } from "@/lib/settings/currency";

export type SettingsPatch = Record<string, unknown>;

/** Other column names the same settings are stored under. */
export const SETTINGS_COLUMN_ALIASES: Record<string, string> = {
  store_name: "name",
  currency_code: "currency",
  business_activity: "business_category",
  rounding_rule: "rounding_mode",
  show_sku_on_receipt: "show_barcode_on_receipt",
  session_lock_minutes: "auto_lock_minutes",
  theme_palette: "theme_key",
  theme_accent: "accent_hex",
};

/** Names used by the compact schema. */
export const COMPACT_ALIASES: Record<string, string> = {
  business_activity: "activity_type",
  default_discount_type: "default_discount_mode",
};

export const DEFAULT_ACTIVITY = "general";

/** Settings kept in step between the database and this device. */
export const SYNCED_SETTINGS = [
  "store_name", "business_activity", "phone", "address", "currency_code", "logo_url", "locale", "timezone",
  "tax_rate", "tax_enabled", "rounding_rule", "low_stock_alert_enabled", "low_stock_threshold", "receipt_copies",
  "show_sku_on_receipt", "receipt_header", "receipt_footer", "invoice_header", "invoice_footer", "invoice_prefix",
  "barcode_prefix", "auto_print_receipt", "default_discount_type", "show_discount_on_invoice", "show_tax_on_invoice",
  "session_lock_minutes", "enabled_routes", "theme_palette", "theme_accent", "color_mode",
] as const;

/** The column of `row` that holds a setting, if any. */
export function settingsColumn(key: string, row: SettingsPatch): string | null {
  return [key, SETTINGS_COLUMN_ALIASES[key], COMPACT_ALIASES[key]].find((column) => column && column in row) ?? null;
}

/** Reads a setting from `row` under whichever name it is stored. */
export function readSetting(key: string, row: SettingsPatch): unknown {
  const column = settingsColumn(key, row);
  if (!column) {
    return undefined;
  }
  const value = row[column];
  if (key === "currency_code") {
    return normalizeCurrencyCode(value);
  }
  if (key === "business_activity" && value === DEFAULT_ACTIVITY) {
    return null;
  }
  return value;
}

/** Values to write straight into `row`, leaving out settings it has no column for. */
export function toSettingsColumns(patch: SettingsPatch, row: SettingsPatch): SettingsPatch {
  const columns: SettingsPatch = {};
  for (const [key, value] of Object.entries(patch)) {
    const column = settingsColumn(key, row);
    if (column && column !== "id") {
      columns[column] = value === null && column === "activity_type" ? DEFAULT_ACTIVITY : value;
    }
  }
  return columns;
}

/** Every synced setting `row` stores, under the app's names. */
export function settingsSnapshot(row: SettingsPatch): SettingsPatch {
  const snapshot: SettingsPatch = {};
  for (const key of SYNCED_SETTINGS) {
    if (settingsColumn(key, row)) {
      snapshot[key] = readSetting(key, row);
    }
  }
  return snapshot;
}
