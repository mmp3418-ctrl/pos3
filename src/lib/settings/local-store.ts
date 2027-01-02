import { instanceKey, instanceScoped } from "@/lib/instance";
import { canUsePosLocalCache } from "@/lib/supabase/disconnected";
import { kvGet, kvSet, offlineWritesFrozen } from "@/lib/offline-db";
import { newId } from "@/lib/offline/durable/id";
import { makeEnvelope, newest, nextRev, readLocalReplica, readReplicas, writeReplicas } from "@/lib/offline/durable/replicas";
import { readSetting, settingsColumn, type SettingsPatch } from "@/lib/settings/columns";
import { reconcileSettings, settingsTime, type RetainedSetting } from "@/lib/settings/reconcile";

export { SETTINGS_COLUMN_ALIASES, readSetting, settingsColumn, toSettingsColumns, type SettingsPatch } from "@/lib/settings/columns";
export { toSettingsPayload } from "@/lib/settings/reconcile";

export type LocalSessionSnapshot = {
  id: string | null;
  username: string;
  full_name: string | null;
  role: string;
};

/** Delivery state of the pending changes. */
export type SettingsSyncState = {
  idempotency_key: string;
  client_sync_id: string;
  status: "pending";
  retry_count: number;
  next_retry_at: string | null;
};

export function newSettingsSync(key: string = newId()): SettingsSyncState {
  return { idempotency_key: key, client_sync_id: key, status: "pending", retry_count: 0, next_retry_at: null };
}

export type LocalSettingsRecord = {
  settings: SettingsPatch;
  /** Values saved on this device that the database has not accepted yet. */
  pending: SettingsPatch;
  pending_db_sync: boolean;
  db_error: string | null;
  setup_completed: boolean;
  session: LocalSessionSnapshot | null;
  updated_at: string;
  remote_updated_at?: string | null;
  retained?: Record<string, RetainedSetting>;
  instance?: string;
  sync?: SettingsSyncState;
  /** Orders copies of this record; updated_at may move back after a sync. */
  rev?: number;
};

export const LOCAL_SETTINGS_EVENT = "manzuma.local-settings.changed";
const STORAGE_KEY = instanceScoped("manzuma.store-settings.v1");
// Outside the "module." prefix so clearing caches keeps unsynced changes.
const IDB_KEY = "settings.dual-write";

// A read-through copy of what durable storage holds, for when web storage is unavailable.
let memory: LocalSettingsRecord | null = null;
let webRefused = false;

function asPatch(value: unknown): SettingsPatch {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as SettingsPatch) : {};
}

function parseSync(value: unknown): SettingsSyncState | null {
  const sync = asPatch(value);
  if (typeof sync.idempotency_key !== "string" || !sync.idempotency_key) {
    return null;
  }
  return {
    idempotency_key: sync.idempotency_key,
    client_sync_id: typeof sync.client_sync_id === "string" && sync.client_sync_id ? sync.client_sync_id : sync.idempotency_key,
    status: "pending",
    retry_count: Number.isInteger(sync.retry_count) && (sync.retry_count as number) > 0 ? (sync.retry_count as number) : 0,
    next_retry_at: typeof sync.next_retry_at === "string" ? sync.next_retry_at : null,
  };
}

export function parseLocalSettings(value: unknown): LocalSettingsRecord | null {
  const record = asPatch(value);
  if (typeof record.updated_at !== "string") {
    return null;
  }
  if (typeof record.instance === "string" && record.instance !== instanceKey) {
    return null;
  }
  const pending = asPatch(record.pending);
  const retained = Object.fromEntries(
    Object.entries(asPatch(record.retained)).filter(([, entry]) => "value" in asPatch(entry)),
  ) as Record<string, RetainedSetting>;
  const pendingSync = record.pending_db_sync === true && Object.keys(pending).length > 0;
  const sync = pendingSync ? parseSync(record.sync) : null;
  return {
    settings: asPatch(record.settings),
    pending,
    pending_db_sync: pendingSync,
    db_error: typeof record.db_error === "string" ? record.db_error : null,
    setup_completed: record.setup_completed === true,
    session: (record.session as LocalSessionSnapshot | null) ?? null,
    updated_at: record.updated_at,
    ...("remote_updated_at" in record
      ? { remote_updated_at: typeof record.remote_updated_at === "string" ? record.remote_updated_at : null }
      : {}),
    ...(Object.keys(retained).length > 0 ? { retained } : {}),
    ...(typeof record.instance === "string" ? { instance: record.instance } : {}),
    ...(sync ? { sync } : {}),
    ...(typeof record.rev === "number" && Number.isFinite(record.rev) ? { rev: record.rev } : {}),
  };
}

let memoryRaw: string | null = null;

export function readLocalSettingsRaw(): string | null {
  return webRefused && memoryRaw ? memoryRaw : readWebRaw();
}

function readWebRaw(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.warn("local settings unavailable", error);
    return null;
  }
}

export function parseLocalSettingsRaw(raw: string | null): LocalSettingsRecord | null {
  if (!raw) {
    return null;
  }
  try {
    return parseLocalSettings(JSON.parse(raw));
  } catch (error) {
    console.warn("ignoring unreadable local settings", error);
    return null;
  }
}

export function readLocalSettings(): LocalSettingsRecord | null {
  return (webRefused ? memory : null) ?? parseLocalSettingsRaw(readLocalSettingsRaw()) ?? memory;
}

function writeWebStorage(record: LocalSettingsRecord): boolean {
  memory = record;
  memoryRaw = JSON.stringify(record);
  if (!canUsePosLocalCache()) {
    window.dispatchEvent(new Event(LOCAL_SETTINGS_EVENT));
    return false;
  }
  let stored = false;
  try {
    window.localStorage.setItem(STORAGE_KEY, memoryRaw);
    stored = true;
  } catch (error) {
    console.warn("settings not saved to localStorage", error);
  }
  webRefused = !stored;
  window.dispatchEvent(new Event(LOCAL_SETTINGS_EVENT));
  return stored;
}

/** Stores the record in every available place. True when at least one holds it. */
async function store(record: LocalSettingsRecord): Promise<boolean> {
  if (offlineWritesFrozen()) {
    return false;
  }
  const web = writeWebStorage(record);
  const [idb, copies] = await Promise.all([kvSet(IDB_KEY, record), writeReplicas(makeEnvelope("settings", record.rev ?? nextRev(), record))]);
  return web || idb || copies.length > 0;
}

export async function writeLocalSettings(unsaved: LocalSettingsRecord): Promise<void> {
  const { sync, ...rest } = unsaved;
  const pending = unsaved.pending_db_sync && Object.keys(unsaved.pending).length > 0;
  const record: LocalSettingsRecord = {
    ...rest,
    instance: instanceKey,
    ...(pending ? { sync: sync ?? newSettingsSync() } : {}),
    rev: nextRev(unsaved.rev, readLocalSettings()?.rev, readLocalReplica("settings")?.rev),
  };
  if (!(await store(record))) {
    memory = null;
    webRefused = false;
    throw new Error("تخزين المتصفح غير متاح");
  }
}

/** Earlier versions also kept a copy in session storage. */
function takeSessionCopy(): LocalSettingsRecord | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return null;
    }
    const copy = parseLocalSettingsRaw(raw);
    if (copy && !readWebRaw()) {
      window.localStorage.setItem(STORAGE_KEY, raw);
    }
    window.sessionStorage.removeItem(STORAGE_KEY);
    return copy;
  } catch (error) {
    console.warn("older settings copy not moved", error);
    return null;
  }
}

/** Whether `a` was written after `b`. */
function isLater(a: LocalSettingsRecord, b: LocalSettingsRecord): boolean {
  if (a.rev !== undefined || b.rev !== undefined) {
    return (a.rev ?? 0) > (b.rev ?? 0);
  }
  return (settingsTime(a.updated_at) ?? 0) > (settingsTime(b.updated_at) ?? 0);
}

const LEGACY_OVERRIDES_KEY = instanceScoped("manzuma.store-overrides.v1");

/** Keeps settings earlier versions held on the device, for columns the database lacks. */
async function adoptLegacyOverrides(): Promise<LocalSettingsRecord | null> {
  try {
    const raw = window.localStorage.getItem(LEGACY_OVERRIDES_KEY);
    if (!raw) {
      return null;
    }
    const legacy = asPatch(JSON.parse(raw));
    const settings = { ...asPatch(legacy.options), ...asPatch(legacy.identity) };
    window.localStorage.removeItem(LEGACY_OVERRIDES_KEY);
    if (Object.keys(settings).length === 0) {
      return null;
    }
    if (typeof settings.logo_url === "string" && settings.logo_url.startsWith("data:")) {
      delete settings.logo_url;
    }
    const completed = window.localStorage.getItem(instanceScoped("manzuma.setup-completed.v1")) === "1";
    const record: LocalSettingsRecord = {
      settings,
      pending: {},
      pending_db_sync: false,
      db_error: null,
      setup_completed: completed,
      session: null,
      updated_at: new Date().toISOString(),
    };
    writeWebStorage(record);
    await kvSet(IDB_KEY, record);
    return record;
  } catch (error) {
    console.warn("legacy local settings ignored", error);
    return null;
  }
}

/** Restores the newest copy when one of the stores lost it. */
export async function hydrateLocalSettings(): Promise<LocalSettingsRecord | null> {
  if (typeof window === "undefined") {
    return null;
  }
  const moved = takeSessionCopy();
  const [stored, replicas] = await Promise.all([kvGet(IDB_KEY), readReplicas<unknown>("settings")]);
  const idb = parseLocalSettings(stored);
  const web = parseLocalSettingsRaw(readWebRaw());
  const copy = newest(replicas.map((entry) => entry.copy));
  const backup = copy ? parseLocalSettings(copy.data) : null;

  const candidates = [web, webRefused ? memory : null, idb, backup, moved].filter((c): c is LocalSettingsRecord => c !== null);
  if (candidates.length === 0) {
    return adoptLegacyOverrides();
  }
  let best = candidates.reduce((a, b) => (isLater(b, a) ? b : a));
  if (best.pending_db_sync && !best.sync) {
    best = { ...best, instance: instanceKey, sync: newSettingsSync(), rev: nextRev(best.rev, copy?.rev) };
    await store(best);
    return best;
  }
  if (best !== web) {
    writeWebStorage(best);
  }
  if (best !== idb && (!idb || isLater(best, idb))) {
    await kvSet(IDB_KEY, best);
  }
  if (best.rev !== undefined && replicas.some((entry) => !entry.copy || entry.copy.rev < (best.rev as number))) {
    void writeReplicas(makeEnvelope("settings", best.rev, best));
  }
  return best;
}

export function subscribeLocalSettings(onChange: () => void): () => void {
  window.addEventListener(LOCAL_SETTINGS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(LOCAL_SETTINGS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Local values that take precedence over a database row: newer or unsynced
 * changes, saved identity values the row lost, and settings it has no column for.
 */
export function localSettingsOverlay(
  row: SettingsPatch,
  record: LocalSettingsRecord | null,
): SettingsPatch {
  if (!record || isAbandonedSetup(record)) {
    return {};
  }
  return reconcileSettings(row, record).overlay;
}

/** An onboarding attempt whose admin account was never created. */
export function isAbandonedSetup(record: LocalSettingsRecord): boolean {
  return record.pending_db_sync && record.session !== null && record.session.id === null;
}

/** Replaces the values this device holds with what the database stores. */
export function mergeRemoteSettings(local: SettingsPatch, row: SettingsPatch): SettingsPatch {
  const merged = { ...local };
  for (const key of Object.keys(local)) {
    if (settingsColumn(key, row)) {
      merged[key] = readSetting(key, row);
    }
  }
  return merged;
}
