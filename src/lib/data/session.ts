import { readPosSession } from "@/lib/auth/pos-session";
import { judgeSession, type PosUser } from "@/lib/auth/pos-user";
import type { AppDb } from "@/lib/data/db";
import { readLiveShift, type LiveShift } from "@/lib/data/shifts";
import {
  loadStoreSettings,
  type LiveStoreSettings,
} from "@/lib/data/settings";
import { isOnline } from "@/lib/offline/connectivity";
import { syncPosUsers } from "@/lib/sync/pos-users-sync";

export type LiveProfile = PosUser;

const RECHECK_MS = 1500;

async function verdictFor(db: AppDb, userId: string) {
  const result = await syncPosUsers(db);
  return result.ok ? judgeSession(result.users, userId) : ({ status: "unknown" } as const);
}

/**
 * Refreshes the signed-in user. A failed or empty lookup keeps the stored
 * session; only a revocation the database confirms twice ends it.
 */
export async function loadLiveProfile(db: AppDb, userId: string): Promise<LiveProfile | null> {
  const stored = readPosSession()?.user;
  if (!stored || stored.id !== userId) {
    return null;
  }
  if (!isOnline()) {
    return stored;
  }

  try {
    let verdict = await verdictFor(db, userId);
    if (verdict.status === "revoked") {
      await new Promise((resolve) => setTimeout(resolve, RECHECK_MS));
      verdict = isOnline() ? await verdictFor(db, userId) : { status: "unknown" };
    }
    if (verdict.status === "active") {
      return verdict.user;
    }
    return verdict.status === "revoked" ? { ...stored, is_active: false } : stored;
  } catch (cause) {
    console.warn("profile check failed", cause instanceof Error ? cause.message : "unknown");
    return stored;
  }
}

export async function loadLiveShellState(
  db: AppDb,
  userId: string,
): Promise<{
  profile: LiveProfile | null;
  storeSettings: LiveStoreSettings;
  activeShift: LiveShift | null;
  /** False when the shift could not be read and the last known one still applies. */
  shiftKnown: boolean;
}> {
  const [profile, storeSettings] = await Promise.all([
    loadLiveProfile(db, userId),
    loadStoreSettings(db),
  ]);

  const activeShift = profile?.is_active
    ? await readLiveShift(
        db,
        profile.id,
        storeSettings.currency_code,
        storeSettings.locale,
      )
    : null;

  return { profile, storeSettings, activeShift: activeShift ?? null, shiftKnown: activeShift !== undefined };
}
