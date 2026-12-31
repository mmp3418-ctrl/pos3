import { CANONICAL_SETTINGS_ID } from "@/lib/settings/canonical-row";
import { readSetting, settingsColumn, settingsSnapshot, toSettingsColumns, type SettingsPatch } from "@/lib/settings/columns";
import {
  PROTECTED_SETTINGS,
  fullSettingsPayload,
  guardSettingsPatch,
  isBlankSetting,
  isManagedSettingsRow,
  sameSetting,
  toSettingsPayload,
  unappliedColumns,
  unappliedSettings,
  type RetainedSetting,
} from "@/lib/settings/reconcile";

export type WriteOutcome = { ok: true } | { ok: false; error: string; missing?: boolean; transient?: boolean };

export type SettingsRemote = {
  /** Resolves to null when the row is hidden; throws when the database is unreachable. */
  read: () => Promise<SettingsPatch | null>;
  sync: (payload: SettingsPatch) => Promise<WriteOutcome>;
  update: (row: SettingsPatch, columns: SettingsPatch) => Promise<WriteOutcome>;
};

export type SettingsWriteResult = {
  row: SettingsPatch | null;
  retained: Record<string, RetainedSetting>;
};

async function writeDirect(remote: SettingsRemote, row: SettingsPatch, columns: SettingsPatch): Promise<WriteOutcome> {
  const { setup_completed: completed, ...values } = columns;
  if (Object.keys(values).length > 0) {
    const outcome = await remote.update(row, values);
    if (!outcome.ok) {
      return outcome;
    }
  }
  // Marked only once the values above are stored.
  return completed === true && row.setup_completed !== true ? remote.update(row, { setup_completed: true }) : { ok: true };
}

/** Reconciles `changes` into the canonical row and confirms what was stored. */
export async function writeRemoteSettings(
  remote: SettingsRemote,
  changes: SettingsPatch,
  options: { saved?: SettingsPatch; completed?: boolean; key?: string } = {},
): Promise<SettingsWriteResult> {
  const keys = options.key ? { idempotency_key: options.key, client_sync_id: options.key } : {};
  const before = await remote.read();
  if (!before) {
    const patch = guardSettingsPatch(changes, options.saved ?? {});
    // Identity saved on this device travels along, so a function that resets omitted fields keeps it.
    const saved = Object.fromEntries(
      PROTECTED_SETTINGS.filter((key) => !isBlankSetting(key, options.saved?.[key])).map((key) => [key, options.saved?.[key]]),
    );
    const outcome = await remote.sync({
      ...toSettingsPayload({ ...saved, ...patch }),
      ...(options.completed ? { setup_completed: true } : {}),
      ...keys,
      id: CANONICAL_SETTINGS_ID,
    });
    if (!outcome.ok) {
      throw new Error(outcome.error);
    }
    return { row: null, retained: {} };
  }

  const stored = settingsSnapshot(before);
  const patch = guardSettingsPatch(changes, stored);
  const managed = isManagedSettingsRow(before);
  const { setup_completed: completed, ...values } = patch;
  const columns = Object.fromEntries(
    Object.entries(toSettingsColumns(values, before)).filter(([column, value]) => {
      const key = Object.keys(values).find((name) => settingsColumn(name, before) === column) ?? column;
      return !sameSetting(key, value, before[column]);
    }),
  );
  const changed = Object.keys(columns).length > 0;
  const markDone =
    "setup_completed" in before &&
    before.setup_completed !== true &&
    (completed === true || (!managed && changed && options.completed === true));
  if (!changed && !markDone) {
    return { row: before, retained: {} };
  }

  const wanted: SettingsPatch = { ...values, ...(markDone ? { setup_completed: true } : {}) };
  const direct: SettingsPatch = { ...columns, ...(markDone ? { setup_completed: true } : {}) };

  if (managed) {
    const outcome = await remote.sync({ ...toSettingsPayload(wanted), ...keys, ...(typeof before.id === "string" ? { id: before.id } : {}) });
    const settled = !outcome.ok && outcome.missing ? await writeDirect(remote, before, direct) : outcome;
    if (!settled.ok) {
      throw new Error(settled.error);
    }
    const row = await remote.read().catch((cause: unknown) => {
      console.warn("saved settings not read back", cause instanceof Error ? cause.message : cause);
      return null;
    });
    return { row, retained: {} };
  }

  const outcome = await remote.sync(fullSettingsPayload(before, wanted, options.completed === true));
  if (!outcome.ok) {
    if (outcome.transient) {
      throw new Error(outcome.error);
    }
    const fallback = await writeDirect(remote, before, direct);
    if (!fallback.ok) {
      throw new Error(outcome.missing ? fallback.error : outcome.error);
    }
  }

  let after = await remote.read();
  if (!after) {
    return { row: null, retained: {} };
  }
  const missing = unappliedColumns(before, after, wanted);
  if (Object.keys(missing).length > 0) {
    const repaired = await writeDirect(remote, after, missing);
    if (!repaired.ok && repaired.transient) {
      throw new Error(repaired.error);
    }
    after = (await remote.read()) ?? after;
  }

  const retained: Record<string, RetainedSetting> = {};
  const expected = { ...stored, ...values };
  for (const [key, value] of Object.entries(unappliedSettings(expected, after))) {
    retained[key] = { value, remote: readSetting(key, after) ?? null };
  }
  return { row: after, retained };
}
