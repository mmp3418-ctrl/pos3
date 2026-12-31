import { CANONICAL_SETTINGS_ID } from "@/lib/settings/canonical-row";
import {
  COMPACT_ALIASES,
  DEFAULT_ACTIVITY,
  SETTINGS_COLUMN_ALIASES,
  SYNCED_SETTINGS,
  readSetting,
  settingsColumn,
  settingsSnapshot,
  toSettingsColumns,
  type SettingsPatch,
} from "@/lib/settings/columns";
import { normalizeCurrencyCode } from "@/lib/settings/currency";
import { withOptionAliases } from "@/lib/settings/options";

export const PROTECTED_SETTINGS = ["store_name", "business_activity", "phone", "address", "currency_code"] as const;
export type ProtectedSetting = (typeof PROTECTED_SETTINGS)[number];

const PLACEHOLDER_NAMES = new Set(["متجري", "متجر", "متجر المنظومة", "my store", "store", "default"]);
const DEFAULT_CURRENCY = "LYD";
const UNTOUCHED_COLUMNS = new Set(["id", "created_at", "updated_at", "setup_completed", "setup_recreate_admin"]);

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function isProtectedSetting(key: string): key is ProtectedSetting {
  return (PROTECTED_SETTINGS as readonly string[]).includes(key);
}

/** Empty values, placeholder store names and the placeholder activity. */
export function isBlankSetting(key: string, value: unknown): boolean {
  const clean = text(value);
  if (!clean) {
    return true;
  }
  if (key === "store_name") {
    return PLACEHOLDER_NAMES.has(clean.toLowerCase());
  }
  return key === "business_activity" && clean.toLowerCase() === DEFAULT_ACTIVITY;
}

/** Whether `next` would erase a saved identity value. */
export function erasesSetting(key: string, next: unknown, saved: unknown): boolean {
  return isProtectedSetting(key) && isBlankSetting(key, next) && !isBlankSetting(key, saved);
}

/** Drops changes that would erase saved identity values or reopen setup. */
export function guardSettingsPatch(patch: SettingsPatch, saved: SettingsPatch): SettingsPatch {
  const guarded: SettingsPatch = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === "id" || key === "updated_at" || value === undefined) {
      continue;
    }
    if (key === "setup_completed" && value !== true) {
      continue;
    }
    if (erasesSetting(key, value, saved[key]) || ((key === "store_name" || key === "currency_code") && !text(value))) {
      continue;
    }
    guarded[key] = value;
  }
  return guarded;
}

const PROTECTED_LABELS: Record<ProtectedSetting, string> = {
  store_name: "اسم المنشأة",
  business_activity: "نشاط المحل",
  phone: "الهاتف",
  address: "العنوان",
  currency_code: "العملة",
};

/** The fields of a form that differ from what it was loaded with. */
export function changedSettings<T extends SettingsPatch>(
  form: T,
  loaded: SettingsPatch,
): { changes: Partial<T>; error: string | null } {
  const changes: SettingsPatch = {};
  for (const [key, value] of Object.entries(form)) {
    if (sameSetting(key, value, loaded[key])) {
      continue;
    }
    if (isProtectedSetting(key) && erasesSetting(key, value, loaded[key])) {
      return { changes: {}, error: `لا يمكن إفراغ حقل «${PROTECTED_LABELS[key]}» أو إعادته إلى القيمة الافتراضية. أدخل قيمة جديدة.` };
    }
    changes[key] = value;
  }
  return { changes: changes as Partial<T>, error: null };
}

/** Fresh settings for an open form. Fields edited since `loaded` keep the edit. */
export function mergeSettingsForm<T extends SettingsPatch>(form: T, loaded: SettingsPatch, next: T): T {
  const merged: SettingsPatch = { ...next };
  for (const [key, value] of Object.entries(form)) {
    if (key !== "updated_at" && key in loaded && !sameSetting(key, value, loaded[key])) {
      merged[key] = value;
    }
  }
  return merged as T;
}

/** Schemas installed by this app's migrations own their reset and sync functions. */
export function isManagedSettingsRow(row: SettingsPatch): boolean {
  return "setup_recreate_admin" in row || row.setup_tracked === true;
}

/** A row that still holds the values a new database starts with. */
export function isDefaultIdentity(settings: SettingsPatch): boolean {
  return ["store_name", "business_activity", "phone", "address"].every((key) => isBlankSetting(key, settings[key]));
}

function comparable(key: string, value: unknown): unknown {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
    return null;
  }
  if (key === "currency_code") {
    return normalizeCurrencyCode(value);
  }
  if (key === "business_activity" && value === DEFAULT_ACTIVITY) {
    return null;
  }
  if (key === "rounding_rule") {
    return withOptionAliases({ rounding_rule: value }).rounding_rule ?? "none";
  }
  if (key === "default_discount_type") {
    return value === "percent" || value === "percentage" ? "percent" : "amount";
  }
  if (key === "tax_rate") {
    const rate = Number(value);
    // Some tables keep two decimals.
    return Math.round((rate > 1 ? rate / 100 : rate) * 100);
  }
  if (typeof value === "object") {
    return JSON.stringify(value, Object.keys(value).sort());
  }
  return typeof value === "string" ? value.trim() : value;
}

export function sameSetting(key: string, a: unknown, b: unknown): boolean {
  const left = comparable(key, a);
  const right = comparable(key, b);
  if ((typeof left === "number" || typeof right === "number") && left !== null && right !== null) {
    return Number(left) === Number(right);
  }
  return left === right;
}

/** Milliseconds since the epoch, or null for a missing or unreadable time. */
export function settingsTime(value: unknown): number | null {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

/** A device time that always follows the times already seen. */
export function nextSettingsTime(...seen: unknown[]): string {
  const floor = Math.max(0, ...seen.map((value) => (settingsTime(value) ?? 0) + 1));
  return new Date(Math.max(Date.now(), floor)).toISOString();
}

/** Sends each value under every known column name. */
export function toSettingsPayload(patch: SettingsPatch): SettingsPatch {
  const payload: SettingsPatch = { ...patch };
  for (const [key, alias] of Object.entries(SETTINGS_COLUMN_ALIASES)) {
    if (key in patch) {
      payload[alias] = key === "business_activity" ? (patch[key] ?? "") : patch[key];
    }
  }
  if ("business_activity" in patch) {
    payload.activity_type = text(patch.business_activity) || DEFAULT_ACTIVITY;
  }
  if ("default_discount_type" in patch) {
    payload.default_discount_mode = patch.default_discount_type;
  }
  return payload;
}

/**
 * The whole settings row with `patch` applied. Sync functions of unknown
 * origin may reset any field a payload leaves out.
 */
export function fullSettingsPayload(row: SettingsPatch, patch: SettingsPatch, completed: boolean): SettingsPatch {
  const payload: SettingsPatch = {};
  for (const [column, value] of Object.entries(row)) {
    if (!UNTOUCHED_COLUMNS.has(column)) {
      payload[column] = value;
    }
  }
  for (const key of SYNCED_SETTINGS) {
    const column = settingsColumn(key, row);
    if (!column) {
      continue;
    }
    const raw = row[column];
    payload[key] = key === "currency_code" ? normalizeCurrencyCode(raw) : raw;
    for (const alias of [SETTINGS_COLUMN_ALIASES[key], COMPACT_ALIASES[key]]) {
      if (alias && !(alias in payload)) {
        payload[alias] = raw;
      }
    }
  }
  for (const [key, value] of Object.entries(toSettingsPayload(patch))) {
    if (UNTOUCHED_COLUMNS.has(key)) {
      continue;
    }
    const stored = key in row ? row[key] : payload[key];
    payload[key] = value === null && typeof stored === "string" ? "" : value;
  }
  if ("currency_code" in patch && "currency" in row && normalizeCurrencyCode(row.currency) === patch.currency_code && text(row.currency)) {
    payload.currency = row.currency;
  }
  payload.id = typeof row.id === "string" ? row.id : CANONICAL_SETTINGS_ID;
  if (completed || row.setup_completed === true || patch.setup_completed === true) {
    payload.setup_completed = true;
  }
  return payload;
}

/** Columns of `after` that differ from `before` with `patch` applied. */
export function unappliedColumns(before: SettingsPatch, after: SettingsPatch, patch: SettingsPatch): SettingsPatch {
  const expected: SettingsPatch = {};
  for (const [column, value] of Object.entries(before)) {
    if (!UNTOUCHED_COLUMNS.has(column)) {
      expected[column] = value;
    }
  }
  Object.assign(expected, toSettingsColumns(patch, before));
  if (before.setup_completed === true) {
    expected.setup_completed = true;
  }
  const names = new Map<string, string>();
  for (const key of SYNCED_SETTINGS) {
    const column = settingsColumn(key, before);
    if (column) {
      names.set(column, key);
    }
  }
  const missing: SettingsPatch = {};
  for (const [column, value] of Object.entries(expected)) {
    if (column in after && !sameSetting(names.get(column) ?? column, value, after[column])) {
      missing[column] = value;
    }
  }
  return missing;
}

/** Settings of `patch` that `row` does not hold. */
export function unappliedSettings(patch: SettingsPatch, row: SettingsPatch): SettingsPatch {
  return Object.fromEntries(
    Object.entries(patch).filter(
      ([key, value]) => settingsColumn(key, row) && !sameSetting(key, value, readSetting(key, row)),
    ),
  );
}

/** A value the database acknowledged without storing, valid while it still holds `remote`. */
export type RetainedSetting = { value: unknown; remote: unknown };

export type SettingsCopy = {
  settings: SettingsPatch;
  pending: SettingsPatch;
  pending_db_sync: boolean;
  setup_completed: boolean;
  updated_at: string;
  /** updated_at of the database row this copy was reconciled with; absent on older copies. */
  remote_updated_at?: string | null;
  retained?: Record<string, RetainedSetting>;
};

export type ReconciledSettings = {
  /** Values that take precedence over the database row. */
  overlay: SettingsPatch;
  /** Changes still to be sent to the database. */
  pending: SettingsPatch;
  retained: Record<string, RetainedSetting>;
  settings: SettingsPatch;
  setup_completed: boolean;
  updated_at: string;
};

/** Merges a database row with this device's copy; the newer updated_at wins. */
export function reconcileSettings(row: SettingsPatch, copy: SettingsCopy, canRepair = true): ReconciledSettings {
  const remote = settingsSnapshot(row);
  const managed = isManagedSettingsRow(row);
  const tracked = copy.remote_updated_at !== undefined;
  const cloudAt = settingsTime(row.updated_at);
  const localAt = settingsTime(copy.updated_at);
  const baseAt = settingsTime(copy.remote_updated_at);
  const comparableTimes = tracked && cloudAt !== null && localAt !== null;
  const localNewer = comparableTimes && localAt > cloudAt;
  const cloudNewer = comparableTimes && cloudAt > localAt && (baseAt === null || cloudAt > baseAt);
  const cloudReset = !managed && isDefaultIdentity(remote) && !isDefaultIdentity(copy.settings);

  const overlay: SettingsPatch = {};
  for (const [key, value] of Object.entries(copy.settings)) {
    if (!settingsColumn(key, row)) {
      overlay[key] = value;
    }
  }

  const retained: Record<string, RetainedSetting> = {};
  for (const [key, entry] of Object.entries(copy.retained ?? {})) {
    if (settingsColumn(key, row) && sameSetting(key, entry.remote, readSetting(key, row))) {
      retained[key] = entry;
      overlay[key] = entry.value;
    }
  }

  const repair: SettingsPatch = {};
  const queued = copy.pending_db_sync ? copy.pending : {};
  for (const [key, value] of Object.entries(remote)) {
    if (!(key in copy.settings) || key in retained || key in queued) {
      continue;
    }
    const local = copy.settings[key];
    if (sameSetting(key, local, value) || erasesSetting(key, local, value)) {
      continue;
    }
    const lost = !managed && (erasesSetting(key, value, local) || (cloudReset && key === "currency_code" && value === DEFAULT_CURRENCY && !isBlankSetting(key, local)));
    if (lost || (cloudReset && key === "logo_url" && isBlankSetting(key, value))) {
      repair[key] = local;
    } else if (localNewer && !isDefaultIdentity(copy.settings) && !(isProtectedSetting(key) && isBlankSetting(key, local))) {
      overlay[key] = local;
      if (!managed) {
        repair[key] = local;
      }
    }
  }

  const pending: SettingsPatch = canRepair ? { ...repair } : {};
  Object.assign(overlay, repair);
  for (const [key, value] of Object.entries(queued)) {
    // Setup is only ever completed, so a newer row cannot cancel that.
    const completes = !managed && key === "setup_completed" && value === true && row.setup_completed !== true;
    const superseded = !completes && cloudNewer && !cloudReset && settingsColumn(key, row) && !erasesSetting(key, readSetting(key, row), value);
    if (superseded || erasesSetting(key, value, remote[key])) {
      continue;
    }
    pending[key] = value;
    overlay[key] = value;
  }

  const remoteDone = row.setup_completed === true;
  if (!managed && "setup_completed" in row && !remoteDone && copy.setup_completed) {
    overlay.setup_completed = true;
  }

  const settings: SettingsPatch = { ...copy.settings };
  for (const key of Object.keys(remote)) {
    if (tracked || cloudAt !== null || key in settings || key in overlay) {
      settings[key] = key in overlay ? overlay[key] : remote[key];
    }
  }
  Object.assign(settings, overlay);

  let updatedAt = cloudAt === null || localNewer ? copy.updated_at : (row.updated_at as string);
  if (!localNewer && cloudAt !== null && Object.keys(pending).length > 0) {
    updatedAt = new Date(cloudAt + 1).toISOString();
  }
  return {
    overlay,
    pending,
    retained,
    settings,
    setup_completed: remoteDone || (!managed && (copy.setup_completed || pending.setup_completed === true)),
    updated_at: updatedAt,
  };
}
