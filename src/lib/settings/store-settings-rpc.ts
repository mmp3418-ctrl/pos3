import type { SupabaseClient } from "@supabase/supabase-js";

import { isTransient } from "@/lib/offline/remote";
import { callPosRpc, isMissingRpc, observePosTable } from "@/lib/supabasePosClient";
import { CANONICAL_SETTINGS_ID } from "@/lib/settings/canonical-row";
import type { SettingsPatch } from "@/lib/settings/columns";
import type { WriteOutcome } from "@/lib/settings/remote-write";

export const STORE_SETTINGS_RPCS = [
  "pos3_save_settings",
  "upsert_store_settings_sync",
  "upsert_store_settings",
  "save_store_settings",
] as const;

export type StoreSettingsRpcName = (typeof STORE_SETTINGS_RPCS)[number];

type RpcError = { code?: string; message?: string; details?: string | null };
type RpcResult = { data: unknown; error: RpcError | null; status: number };

const SCHEMA_RELOAD_CODES = new Set(["PGRST000", "PGRST001", "PGRST002", "PGRST003"]);

export function isMissingSettingsFunction(error: RpcError | null, status?: number): boolean {
  if (!error && status !== 404) {
    return false;
  }
  const code = error?.code ?? "";
  if (SCHEMA_RELOAD_CODES.has(code)) {
    return false;
  }
  const message = `${error?.message ?? ""} ${error?.details ?? ""}`;
  if (code === "PGRST202" || code === "PGRST205" || code === "42883" || /could not find the (function|table)/i.test(message)) {
    return true;
  }
  return status === 404 || isMissingRpc(error, status);
}

function compactColumns(payload: SettingsPatch): SettingsPatch {
  const row: SettingsPatch = {
    id: typeof payload.id === "string" || typeof payload.id === "boolean" ? payload.id : CANONICAL_SETTINGS_ID,
  };
  const name = payload.store_name ?? payload.name;
  const currency = payload.currency ?? payload.currency_code;
  if (typeof name === "string" && name.trim()) {
    row.store_name = name.trim();
  }
  if (typeof currency === "string" && currency.trim()) {
    row.currency = currency.trim();
  }
  if (typeof payload.tax_rate === "number" && Number.isFinite(payload.tax_rate)) {
    row.tax_rate = payload.tax_rate;
  }
  if (typeof payload.updated_at === "string") {
    row.updated_at = payload.updated_at;
  }
  return row;
}

/** Argument shapes tried for each settings RPC, in order. */
export function storeSettingsArgShapes(name: StoreSettingsRpcName, payload: SettingsPatch): SettingsPatch[] {
  if (name === "upsert_store_settings_sync") {
    return [{ p_payload: payload }];
  }
  const compact = compactColumns(payload);
  return [
    { p_payload: payload },
    { p_settings: payload },
    { p_values: payload },
    {
      p_store_name: compact.store_name ?? null,
      p_currency: compact.currency ?? null,
      p_tax_rate: compact.tax_rate ?? 0,
    },
    compact,
  ];
}

function logAttempt(rpc: string, args: SettingsPatch, error: RpcError | null, status: number): void {
  console.info("store settings save", {
    rpc,
    argKeys: Object.keys(args),
    args,
    status,
    code: error?.code ?? null,
    message: error?.message ?? null,
  });
}

function envelopeFailed(data: unknown): boolean {
  const value = Array.isArray(data) ? data[0] : data;
  if (value === false) {
    return true;
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  const body = value as Record<string, unknown>;
  return body.ok === false || body.success === false || (Boolean(body.error) && body.ok !== true);
}

function tableOutcome(error: RpcError | null, status: number, fallback: string): WriteOutcome {
  return {
    ok: false,
    error: error?.message || fallback,
    missing: error?.code === "PGRST205" || error?.code === "42P01",
    transient: isTransient({ data: null, error, status }),
  };
}

async function writeSettingsRow(
  db: SupabaseClient,
  row: SettingsPatch,
  timeout: () => AbortSignal,
): Promise<WriteOutcome> {
  const written = await observePosTable(
    "store_settings",
    db.from("store_settings").upsert(row, { onConflict: "id" }).select("id").abortSignal(timeout()),
    row,
  );
  if (!written.error && written.data?.length) {
    return { ok: true };
  }

  const { id, ...columns } = row;
  const updated = await observePosTable(
    "store_settings",
    db.from("store_settings").update(columns).eq("id", id).select("id").abortSignal(timeout()),
    columns,
  );
  if (!updated.error && updated.data?.length) {
    return { ok: true };
  }

  const inserted = await observePosTable(
    "store_settings",
    db.from("store_settings").insert(row).select("id").abortSignal(timeout()),
    row,
  );
  if (!inserted.error && inserted.data?.length) {
    return { ok: true };
  }

  const failed = inserted.error ? inserted : updated.error ? updated : written;
  console.info("store settings table fallback failed", {
    code: failed.error?.code ?? null,
    message: failed.error?.message ?? null,
    status: failed.status,
  });
  return tableOutcome(failed.error, failed.status, "تعذر حفظ إعدادات المتجر في قاعدة البيانات.");
}

async function upsertStoreSettingsRow(
  db: SupabaseClient,
  payload: SettingsPatch,
  timeout: () => AbortSignal,
): Promise<WriteOutcome> {
  const row = compactColumns(payload);
  console.info("store settings save", {
    rpc: "store_settings.upsert",
    argKeys: Object.keys(row),
    args: row,
  });

  const outcome = await writeSettingsRow(db, row, timeout);
  if (outcome.ok || outcome.transient) {
    return outcome;
  }

  if (typeof row.store_name === "string" || typeof row.currency === "string") {
    const aliased: SettingsPatch = { id: row.id };
    if (typeof row.store_name === "string") {
      aliased.name = row.store_name;
    }
    if (typeof row.currency === "string") {
      aliased.currency_code = row.currency;
    }
    if (typeof row.tax_rate === "number") {
      aliased.tax_rate = row.tax_rate;
    }
    if (typeof row.updated_at === "string") {
      aliased.updated_at = row.updated_at;
    }
    const retry = await writeSettingsRow(db, aliased, timeout);
    if (retry.ok || retry.transient) {
      return retry;
    }
  }

  if (row.id === CANONICAL_SETTINGS_ID) {
    const legacy = await writeSettingsRow(db, { ...row, id: true }, timeout);
    if (legacy.ok || legacy.transient) {
      return legacy;
    }
  }

  return outcome;
}

/**
 * Tries the primary settings RPC, then known fallbacks. If every RPC is missing,
 * writes `public.store_settings` directly.
 */
export async function syncStoreSettings(
  db: SupabaseClient,
  payload: SettingsPatch,
  timeout: () => AbortSignal,
): Promise<WriteOutcome> {
  let lastMissing: RpcError | null = null;

  for (const name of STORE_SETTINGS_RPCS) {
    for (const args of storeSettingsArgShapes(name, payload)) {
      const response = (await callPosRpc(db, name, args as Record<string, unknown>, timeout())) as RpcResult;
      logAttempt(name, args, response.error, response.status);
      if (response.error && isMissingSettingsFunction(response.error, response.status)) {
        lastMissing = response.error;
        continue;
      }
      if (response.error) {
        return {
          ok: false,
          error: response.error.message || "تعذر حفظ إعدادات المتجر.",
          missing: false,
          transient: isTransient({ data: null, error: response.error, status: response.status }),
        };
      }
      if (envelopeFailed(response.data)) {
        return { ok: false, error: "رفضت قاعدة البيانات حفظ الإعدادات. أعد المحاولة." };
      }
      return { ok: true };
    }
  }

  console.info("store settings RPCs missing; writing public.store_settings", {
    code: lastMissing?.code ?? "PGRST202",
    message: lastMissing?.message ?? null,
  });
  return upsertStoreSettingsRow(db, payload, timeout);
}
