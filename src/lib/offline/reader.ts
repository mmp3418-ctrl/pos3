import { readPosSession } from "@/lib/auth/pos-session";
import type { AppDb } from "@/lib/data/db";
import { loadSavedSettings, mapSettingsRow } from "@/lib/data/settings";
import { kvGet, kvSet, readOfflinePosUsers, readOfflineStoreSettings } from "@/lib/offline-db";
import { isBrowserOffline } from "@/lib/offline/connectivity";
import { LocalQuery, queryError, type RowSource } from "@/lib/offline/local-query";
import { ensureMirror, hasMirror, isTruncated, refreshMirror } from "@/lib/offline/mirror";
import { deadline, observe } from "@/lib/offline/remote";
import { localStoreAvailable, readState } from "@/lib/offline/store";
import { isMirroredTable, type MirroredTable } from "@/lib/offline/tables";
import { fetchSettingsRow } from "@/lib/settings/canonical-row";
import { hydrateLocalSettings } from "@/lib/settings/local-store";
import { settingsTime } from "@/lib/settings/reconcile";
import { createSyncClient } from "@/lib/supabase/client";
import { withinTime } from "@/lib/supabase/network";
import { emitLateRefresh } from "@/lib/sync/bus";

type Row = Record<string, unknown>;
const SETTINGS_KEY = "mirror.settings";
const SETTINGS_FRESH_MS = 5000;
// How long a screen waits for fresher data before showing the local copy.
const REFRESH_BUDGET_MS = 3000;
let lateTimer: ReturnType<typeof setTimeout> | null = null;

function announceLate(ok: boolean): void {
  if (ok && !lateTimer) {
    lateTimer = setTimeout(() => {
      lateTimer = null;
      emitLateRefresh();
    }, 300);
  }
}

/** Waits briefly; a refresh that finishes later tells the open screens. */
async function refreshWithin(refresh: Promise<boolean>): Promise<boolean> {
  const outcome = await withinTime<boolean, null>(refresh, REFRESH_BUDGET_MS, null);
  if (outcome === null) {
    refresh.then(announceLate).catch((error: unknown) => console.warn("late refresh failed", error));
  }
  return outcome === true;
}
let settingsRead: { at: number; row: Promise<Row | null> } | null = null;

async function fetchSettings(): Promise<Row | null> {
  const response = observe(await fetchSettingsRow(createSyncClient(), "*", { signal: deadline() }));
  if (!response.error && response.data) {
    await kvSet(SETTINGS_KEY, response.data);
    return response.data;
  }
  return null;
}

async function settingsRow(localOnly: boolean): Promise<Row | null> {
  if (!localOnly && !isBrowserOffline()) {
    if (!settingsRead || Date.now() - settingsRead.at > SETTINGS_FRESH_MS) {
      settingsRead = { at: Date.now(), row: fetchSettings() };
    }
    const fresh = await withinTime(settingsRead.row, REFRESH_BUDGET_MS, null);
    if (fresh) {
      return fresh;
    }
  }
  const [raw, mapped] = await Promise.all([kvGet<Row>(SETTINGS_KEY), readOfflineStoreSettings<Row>()]);
  if (!raw && !mapped) {
    return (await loadSavedSettings()) as Row | null;
  }
  if (!raw || !mapped) {
    return raw ?? mapped;
  }
  const rawAt = settingsTime(raw.updated_at);
  const mappedAt = settingsTime(mapped.updated_at);
  if (rawAt !== null && mappedAt !== null && rawAt > mappedAt) {
    return raw;
  }
  // The mapped copy also carries edits made on this device.
  return { ...raw, ...mapped, updated_at: mapped.updated_at ?? raw.updated_at };
}

async function profileRows(): Promise<Row[]> {
  const users = await readOfflinePosUsers<{ id: string; full_name?: string | null; username?: string }>();
  const self = readPosSession()?.user;
  const all = self && !users.some((u) => u.id === self.id) ? [...users, self] : users;
  return all.map((u) => ({ ...u, full_name: u.full_name || u.username || null }));
}

function source(localOnly: boolean): RowSource {
  const loaded = new Map<string, Promise<Row[]>>();
  return async (table) => {
    if (table === "store_settings") {
      const [row] = await Promise.all([settingsRow(localOnly), hydrateLocalSettings()]);
      if (!row) {
        return queryError("LOCAL", "no local store settings");
      }
      // Loaders that select single columns get the same values as the mapped settings.
      const { store_name, currency_code, locale, timezone, logo_url, phone, address, receipt_header, receipt_footer } = mapSettingsRow(row);
      return [{ ...row, store_name, currency_code, locale, timezone, logo_url, phone, address, receipt_header, receipt_footer }];
    }
    if (table === "profiles") {
      return profileRows();
    }
    if (!isMirroredTable(table)) {
      return queryError("PGRST205", `Could not find the table 'public.${table}'`);
    }
    let rows = loaded.get(table);
    if (!rows) {
      rows = (async () => {
        if (!localOnly && !isBrowserOffline()) {
          await refreshWithin(refreshMirror([table]));
        }
        return [...(await readState([table])).tables[table].values()];
      })();
      loaded.set(table, rows);
    }
    return rows;
  };
}

/** Makes the next read fetch the settings again. */
export function forgetSettingsRow(): void {
  settingsRead = null;
}

/** The database id of a record created on this device, once known. */
export async function currentId(id: string): Promise<string> {
  if (!localStoreAvailable()) {
    return id;
  }
  try {
    const { meta } = await readState([]);
    return Object.hasOwn(meta.ids, id) ? meta.ids[id] : id;
  } catch (error) {
    console.warn("local id lookup failed", error);
    return id;
  }
}

/**
 * A client for reading `tables` from the local copy, refreshed first when
 * online. Returns `db` itself when no local copy is available.
 */
export async function readerFor(
  db: AppDb,
  tables: readonly MirroredTable[],
  options?: { localOnly?: boolean; fullHistory?: boolean },
): Promise<AppDb> {
  if (localReaders.has(db)) {
    return db;
  }
  const localOnly = options?.localOnly === true;
  if (!(localOnly && (await hasMirror())) && !(await ensureMirror())) {
    return db;
  }
  if (!localOnly && !isBrowserOffline()) {
    const refreshed = options?.fullHistory ? await refreshMirror(tables) : await refreshWithin(refreshMirror(tables));
    if (options?.fullHistory && refreshed && (await isTruncated(tables))) {
      return db;
    }
  }
  return localReader(localOnly);
}

const localReaders = new WeakSet<object>();

function localReader(localOnly: boolean): AppDb {
  const rows = source(localOnly);
  const reader = { from: (table: string) => new LocalQuery(rows, table) } as unknown as AppDb;
  if (localOnly) {
    localReaders.add(reader);
  }
  return reader;
}

/** Reads only what this device holds, or null when it holds no copy yet. */
export async function savedReader(): Promise<AppDb | null> {
  return (await hasMirror()) ? localReader(true) : null;
}
