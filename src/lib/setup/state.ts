import { instanceCookie, instanceScoped } from "@/lib/instance";
import { kvGet, kvSet } from "@/lib/offline-db";
import { canUsePosLocalCache } from "@/lib/supabase/disconnected";

export const SETUP_PATH = "/setup";
export const SETUP_COOKIE = instanceCookie("manzuma_setup");
const SETUP_STORAGE_KEY = instanceScoped("manzuma.setup-completed.v1");
const SETUP_IDB_KEY = "setup.completed";

export function parseSetupFlag(value: unknown): boolean | null {
  if (value === true || value === "1") {
    return true;
  }
  if (value === false || value === "0") {
    return false;
  }
  return null;
}

/** Stores without the column count as configured. */
export function resolveSetupCompleted(fromDb: unknown, local: boolean | null): boolean {
  return parseSetupFlag(fromDb) ?? local ?? true;
}

export function loadLocalSetupFlag(): boolean | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return parseSetupFlag(window.localStorage.getItem(SETUP_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function markLocalSetupFlag(completed: boolean): void {
  if (!canUsePosLocalCache()) {
    return;
  }
  const value = completed ? "1" : "0";
  document.cookie = `${SETUP_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax`;
  try {
    window.localStorage.setItem(SETUP_STORAGE_KEY, value);
  } catch (error) {
    console.warn("setup flag kept in cookie and IndexedDB only", error);
  }
  void kvSet(SETUP_IDB_KEY, completed);
}

export async function saveLocalSetupFlag(completed: boolean): Promise<void> {
  markLocalSetupFlag(completed);
  await kvSet(SETUP_IDB_KEY, completed);
}

export async function hydrateLocalSetupFlag(): Promise<boolean | null> {
  const stored = parseSetupFlag(await kvGet<boolean>(SETUP_IDB_KEY)) ?? loadLocalSetupFlag();
  if (stored !== null) {
    markLocalSetupFlag(stored);
  }
  return stored;
}
