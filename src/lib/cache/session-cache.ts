import { idbSet, IDB_KEYS } from "@/lib/cache/idb";
import { instanceCookie, instanceScoped, clearInstanceStorage } from "@/lib/instance";
import { persistOfflineStoreSettings } from "@/lib/offline-db";
import { canUsePosLocalCache } from "@/lib/supabase/disconnected";

const SHELL_KEY = instanceScoped("manzuma.shell.v1");
const SHELL_COOKIE = instanceCookie("manzuma_shell");
const MODULE_PREFIX = instanceScoped("manzuma.module.v1.");

const snapshotMemo = new Map<string, { raw: string; value: unknown }>();
let cacheFrozen = false;

function canUseSessionStorage(): boolean {
  return (
    canUsePosLocalCache() &&
    !cacheFrozen &&
    typeof window !== "undefined" &&
    typeof window.sessionStorage !== "undefined"
  );
}

/** Wipes session caches and blocks rewrites until the page reloads. */
export function wipeSessionCache(): void {
  clearSessionCache();
  clearShellCookie();
  snapshotMemo.clear();
  cacheFrozen = true;
  clearInstanceStorage(window.sessionStorage);
}

function readRaw(key: string): string {
  if (!canUseSessionStorage()) {
    return "";
  }

  return window.sessionStorage.getItem(key) ?? "";
}

export function readSessionCache<T>(rawKey: string): T | null {
  const key = instanceScoped(rawKey);
  const raw = readRaw(key);
  const memo = snapshotMemo.get(key);
  if (memo && memo.raw === raw) {
    return memo.value as T | null;
  }

  if (!raw) {
    snapshotMemo.set(key, { raw, value: null });
    return null;
  }

  try {
    const value = JSON.parse(raw) as T;
    snapshotMemo.set(key, { raw, value });
    return value;
  } catch {
    snapshotMemo.set(key, { raw, value: null });
    return null;
  }
}

export function writeSessionCache(rawKey: string, value: unknown): void {
  const key = instanceScoped(rawKey);
  if (!canUseSessionStorage()) {
    return;
  }

  try {
    const raw = JSON.stringify(value);
    window.sessionStorage.setItem(key, raw);
    snapshotMemo.set(key, { raw, value });
  } catch {
    // Quota or private-mode failures should not block navigation.
  }
}

export function subscribeSessionCache(onStoreChange: () => void): () => void {
  if (!canUseSessionStorage()) {
    return () => undefined;
  }

  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

export function readShellCache<T>(): T | null {
  return readSessionCache<T>(SHELL_KEY);
}

export function writeShellCache(value: unknown): void {
  writeSessionCache(SHELL_KEY, value);
  writeShellCookie(value);
  void idbSet(IDB_KEYS.shell, value);
}

export function parseShellCookie(raw: string | undefined): unknown {
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(decodeURIComponent(raw)) as unknown;
  } catch {
    return null;
  }
}

export function readShellCookieFromDocument(): unknown {
  if (typeof document === "undefined") {
    return null;
  }

  const prefix = `${SHELL_COOKIE}=`;
  const parts = document.cookie.split("; ");
  for (const part of parts) {
    if (part.startsWith(prefix)) {
      return parseShellCookie(part.slice(prefix.length));
    }
  }

  return null;
}

function writeShellCookie(value: unknown): void {
  if (cacheFrozen || typeof document === "undefined") {
    return;
  }

  try {
    document.cookie = `${SHELL_COOKIE}=${encodeURIComponent(JSON.stringify(value))}; Path=/; SameSite=Lax`;
  } catch {
    // Cookie write failures should not block navigation.
  }
}

export function clearShellCookie(): void {
  if (typeof document === "undefined") {
    return;
  }

  document.cookie = `${SHELL_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

export { SHELL_COOKIE };

export function readModuleCache<T>(moduleKey: string): T | null {
  return readSessionCache<T>(`${MODULE_PREFIX}${moduleKey}`);
}

export function writeModuleCache(moduleKey: string, value: unknown): void {
  writeSessionCache(`${MODULE_PREFIX}${moduleKey}`, value);
  void idbSet(`module.${moduleKey}`, value);
  if (moduleKey === "settings" && value && typeof value === "object") {
    void persistOfflineStoreSettings(value as Record<string, unknown>);
  }
}

export function clearSessionCache(): void {
  if (!canUseSessionStorage()) {
    return;
  }

  const keys: string[] = [];
  for (let index = 0; index < window.sessionStorage.length; index += 1) {
    const key = window.sessionStorage.key(index);
    if (key && (key === SHELL_KEY || key.startsWith(MODULE_PREFIX))) {
      keys.push(key);
    }
  }

  for (const key of keys) {
    window.sessionStorage.removeItem(key);
    snapshotMemo.delete(key);
  }

  clearShellCookie();
}
