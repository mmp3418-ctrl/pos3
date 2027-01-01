import { signIn } from "@/lib/auth/pos-auth";
import { readPosSession } from "@/lib/auth/pos-session";
import { ADMIN_PERMISSIONS, asRecord, cleanFullName, normalizeUsername } from "@/lib/auth/pos-user";
import { readAuthEnvelope } from "@/lib/auth/rpc-envelope";
import { readModuleCache, readShellCache, writeModuleCache, writeShellCache } from "@/lib/cache/session-cache";
import type { SupabaseClient } from "@supabase/supabase-js";

import { isMissingFunction } from "@/lib/data/pos-users";
import { callPosRpc } from "@/lib/supabasePosClient";
import {
  mapSettingsRow,
  readSettingsRow,
  validateStoreSettings,
  type LiveStoreSettings,
  type StoreSettingsUpdate,
} from "@/lib/data/settings";
import { instanceScoped } from "@/lib/instance";
import { ensureOnline, isOnline } from "@/lib/offline/connectivity";
import { scheduleBackgroundSync } from "@/lib/offline/durable/background-sync";
import { kickOutboxFlush } from "@/lib/offline/kick-flush";
import { isBackingOff, nextRetry } from "@/lib/offline/durable/backoff";
import { requestPersistentStorage } from "@/lib/offline/durable/persistence";
import { forgetSettingsRow } from "@/lib/offline/reader";
import { isTransient, timeoutSignal, type RemoteResponse } from "@/lib/offline/remote";
import { fetchSettingsRow, settingsRowId } from "@/lib/settings/canonical-row";
import { settingsSnapshot } from "@/lib/settings/columns";
import {
  hydrateLocalSettings,
  isAbandonedSetup,
  newSettingsSync,
  readLocalSettings,
  writeLocalSettings,
  type LocalSessionSnapshot,
  type LocalSettingsRecord,
  type SettingsPatch,
} from "@/lib/settings/local-store";
import { guardSettingsPatch, nextSettingsTime, reconcileSettings, sameSetting, settingsTime } from "@/lib/settings/reconcile";
import { writeRemoteSettings, type SettingsRemote, type SettingsWriteResult, type WriteOutcome } from "@/lib/settings/remote-write";
import { syncStoreSettings } from "@/lib/settings/store-settings-rpc";
import { describeSettingsError } from "@/lib/settings/write-errors";
import { markExtraOutbox, putExtraOutbox } from "@/lib/offline/outbox-extra";
import { markLocalSetupFlag } from "@/lib/setup/state";
import { createClient, createSyncClient } from "@/lib/supabase/client";
import { emitSyncEvent } from "@/lib/sync/bus";
import { uploadStoreLogo } from "@/lib/uploads/upload-logo";

export const DUAL_WRITE_SUCCESS = "تم الحفظ في الجهاز وقاعدة البيانات بنجاح";
export const DUAL_WRITE_RETRY_MS = 30_000;
const RPC_TIMEOUT_MS = 15_000;
const SYNC_ATTEMPTS = 3;

export type DualWriteAdmin = { username: string; password: string; full_name: string };

export type DualWriteResult =
  | { status: "both" }
  | { status: "local_only"; dbError: string; adminPending: boolean }
  | { status: "db_only"; localError: string }
  | { status: "failed"; error: string; adminPending: boolean };

export function localOnlyMessage(dbError: string): string {
  const reason = describeSettingsError(dbError);
  return `تم الحفظ في الجهاز؛ تعذر الحفظ في قاعدة البيانات: ${reason}`;
}

export function describeDualWrite(result: DualWriteResult): { error?: string; success?: string } {
  switch (result.status) {
    case "both":
      return { success: DUAL_WRITE_SUCCESS };
    case "local_only":
      return { error: localOnlyMessage(result.dbError) };
    case "db_only":
      return { error: `تم الحفظ في قاعدة البيانات؛ تعذر الحفظ في الجهاز: ${result.localError}` };
    default:
      return { error: result.error };
  }
}

function errorText(cause: unknown): string {
  const code = asRecord(cause)?.code;
  if (typeof code === "string" && code) {
    console.warn("settings write rejected", code);
  }
  return describeSettingsError(cause);
}

function envelopeError(data: unknown): string {
  const body = asRecord(data);
  return describeSettingsError(body?.error ?? body?.message);
}

const LOCK = instanceScoped("manzuma-settings-sync");

// Saves and retries run one at a time, across tabs, so an older write cannot land last.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const locked = async (): Promise<T> => {
    if (typeof navigator === "undefined" || !navigator.locks) {
      return task();
    }
    let granted = false;
    try {
      return (await navigator.locks.request(LOCK, () => {
        granted = true;
        return task();
      })) as T;
    } catch (cause) {
      if (granted) {
        throw cause;
      }
      console.warn("settings lock unavailable", cause);
      return task();
    }
  };
  const run = queue.then(locked, locked);
  queue = run.catch(() => undefined);
  return run;
}

// The password of an admin that could not be created stays in memory only.
let pendingAdmin: { admin: DualWriteAdmin; attempted: boolean } | null = null;

async function createAdmin(entry: { admin: DualWriteAdmin; attempted: boolean }): Promise<void> {
  const supabase = createClient();
  const { admin } = entry;
  const username = normalizeUsername(admin.username);

  // An interrupted earlier attempt may have created the account.
  if (entry.attempted && (await signIn(username, admin.password)).ok) {
    return;
  }

  entry.attempted = true;
  const { data, error, status } = await callPosRpc(
    supabase as unknown as SupabaseClient,
    "create_pos_user",
    {
      p_username: username,
      p_password: admin.password,
      p_full_name: cleanFullName(admin.full_name),
      p_role: "admin",
      p_permissions: { ...ADMIN_PERMISSIONS },
    },
    timeoutSignal(RPC_TIMEOUT_MS),
  );
  if (error) {
    if (error.code === "23505") {
      const signedIn = await signIn(username, admin.password);
      if (signedIn.ok) {
        return;
      }
      throw new Error("حساب المدير موجود مسبقًا. استخدم كلمة مرور الحساب المسجّل أو سجّل الدخول.");
    }
    throw new Error(isMissingFunction(error, status) ? "دالة إنشاء المستخدمين غير مثبتة في قاعدة البيانات." : errorText(error));
  }
  const created = readAuthEnvelope(data, "تعذر إنشاء حساب المدير. تحقق من البيانات ثم أعد المحاولة.");
  if (!created.ok) {
    const signedIn = await signIn(username, admin.password);
    if (signedIn.ok) {
      return;
    }
    entry.attempted = false;
    throw new Error(created.error);
  }

  const signedIn = await signIn(username, admin.password);
  if (!signedIn.ok) {
    throw new Error(signedIn.error);
  }
}

const deadline = () => timeoutSignal(RPC_TIMEOUT_MS);

function failure(response: RemoteResponse): WriteOutcome {
  return {
    ok: false,
    error: errorText(response.error),
    missing: response.error?.code === "PGRST202",
    transient: isTransient(response),
  };
}

const remoteSettings: SettingsRemote = {
  async read() {
    const result = await fetchSettingsRow(createSyncClient(), "*", { signal: deadline() });
    if (result.error && isTransient(result)) {
      throw new Error(errorText(result.error));
    }
    return result.error ? null : result.data;
  },
  async sync(payload) {
    let timedOut = false;
    const call = async (): Promise<WriteOutcome> => {
      let signal = deadline();
      const outcome = await syncStoreSettings(createSyncClient(), payload, () => {
        signal = deadline();
        return signal;
      });
      timedOut = signal.aborted;
      if (!outcome.ok) {
        return {
          ...outcome,
          error: outcome.error || envelopeError(payload),
        };
      }
      return outcome;
    };
    // Sending the same values again is safe.
    let outcome = await call();
    for (let attempt = 1; attempt < SYNC_ATTEMPTS && !outcome.ok && outcome.transient && isOnline() && !timedOut; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** (attempt - 1)));
      outcome = await call();
    }
    return outcome;
  },
  async update(row, columns) {
    const values = "updated_at" in row ? { ...columns, updated_at: nextSettingsTime(row.updated_at) } : columns;
    const write = (next: SettingsPatch) =>
      createSyncClient().from("store_settings").update(next).eq("id", settingsRowId(row)).select("id").abortSignal(deadline());
    let result = await write(values);
    if (result.error?.code === "23502") {
      result = await write(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value ?? ""])));
    }
    if (result.error) {
      return failure(result);
    }
    return result.data?.length ? { ok: true } : { ok: false, error: describeSettingsError({ code: "42501" }) };
  },
};

// A logo chosen during onboarding is uploaded once the admin session exists.
let pendingLogo: File | null = null;
let uploadedLogo: string | null = null;

async function writeDatabase(patch: SettingsPatch, record: LocalSettingsRecord): Promise<SettingsWriteResult> {
  if (pendingAdmin) {
    await createAdmin(pendingAdmin);
    pendingAdmin = null;
  }
  if (pendingLogo) {
    const uploaded = await uploadStoreLogo(createClient(), pendingLogo);
    if (!uploaded.ok) {
      throw new Error(uploaded.error);
    }
    pendingLogo = null;
    uploadedLogo = uploaded.url;
    patch.logo_url = uploaded.url;
  }
  try {
    return await writeRemoteSettings(remoteSettings, patch, {
      saved: record.settings,
      completed: record.setup_completed && readPosSession()?.user.role === "admin",
      key: record.sync?.idempotency_key,
    });
  } finally {
    forgetSettingsRow();
  }
}

function withUploadedLogo(record: LocalSettingsRecord): LocalSettingsRecord {
  if (!uploadedLogo) {
    return record;
  }
  const logo = { logo_url: uploadedLogo };
  uploadedLogo = null;
  return { ...record, settings: { ...record.settings, ...logo }, pending: { ...record.pending, ...logo } };
}

function sessionSnapshot(): LocalSessionSnapshot | null {
  const user = readPosSession()?.user;
  if (user) {
    return { id: user.id, username: user.username, full_name: user.full_name, role: user.role };
  }
  return pendingAdmin
    ? {
        id: null,
        username: normalizeUsername(pendingAdmin.admin.username),
        full_name: cleanFullName(pendingAdmin.admin.full_name),
        role: "admin",
      }
    : null;
}

function refreshCaches(patch: SettingsPatch): void {
  const cached = readModuleCache<SettingsPatch>("settings");
  if (cached) {
    writeModuleCache("settings", { ...cached, ...patch });
  }
  const shell = readShellCache<{ storeSettings?: SettingsPatch }>();
  if (shell?.storeSettings) {
    writeShellCache({ ...shell, storeSettings: { ...shell.storeSettings, ...patch } });
  }
}

const remoteTime = (row: SettingsPatch | null) => (typeof row?.updated_at === "string" ? row.updated_at : null);

/** Changes another tab queued after `record` was read. */
function queuedSince(record: LocalSettingsRecord): SettingsPatch {
  const latest = readLocalSettings();
  if (!latest?.pending_db_sync || (settingsTime(latest.updated_at) ?? 0) <= (settingsTime(record.updated_at) ?? 0)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(latest.pending).filter(([key, value]) => !(key in record.pending) || !sameSetting(key, value, record.pending[key])),
  );
}

async function settle(saved: LocalSettingsRecord, dbError: string | null, written?: SettingsWriteResult): Promise<void> {
  const record = withUploadedLogo(saved);
  const later = queuedSince(record);
  const pending = { ...(dbError === null ? {} : record.pending), ...later };
  const hasLater = Object.keys(later).length > 0;
  const row = written?.row ?? null;
  const retained = { ...record.retained };
  if (written) {
    for (const key of Object.keys(record.pending)) {
      delete retained[key];
    }
    Object.assign(retained, written.retained);
  }
  const kept = Object.fromEntries(Object.entries(retained).map(([key, entry]) => [key, entry.value]));
  const syncedAt = remoteTime(row);
  const sync = record.sync ?? newSettingsSync();
  try {
    await writeLocalSettings({
      ...record,
      settings: { ...record.settings, ...(row ? { ...settingsSnapshot(row), ...kept } : {}), ...later },
      pending,
      setup_completed: record.setup_completed || row?.setup_completed === true || (dbError === null && record.pending.setup_completed === true),
      pending_db_sync: dbError !== null || hasLater,
      db_error: dbError,
      session: sessionSnapshot() ?? record.session,
      updated_at: hasLater ? nextSettingsTime(syncedAt, record.updated_at) : (syncedAt ?? record.updated_at),
      remote_updated_at: syncedAt ?? record.remote_updated_at ?? null,
      retained,
      sync: dbError === null ? newSettingsSync() : { ...sync, ...nextRetry(sync, new Date().toISOString(), Math.random()) },
    });
  } catch (cause) {
    // A stale pending flag only causes the same values to be sent again.
    console.warn("settings sync state not saved", errorText(cause));
  }
}

function compact(settings: StoreSettingsUpdate): SettingsPatch {
  return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined));
}

export function saveStoreAndAdminDualWrite({
  settings,
  adminUser,
  logoFile,
}: {
  settings: StoreSettingsUpdate;
  adminUser?: DualWriteAdmin | null;
  logoFile?: File | null;
}): Promise<DualWriteResult> {
  const invalid = validateStoreSettings(settings);
  if (invalid) {
    return Promise.resolve({ status: "failed", error: invalid, adminPending: Boolean(adminUser) });
  }

  return enqueue(async (): Promise<DualWriteResult> => {
    if (adminUser) {
      const same =
        pendingAdmin?.attempted &&
        normalizeUsername(pendingAdmin.admin.username) === normalizeUsername(adminUser.username);
      pendingAdmin = { admin: adminUser, attempted: Boolean(same) };
    } else {
      pendingAdmin = null;
    }
    if (logoFile !== undefined) {
      pendingLogo = logoFile;
    }

    const stored = await hydrateLocalSettings();
    const previous = stored && !adminUser && isAbandonedSetup(stored) ? null : stored;
    const patch = guardSettingsPatch(compact(settings), previous?.settings ?? {});
    const pending = { ...(previous?.pending_db_sync ? previous.pending : {}), ...patch };
    const record: LocalSettingsRecord = {
      settings: { ...previous?.settings, ...patch },
      pending,
      pending_db_sync: true,
      db_error: null,
      setup_completed:
        previous?.setup_completed === true ||
        patch.setup_completed === true ||
        (!adminUser && patch.setup_completed !== true),
      session: sessionSnapshot(),
      updated_at: nextSettingsTime(previous?.updated_at, previous?.remote_updated_at),
      remote_updated_at: previous?.remote_updated_at ?? null,
      retained: previous?.retained ?? {},
      sync: newSettingsSync(),
    };
    void requestPersistentStorage();

    const writeLocal = async () => {
      const writing = writeLocalSettings(record);
      refreshCaches({ ...patch, updated_at: record.updated_at });
      await writing;
    };

    const [local] = await Promise.allSettled([writeLocal()]);
    const outboxId = `settings:${record.sync?.idempotency_key ?? record.updated_at}`;
    await putExtraOutbox({
      id: outboxId,
      entity: "store_settings",
      op: "settings_upsert",
      payload: { ...pending },
      idempotency_key: record.sync?.idempotency_key ?? outboxId,
    });
    kickOutboxFlush();
    if (!isOnline()) {
      const dbError = "الجهاز غير متصل. الإعدادات محفوظة محليًا وستُرسل عند عودة الاتصال.";
      await markExtraOutbox(outboxId, "pending", dbError);
      await settle(record, dbError);
      if (patch.setup_completed === true && local.status === "fulfilled") {
        markLocalSetupFlag(true);
      }
      return local.status === "fulfilled"
        ? { status: "local_only", dbError, adminPending: pendingAdmin !== null }
        : { status: "failed", error: `تعذر الحفظ في الجهاز (${errorText(local.reason)}).`, adminPending: pendingAdmin !== null };
    }
    if (adminUser) {
      await ensureOnline();
    }
    const [db] = await Promise.allSettled([writeDatabase({ ...pending }, record)]);
    const adminPending = pendingAdmin !== null;
    if (patch.setup_completed === true && db.status === "fulfilled") {
      markLocalSetupFlag(true);
    }

    const dbError = db.status === "rejected" ? errorText(db.reason) : null;
    if (dbError !== null) {
      console.warn("settings database write failed", dbError);
      void scheduleBackgroundSync();
    }
    await settle(record, dbError, db.status === "fulfilled" ? db.value : undefined);
    if (!adminUser || !adminPending) {
      emitSyncEvent("settings");
    }

    if (dbError === null) {
      await markExtraOutbox(outboxId, "synced");
      return local.status === "fulfilled"
        ? { status: "both" }
        : { status: "db_only", localError: errorText(local.reason) };
    }
    await markExtraOutbox(outboxId, "pending", dbError);
    return local.status === "fulfilled"
      ? { status: "local_only", dbError, adminPending }
      : {
          status: "failed",
          error: `تعذر الحفظ في الجهاز (${errorText(local.reason)}) وفي قاعدة البيانات: ${dbError}`,
          adminPending,
        };
  });
}

/** Brings this device's copy in line with `row`, keeping whichever is newer. */
async function reconcileLocal(row: SettingsPatch, record: LocalSettingsRecord | null): Promise<LocalSettingsRecord> {
  const session = sessionSnapshot();
  const base: LocalSettingsRecord =
    record && !isAbandonedSetup(record)
      ? record
      : {
          settings: {},
          pending: {},
          pending_db_sync: false,
          db_error: null,
          setup_completed: false,
          session,
          updated_at: remoteTime(row) ?? new Date(0).toISOString(),
          remote_updated_at: null,
        };
  const merged = reconcileSettings(row, base, session?.role === "admin");
  const pendingSync = Object.keys(merged.pending).length > 0;
  const next: LocalSettingsRecord = {
    settings: merged.settings,
    pending: merged.pending,
    pending_db_sync: pendingSync,
    db_error: pendingSync ? base.db_error : null,
    setup_completed: merged.setup_completed,
    session: session ?? base.session,
    updated_at: merged.updated_at,
    remote_updated_at: remoteTime(row),
    retained: merged.retained,
    ...(pendingSync ? { sync: base.sync ?? newSettingsSync() } : {}),
  };
  const strip = (value: LocalSettingsRecord | null) =>
    JSON.stringify(value && { ...value, retained: value.retained ?? {}, instance: undefined, rev: undefined });
  if (strip(next) !== strip(record)) {
    try {
      await writeLocalSettings(next);
    } catch (cause) {
      console.warn("settings copy not refreshed", errorText(cause));
    }
  }
  return next;
}

/** Reads the settings from the database and merges them with this device's copy. */
export function pullStoreSettings(): Promise<LiveStoreSettings | null> {
  return enqueue(async () => {
    const [row, record] = await Promise.all([readSettingsRow(createClient()), hydrateLocalSettings()]);
    if (!row) {
      return null;
    }
    if (!pendingAdmin) {
      const next = await reconcileLocal(row, record);
      if (next.pending_db_sync && !record?.pending_db_sync) {
        void flushPendingSettings().catch((cause: unknown) => console.warn("settings repair failed", errorText(cause)));
      }
    }
    return mapSettingsRow(row);
  });
}

export function hasPendingLogo(): boolean {
  return pendingLogo !== null;
}

export function discardPendingLogo(): void {
  pendingLogo = null;
}

/**
 * Queues settings changes recovered from a backup file. Changes already
 * waiting on this device win. Resolves with the number of queued values.
 */
export function importPendingSettings(values: SettingsPatch, key?: string): Promise<number> {
  return enqueue(async () => {
    const user = readPosSession()?.user;
    if (user?.role !== "admin") {
      return 0;
    }
    const stored = await hydrateLocalSettings();
    const previous = stored && !isAbandonedSetup(stored) ? stored : null;
    const waiting = previous?.pending_db_sync ? previous.pending : {};
    const patch = Object.fromEntries(Object.entries(guardSettingsPatch(values, previous?.settings ?? {})).filter(([name]) => !(name in waiting)));
    const added = Object.keys(patch).length;
    if (added === 0) {
      return 0;
    }
    const invalid = validateStoreSettings(patch as StoreSettingsUpdate);
    if (invalid) {
      throw new Error(invalid);
    }
    const at = nextSettingsTime(previous?.updated_at, previous?.remote_updated_at);
    await writeLocalSettings({
      settings: { ...previous?.settings, ...patch },
      pending: { ...patch, ...waiting },
      pending_db_sync: true,
      db_error: previous?.db_error ?? "تعديلات مستوردة بانتظار الإرسال",
      setup_completed: previous?.setup_completed ?? true,
      session: sessionSnapshot(),
      updated_at: at,
      remote_updated_at: previous?.remote_updated_at ?? null,
      retained: previous?.retained ?? {},
      sync: newSettingsSync(Object.keys(waiting).length === 0 ? key : undefined),
    });
    refreshCaches({ ...patch, updated_at: at });
    emitSyncEvent("settings");
    return added;
  });
}

let flushing: Promise<DualWriteResult | null> | null = null;

/**
 * Sends unsynced changes. Resolves to null when there was nothing to send.
 * `auto` respects the backoff after a failed attempt.
 */
export function flushPendingSettings(options?: { auto?: boolean }): Promise<DualWriteResult | null> {
  if (options?.auto && isBackingOff(readLocalSettings()?.sync)) {
    return Promise.resolve(null);
  }
  flushing ??= enqueue(async (): Promise<DualWriteResult | null> => {
    let record = await hydrateLocalSettings();
    if (!record?.pending_db_sync) {
      return null;
    }
    // Without a session the changes wait for the admin to finish onboarding.
    if (!pendingAdmin && (!readPosSession() || isAbandonedSetup(record))) {
      return null;
    }

    let written: SettingsWriteResult;
    try {
      if (!pendingAdmin) {
        const row = await remoteSettings.read();
        if (row) {
          record = await reconcileLocal(row, record);
        }
        if (!record.pending_db_sync && !pendingLogo) {
          emitSyncEvent("settings");
          return null;
        }
      }
      written = await writeDatabase({ ...record.pending }, record);
    } catch (cause) {
      const dbError = errorText(cause);
      await settle(record, dbError);
      return { status: "local_only", dbError, adminPending: pendingAdmin !== null };
    }

    await settle(record, null, written);
    if (record.pending.setup_completed === true) {
      markLocalSetupFlag(true);
    }
    emitSyncEvent("settings");
    return { status: "both" };
  }).finally(() => {
    flushing = null;
  });
  return flushing;
}
