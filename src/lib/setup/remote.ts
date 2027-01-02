import type { SupabaseClient } from "@supabase/supabase-js";

import { asRecord } from "@/lib/auth/pos-user";
import type { AppDb } from "@/lib/data/db";
import { hasPosUsers, isMissingFunction } from "@/lib/data/pos-users";
import { fetchSettingsRow } from "@/lib/settings/canonical-row";
import { callPosRpc } from "@/lib/supabasePosClient";
import { parseHasUsers, resolveStoreConfigured, type RemoteSetupState } from "@/lib/setup/access";
import { parseSetupFlag } from "@/lib/setup/state";
import { isSchemaDetached } from "@/lib/supabase/disconnected";

type RpcError = { code?: string; message?: string };

/** Network failures, timeouts and outages say nothing about the store. */
function isUnreachable({ error, status }: { error: RpcError | null; status?: number }): boolean {
  if (!error) {
    return false;
  }
  const code = error.code ?? "";
  return !code || (status ?? 0) >= 500 || status === 429 || code.startsWith("08") || code.startsWith("PGRST00") || code.startsWith("57");
}

async function readHasUsers(db: AppDb, timeoutMs: number): Promise<boolean | null> {
  const response = await callPosRpc(db as unknown as SupabaseClient, "has_pos_users", undefined, AbortSignal.timeout(timeoutMs));
  const answer = response.error ? null : parseHasUsers(response.data);
  if (answer !== null || isUnreachable(response)) {
    return answer;
  }

  // Seeded stores may expose pos_users without has_pos_users or list_pos_users.
  if (response.error && isMissingFunction(response.error, response.status)) {
    return hasPosUsers(db, timeoutMs);
  }

  // Databases without has_pos_users still answer through the user list.
  const listed = await callPosRpc(db as unknown as SupabaseClient, "list_pos_users", undefined, AbortSignal.timeout(timeoutMs));
  if (listed.error) {
    console.warn("pos users check failed", listed.error.code || "network");
    return hasPosUsers(db, timeoutMs);
  }
  const body = asRecord(listed.data);
  const rows = Array.isArray(listed.data) ? listed.data : body?.ok === false ? null : body?.users;
  // An empty or unexpected body is no proof that the store has no users.
  return Array.isArray(rows) ? rows.length > 0 : null;
}

async function readSetupCompleted(db: AppDb, timeoutMs: number): Promise<boolean | null> {
  const response = await fetchSettingsRow(db, "*", {
    signal: AbortSignal.timeout(timeoutMs),
    retry: false,
  });
  if (isUnreachable(response)) {
    return null;
  }
  if (!response.error && !response.data) {
    return false;
  }
  if (!response.error && response.data) {
    if ("setup_completed" in response.data) {
      return parseSetupFlag(response.data.setup_completed) ?? false;
    }
    // Compact schemas have no setup flag; first-time setup records completion locally.
    return false;
  }

  // Row security can hide store_settings before sign-in.
  const status = await callPosRpc(db as unknown as SupabaseClient, "get_setup_status", undefined, AbortSignal.timeout(timeoutMs));
  if (!status.error) {
    return parseSetupFlag(asRecord(status.data)?.setup_completed);
  }
  return response.error?.code === "42703" || response.error?.code === "PGRST204" ? false : null;
}

export async function readRemoteSetupState(db: AppDb, timeoutMs = 5000): Promise<RemoteSetupState> {
  if (isSchemaDetached()) {
    return { hasUsers: true, setupCompleted: true };
  }
  const settle = (reading: Promise<boolean | null>) =>
    reading.catch((cause: unknown) => {
      console.warn("setup status unavailable", cause instanceof Error ? cause.name : "unknown");
      return null;
    });
  const [hasUsers, setupCompleted] = await Promise.all([
    settle(readHasUsers(db, timeoutMs)),
    settle(readSetupCompleted(db, timeoutMs)),
  ]);
  return { hasUsers, setupCompleted };
}

/** Returns null when the database cannot tell whether the store is in use. */
export async function readRemoteConfigured(db: AppDb, timeoutMs?: number): Promise<boolean | null> {
  return resolveStoreConfigured(await readRemoteSetupState(db, timeoutMs));
}
