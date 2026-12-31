const MAX_PART_LENGTH = 64;
const UNCONFIGURED_KEY = "unconfigured";

const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, "$2").trim();

/** FNV-1a, enough to tell apart inputs that sanitize to the same text. */
function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Keys end up in cookie names and an inline script, so only [a-z0-9_-] survive. */
function sanitize(value: string): string {
  if (!value) {
    return "";
  }
  const clean = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_PART_LENGTH);
  return clean === value ? clean : `${clean || "id"}-${fingerprint(value)}`;
}

function projectRef(supabaseUrl: string): string {
  if (!supabaseUrl) {
    return "";
  }
  let url: URL;
  try {
    url = new URL(supabaseUrl);
  } catch {
    return sanitize(`url-${supabaseUrl}`);
  }
  const hosted = /^([a-z0-9]+)\.supabase\.co$/.exec(url.hostname);
  if (hosted && !url.port) {
    return hosted[1];
  }
  return sanitize(`${url.host}${url.pathname.replace(/\/+$/, "")}`);
}

/**
 * Both inputs shape the key, so reusing an instance id with another
 * Supabase project still yields separate storage.
 */
export function deriveInstanceKey(supabaseUrl?: string | null, instanceId?: string | null): string {
  const project = projectRef(unquote(supabaseUrl ?? ""));
  const id = sanitize(unquote(instanceId ?? ""));
  if (!id || !project) {
    return id || project || UNCONFIGURED_KEY;
  }
  return id === project || id.endsWith(`_${project}`) ? id : `${id}_${project}`;
}

export const instanceKey = deriveInstanceKey(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_INSTANCE_ID,
);

const INSTANCE_PREFIX = `${instanceKey}:`;

/** Namespaces an IndexedDB, web storage, cache, channel or lock name. */
export function instanceScoped(name: string): string {
  return name.startsWith(INSTANCE_PREFIX) ? name : `${INSTANCE_PREFIX}${name}`;
}

export function instanceCookie(name: string): string {
  return `${instanceKey}.${name}`;
}

export function isInstanceScoped(name: string): boolean {
  return name.startsWith(INSTANCE_PREFIX);
}

/** Removes this deployment's entries and leaves other deployments' entries alone. */
export function clearInstanceStorage(storage: Storage): void {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && isInstanceScoped(key)) {
      keys.push(key);
    }
  }
  for (const key of keys) {
    storage.removeItem(key);
  }
}

const STALE_APP_KEY = /pos1_demo|pos2_|unconfigured:|^manzuma\./i;

/** Current instance keys plus leftover demo or earlier-copy caches. */
export function isAppStorageKey(key: string): boolean {
  return isInstanceScoped(key) || key === LEGACY_CLAIM_KEY || STALE_APP_KEY.test(key);
}

/** Clears this app's browser storage, including stale demo instance caches. */
export function clearAppStorage(storage: Storage): void {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && isAppStorageKey(key)) {
      keys.push(key);
    }
  }
  for (const key of keys) {
    storage.removeItem(key);
  }
}

// Storage written before names carried an instance key. The first instance
// opened on this address adopts it; any later one leaves it alone.
export const LEGACY_CLAIM_KEY = "manzuma.adopted-by";

/** Whether this instance owns the unscoped storage of earlier versions. */
export function ownsLegacyStorage(storage: Pick<Storage, "getItem" | "setItem">): boolean {
  const owner = storage.getItem(LEGACY_CLAIM_KEY);
  if (owner === null) {
    storage.setItem(LEGACY_CLAIM_KEY, instanceKey);
    return true;
  }
  return owner === instanceKey;
}

/** Moves unscoped entries to this instance's names. Entries already there win. */
export function adoptLegacyKeys(storage: Storage): number {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith("manzuma.") && key !== LEGACY_CLAIM_KEY) {
      keys.push(key);
    }
  }
  for (const key of keys) {
    const value = storage.getItem(key);
    const target = instanceScoped(key);
    if (value !== null && storage.getItem(target) === null) {
      storage.setItem(target, value);
    }
    storage.removeItem(key);
  }
  return keys.length;
}

export function adoptLegacyStorage(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    if (!ownsLegacyStorage(window.localStorage)) {
      return false;
    }
    adoptLegacyKeys(window.localStorage);
    adoptLegacyKeys(window.sessionStorage);
    return true;
  } catch (error) {
    console.warn("earlier browser storage not moved", error);
    return false;
  }
}

// Runs while modules load, before anything reads a scoped key.
adoptLegacyStorage();

/** public/sw.js is static, so it learns the key from its own URL. */
export const SERVICE_WORKER_URL = `/sw.js?instance=${encodeURIComponent(instanceKey)}`;

export function isInstanceWorker(worker: ServiceWorker | null | undefined): worker is ServiceWorker {
  return worker ? new URL(worker.scriptURL).searchParams.get("instance") === instanceKey : false;
}
