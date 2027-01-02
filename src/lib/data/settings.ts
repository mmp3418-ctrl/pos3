import type { AppDb } from "@/lib/data/db";
import { kvGet, readOfflineStoreSettings } from "@/lib/offline-db";
import { isOnline } from "@/lib/offline/connectivity";
import {
  DEFAULT_ENABLED_ROUTES,
  resolveEnabledRoutes,
  type EnabledRoutes,
} from "@/lib/settings/enabled-routes";
import { fetchSettingsRow } from "@/lib/settings/canonical-row";
import {
  hydrateLocalSettings,
  isAbandonedSetup,
  localSettingsOverlay,
  readLocalSettings,
  readSetting,
  settingsColumn,
} from "@/lib/settings/local-store";
import { guardSettingsPatch, settingsTime } from "@/lib/settings/reconcile";
import { normalizeCurrencyCode } from "@/lib/settings/currency";
import { POS3_STORE_NAME } from "@/lib/pos3/schema";
import { expandSettingsRow } from "@/lib/pos3/rows";
import {
  DEFAULT_STORE_OPTIONS,
  normalizeStoreOptions,
  validateStoreOptions,
  withOptionAliases,
  type StoreOptions,
} from "@/lib/settings/options";
import {
  loadLocalSetupFlag,
  parseSetupFlag,
  resolveSetupCompleted,
} from "@/lib/setup/state";
import {
  DEFAULT_COLOR_MODE,
  DEFAULT_STORE_THEME,
  isAccentHex,
  isColorMode,
  type ColorMode,
  isThemePalette,
  resolveStoreTheme,
  type ThemePalette,
} from "@/lib/settings/theme";

export type DiscountMode = "percent" | "amount";

export type LiveStoreSettings = StoreOptions & {
  setup_completed: boolean;
  setup_tracked: boolean;
  color_mode: ColorMode;
  /** Whether the database stores color_mode for every device. */
  color_mode_shared?: boolean;
  id: string | boolean;
  updated_at?: string | null;
  /** Built-in defaults shown because no saved settings could be read. */
  uninitialized?: boolean;
  store_name: string;
  logo_url: string | null;
  currency_code: string;
  locale: string;
  timezone: string;
  phone: string | null;
  address: string | null;
  tax_rate: number;
  receipt_header: string | null;
  receipt_footer: string | null;
  auto_print_receipt: boolean;
  default_discount_type: DiscountMode;
  low_stock_threshold: number;
  barcode_prefix: string;
  invoice_prefix: string;
  invoice_header: string | null;
  invoice_footer: string | null;
  show_discount_on_invoice: boolean;
  show_tax_on_invoice: boolean;
  session_lock_minutes: number;
  enabled_routes: EnabledRoutes;
  theme_palette: ThemePalette;
  theme_accent: string;
};

export const DEFAULT_STORE_SETTINGS: LiveStoreSettings = {
  ...DEFAULT_STORE_OPTIONS,
  setup_completed: true,
  setup_tracked: false,
  color_mode: DEFAULT_COLOR_MODE,
  id: true,
  store_name: POS3_STORE_NAME,
  logo_url: null,
  currency_code: "LYD",
  locale: "ar-LY",
  timezone: "Africa/Tripoli",
  phone: null,
  address: null,
  tax_rate: 0,
  receipt_header: null,
  receipt_footer: null,
  auto_print_receipt: true,
  default_discount_type: "amount",
  low_stock_threshold: 5,
  barcode_prefix: "200",
  invoice_prefix: "INV-",
  invoice_header: null,
  invoice_footer: null,
  show_discount_on_invoice: true,
  show_tax_on_invoice: false,
  session_lock_minutes: 0,
  enabled_routes: DEFAULT_ENABLED_ROUTES,
  theme_palette: DEFAULT_STORE_THEME.theme_palette,
  theme_accent: DEFAULT_STORE_THEME.theme_accent,
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  return fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asDiscountMode(value: unknown): DiscountMode {
  return value === "percent" || value === "percentage" ? "percent" : "amount";
}

/** Fills fields that older cached settings do not carry. */
export function withSettingsDefaults(settings: LiveStoreSettings): LiveStoreSettings {
  return {
    ...DEFAULT_STORE_SETTINGS,
    ...settings,
    ...normalizeStoreOptions(settings),
    currency_code: normalizeCurrencyCode(settings.currency_code),
    color_mode: isColorMode(settings.color_mode) ? settings.color_mode : DEFAULT_COLOR_MODE,
  };
}

export function mapSettingsRow(source: Record<string, unknown>): LiveStoreSettings {
  // Only migration 018 adds this column, together with the setup functions.
  const tracked =
    parseSetupFlag(source.setup_completed) !== null && "setup_recreate_admin" in source;
  const row: Record<string, unknown> = expandSettingsRow({ ...source });
  for (const key of Object.keys(DEFAULT_STORE_SETTINGS)) {
    if (!(key in row) && settingsColumn(key, source)) {
      row[key] = readSetting(key, source);
    }
  }
  const overlay = localSettingsOverlay(source, readLocalSettings());
  Object.assign(row, overlay);

  const rawTaxRate = asNumber(row.tax_rate, 0);
  const taxRate = rawTaxRate > 1 ? rawTaxRate / 100 : rawTaxRate;
  const showTax = asBoolean(row.show_tax_on_invoice, false);
  const options = normalizeStoreOptions(withOptionAliases(row), {
    ...DEFAULT_STORE_OPTIONS,
    tax_enabled: taxRate > 0 && showTax,
  });

  return {
    ...options,
    setup_completed: resolveSetupCompleted(row.setup_completed, null),
    setup_tracked: tracked,
    color_mode: isColorMode(row.color_mode) ? row.color_mode : DEFAULT_COLOR_MODE,
    color_mode_shared: isColorMode(source.color_mode),
    id: typeof row.id === "string" || typeof row.id === "boolean" ? row.id : true,
    updated_at: asString(row.updated_at),
    store_name:
      asString(row.store_name)?.trim() ||
      asString(row.name)?.trim() ||
      DEFAULT_STORE_SETTINGS.store_name,
    logo_url: asString(row.logo_url),
    currency_code: normalizeCurrencyCode(asString(row.currency_code) ?? asString(row.currency)),
    locale: asString(row.locale)?.trim() || DEFAULT_STORE_SETTINGS.locale,
    timezone: asString(row.timezone)?.trim() || DEFAULT_STORE_SETTINGS.timezone,
    phone: asString(row.phone),
    address: asString(row.address),
    tax_rate: taxRate,
    receipt_header: asString(row.receipt_header),
    receipt_footer: asString(row.receipt_footer),
    auto_print_receipt: asBoolean(row.auto_print_receipt, true),
    default_discount_type: asDiscountMode(row.default_discount_type),
    low_stock_threshold: asNumber(row.low_stock_threshold, 5),
    barcode_prefix: asString(row.barcode_prefix)?.trim() || "200",
    invoice_prefix: asString(row.invoice_prefix)?.trim() || "INV-",
    invoice_header: asString(row.invoice_header),
    invoice_footer: asString(row.invoice_footer),
    show_discount_on_invoice: asBoolean(row.show_discount_on_invoice, true),
    show_tax_on_invoice: showTax,
    session_lock_minutes: Math.max(0, Math.floor(asNumber(row.session_lock_minutes, 0))),
    enabled_routes: resolveEnabledRoutes(row.enabled_routes),
    ...resolveStoreTheme(row.theme_palette, row.theme_accent),
  };
}

/** Settings saved on this device, or null when it holds none. */
export async function loadSavedSettings(): Promise<LiveStoreSettings | null> {
  const [cached, stored] = await Promise.all([readOfflineStoreSettings<LiveStoreSettings>(), hydrateLocalSettings()]);
  const record = stored && !isAbandonedSetup(stored) ? stored : null;
  if (cached?.store_name && !cached.uninitialized) {
    const newer = record && (settingsTime(record.updated_at) ?? 0) > (settingsTime(cached.updated_at) ?? 0);
    const edits = record ? { ...(newer ? guardSettingsPatch(record.settings, cached) : {}), ...localSettingsOverlay(cached, record) } : {};
    return withSettingsDefaults({
      ...cached,
      ...edits,
      updated_at: newer ? record.updated_at : (cached.updated_at ?? null),
      setup_completed: cached.setup_completed || record?.setup_completed === true,
    });
  }
  const mirrored = await kvGet<Record<string, unknown>>("mirror.settings");
  if (mirrored && typeof mirrored === "object" && (asString(mirrored.store_name) || asString(mirrored.name))) {
    return mapSettingsRow(mirrored);
  }
  if (record && asString(record.settings.store_name)) {
    return {
      ...mapSettingsRow({ ...record.settings, updated_at: record.updated_at }),
      color_mode_shared: false,
      setup_completed: record.setup_completed || resolveSetupCompleted(undefined, loadLocalSetupFlag()),
      setup_tracked: false,
    };
  }
  return null;
}

/** Keeps loaded settings when a later read produced only defaults. */
export function preferSavedSettings(current: LiveStoreSettings, next: LiveStoreSettings): LiveStoreSettings {
  return next.uninitialized && current.store_name && !current.uninitialized ? current : next;
}

export async function loadStoreSettings(db: AppDb): Promise<LiveStoreSettings> {
  if (typeof window !== "undefined" && !isOnline()) {
    const saved = await loadSavedSettings();
    if (saved) {
      return saved;
    }
  }
  const [result, record] = await Promise.all([fetchSettingsRow(db), hydrateLocalSettings()]);

  if (!result.error && result.data) {
    return mapSettingsRow(result.data);
  }
  if (result.error) {
    console.warn("store settings read failed", result.error.message);
  }
  const saved = await loadSavedSettings();
  if (saved) {
    return saved;
  }

  return {
    ...mapSettingsRow(record && !isAbandonedSetup(record) ? record.settings : {}),
    setup_completed: resolveSetupCompleted(undefined, loadLocalSetupFlag()),
    setup_tracked: false,
    uninitialized: true,
  };
}

/** Returns null when the database cannot be read. */
export async function readSettingsRow(db: AppDb): Promise<Record<string, unknown> | null> {
  const result = await fetchSettingsRow(db);
  return result.error ? null : result.data;
}

export type StoreSettingsUpdate = Partial<StoreOptions> & {
  setup_completed?: boolean;
  color_mode?: ColorMode;
  store_name?: string;
  logo_url?: string | null;
  phone?: string | null;
  address?: string | null;
  currency_code?: string;
  locale?: string;
  timezone?: string;
  tax_rate?: number;
  receipt_header?: string | null;
  receipt_footer?: string | null;
  auto_print_receipt?: boolean;
  default_discount_type?: DiscountMode;
  low_stock_threshold?: number;
  barcode_prefix?: string;
  invoice_prefix?: string;
  invoice_header?: string | null;
  invoice_footer?: string | null;
  show_discount_on_invoice?: boolean;
  show_tax_on_invoice?: boolean;
  session_lock_minutes?: number;
  enabled_routes?: EnabledRoutes;
  theme_palette?: ThemePalette;
  theme_accent?: string;
  hardware_config?: Record<string, unknown>;
};

/** Returns a message for the first invalid value, or null. */
export function validateStoreSettings(payload: StoreSettingsUpdate): string | null {
  const name = payload.store_name?.trim();
  if (payload.store_name !== undefined && !name) {
    return "أدخل اسم المتجر.";
  }

  if (
    payload.currency_code !== undefined &&
    !/^[A-Z]{3}$/.test(payload.currency_code)
  ) {
    return "رمز العملة يجب أن يكون ثلاثة أحرف لاتينية.";
  }

  if (
    payload.tax_rate !== undefined &&
    (!Number.isFinite(payload.tax_rate) || payload.tax_rate < 0 || payload.tax_rate > 1)
  ) {
    return "نسبة الضريبة يجب أن تكون بين 0 و 1.";
  }

  if (
    payload.low_stock_threshold !== undefined &&
    (!Number.isFinite(payload.low_stock_threshold) || payload.low_stock_threshold < 0)
  ) {
    return "حد المخزون المنخفض يجب أن يكون صفرًا أو أكثر.";
  }

  if (
    payload.barcode_prefix !== undefined &&
    !/^[0-9A-Z]{1,8}$/.test(payload.barcode_prefix)
  ) {
    return "بادئة الباركود يجب أن تكون أرقامًا أو حروفًا لاتينية قصيرة.";
  }

  if (
    payload.invoice_prefix !== undefined &&
    !/^[A-Z0-9-]{1,12}$/.test(payload.invoice_prefix)
  ) {
    return "بادئة رقم الفاتورة يجب أن تكون حروفًا أو أرقامًا قصيرة.";
  }

  if (
    payload.session_lock_minutes !== undefined &&
    (!Number.isFinite(payload.session_lock_minutes) ||
      payload.session_lock_minutes < 0 ||
      payload.session_lock_minutes > 240)
  ) {
    return "مهلة قفل الشاشة يجب أن تكون بين 0 و 240 دقيقة.";
  }

  if (payload.theme_palette !== undefined && !isThemePalette(payload.theme_palette)) {
    return "اختر لون واجهة صالحًا.";
  }

  if (
    payload.theme_palette === "custom" &&
    payload.theme_accent !== undefined &&
    !isAccentHex(payload.theme_accent)
  ) {
    return "أدخل لونًا مخصصًا بصيغة #RRGGBB.";
  }

  return validateStoreOptions(payload);
}
