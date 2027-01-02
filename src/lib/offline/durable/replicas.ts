import { instanceKey, instanceScoped } from "@/lib/instance";
import { isSchemaDetached } from "@/lib/supabase/disconnected";

export type ReplicaSection = "queue" | "settings" | "legacy";
export type ReplicaName = "local" | "idb" | "opfs" | "cache";

/** One copy of a section of unsynced work. A higher `rev` is newer. */
export type Envelope<T = unknown> = {
  v: 1;
  instance: string;
  section: ReplicaSection;
  rev: number;
  saved_at: string;
  data: T;
};

export type Replica = {
  name: ReplicaName;
  read: (section: ReplicaSection) => Promise<string | null>;
  write: (section: ReplicaSection, raw: string) => Promise<void>;
  clear: () => Promise<void>;
};

const SECTIONS: ReplicaSection[] = ["queue", "settings", "legacy"];
const IO_TIMEOUT_MS = 2500;
const localKey = (section: ReplicaSection) => instanceScoped(`manzuma.durable.${section}.v1`);
const BACKUP_DB = instanceScoped("manzuma-backup");
const BACKUP_STORE = instanceScoped("snapshots");
// Outside the "manzuma-" prefix, which the service worker cleans up on updates.
const BACKUP_CACHE = instanceScoped("durable-queue");
const OPFS_DIR = `${instanceKey}_durable`;

let frozen = false;

export function parseEnvelope<T = unknown>(raw: string | null | undefined, section: ReplicaSection): Envelope<T> | null {
  if (!raw) {
    return null;
  }
  try {
    const value = JSON.parse(raw) as Partial<Envelope<T>> | null;
    if (!value || value.v !== 1 || value.instance !== instanceKey || value.section !== section || !Number.isFinite(value.rev) || value.data == null) {
      return null;
    }
    return value as Envelope<T>;
  } catch (error) {
    console.warn("ignoring an unreadable backup copy", section, error instanceof Error ? error.name : "");
    return null;
  }
}

export function makeEnvelope<T>(section: ReplicaSection, rev: number, data: T): Envelope<T> {
  return { v: 1, instance: instanceKey, section, rev, saved_at: new Date().toISOString(), data };
}

/** A revision that follows every one seen, even after the clock moved back. */
export function nextRev(...seen: Array<number | null | undefined>): number {
  return Math.max(Date.now(), ...seen.map((rev) => (Number.isFinite(rev) ? (rev as number) + 1 : 0)));
}

export function newest<T>(copies: Array<Envelope<T> | null | undefined>): Envelope<T> | null {
  return copies.reduce<Envelope<T> | null>((best, copy) => (copy && (!best || copy.rev > best.rev) ? copy : best), null);
}

function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("storage timeout")), IO_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

const localReplica: Replica = {
  name: "local",
  read: async (section) => window.localStorage.getItem(localKey(section)),
  write: async (section, raw) => window.localStorage.setItem(localKey(section), raw),
  clear: async () => SECTIONS.forEach((section) => window.localStorage.removeItem(localKey(section))),
};

let backupDb: Promise<IDBDatabase> | null = null;

function openBackupDb(): Promise<IDBDatabase> {
  backupDb ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(BACKUP_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(BACKUP_STORE)) {
        request.result.createObjectStore(BACKUP_STORE);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        backupDb = null;
      };
      db.onclose = () => {
        backupDb = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    backupDb = null;
    throw error;
  });
  return backupDb;
}

async function backupTx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openBackupDb();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(BACKUP_STORE, mode);
      const request = run(tx.objectStore(BACKUP_STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("backup transaction aborted"));
    } catch (error) {
      backupDb = null;
      reject(error);
    }
  });
}

const idbReplica: Replica = {
  name: "idb",
  read: async (section) => (await backupTx<string | undefined>("readonly", (store) => store.get(section))) ?? null,
  write: async (section, raw) => void (await backupTx("readwrite", (store) => store.put(raw, section))),
  clear: async () => void (await backupTx("readwrite", (store) => store.clear())),
};

const cacheKey = (section: ReplicaSection) => new URL(`/__durable/${section}`, window.location.origin).href;

const cacheReplica: Replica = {
  name: "cache",
  read: async (section) => (await (await caches.open(BACKUP_CACHE)).match(cacheKey(section)))?.text() ?? null,
  write: async (section, raw) =>
    (await caches.open(BACKUP_CACHE)).put(cacheKey(section), new Response(raw, { headers: { "content-type": "application/json" } })),
  clear: async () => void (await caches.delete(BACKUP_CACHE)),
};

const opfsDir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(OPFS_DIR, { create: true });
const slotName = (section: ReplicaSection, slot: number) => `${section}.${slot}.json`;

async function readSlot(dir: FileSystemDirectoryHandle, name: string): Promise<string | null> {
  try {
    return await (await (await dir.getFileHandle(name)).getFile()).text();
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "NotFoundError") {
      return null;
    }
    throw error;
  }
}

let worker: Worker | null = null;
let ticket = 0;

// Inlined so it also starts while offline.
const WORKER_SOURCE = `self.onmessage = async ({ data: { id, dir, name, raw } }) => {
  let handle = null;
  try {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true });
    handle = await (await folder.getFileHandle(name, { create: true })).createSyncAccessHandle();
    await handle.truncate(0);
    await handle.write(new TextEncoder().encode(raw), { at: 0 });
    await handle.flush();
    await handle.close();
    self.postMessage({ id });
  } catch (error) {
    try { if (handle) await handle.close(); } catch (e) { console.warn("backup file not closed", e); }
    self.postMessage({ id, error: (error && error.name) || "write failed" });
  }
};`;

function startWorker(): Worker {
  const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
  return new Worker(url);
}

/** Safari before 26 writes to OPFS only from a worker. */
function writeInWorker(name: string, raw: string): Promise<void> {
  worker ??= startWorker();
  const active = worker;
  const id = ++ticket;
  return new Promise((resolve, reject) => {
    const stop = () => {
      active.removeEventListener("message", onMessage);
      active.removeEventListener("error", onError);
    };
    const onMessage = (event: MessageEvent<{ id: number; error?: string }>) => {
      if (event.data?.id === id) {
        stop();
        if (event.data.error) reject(new Error(event.data.error));
        else resolve();
      }
    };
    const onError = () => {
      stop();
      worker = null;
      reject(new Error("storage worker unavailable"));
    };
    active.addEventListener("message", onMessage);
    active.addEventListener("error", onError);
    active.postMessage({ id, dir: OPFS_DIR, name, raw });
  });
}

// Two slots per section, so a write cut short leaves the other one intact.
const opfsReplica: Replica = {
  name: "opfs",
  read: async (section) => {
    const dir = await opfsDir();
    const copies = (await Promise.all([0, 1].map((slot) => readSlot(dir, slotName(section, slot))))).map((raw) => parseEnvelope(raw, section));
    const best = newest(copies);
    return best ? JSON.stringify(best) : null;
  },
  write: async (section, raw) => {
    const dir = await opfsDir();
    const first = parseEnvelope(await readSlot(dir, slotName(section, 0)), section);
    const second = parseEnvelope(await readSlot(dir, slotName(section, 1)), section);
    const name = slotName(section, !first || (second && first.rev < second.rev) ? 0 : 1);
    const handle = await dir.getFileHandle(name, { create: true });
    if (typeof handle.createWritable !== "function") {
      await writeInWorker(name, raw);
      return;
    }
    const stream = await handle.createWritable();
    await stream.write(raw);
    await stream.close();
  },
  clear: async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(OPFS_DIR, { recursive: true }).catch((error: { name?: string }) => {
      if (error?.name !== "NotFoundError") throw error;
    });
  },
};

function replicas(): Replica[] {
  if (typeof window === "undefined" || isSchemaDetached()) {
    return [];
  }
  const list = [localReplica];
  if (typeof window.indexedDB !== "undefined" && window.indexedDB) list.push(idbReplica);
  if (typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function") list.push(opfsReplica);
  if (typeof caches !== "undefined") list.push(cacheReplica);
  return list;
}

const warned = new Set<string>();
function warnOnce(name: string, action: string, error: unknown): void {
  if (!warned.has(name + action)) {
    warned.add(name + action);
    console.warn(`backup copy (${name}) ${action} failed`, error instanceof Error ? error.name || error.message : "unknown");
  }
}

export type StoredCopy<T> = { replica: ReplicaName; copy: Envelope<T> | null };

/** Every readable copy of a section. Stores that fail are left out. */
export async function readReplicas<T>(section: ReplicaSection, stores: Replica[] = replicas()): Promise<StoredCopy<T>[]> {
  const found = await Promise.all(
    stores.map(async (store): Promise<StoredCopy<T> | null> => {
      try {
        return { replica: store.name, copy: parseEnvelope<T>(await bounded(store.read(section)), section) };
      } catch (error) {
        warnOnce(store.name, "read", error);
        return null;
      }
    }),
  );
  return found.filter((entry): entry is StoredCopy<T> => entry !== null);
}

export function readLocalReplica<T>(section: ReplicaSection): Envelope<T> | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return parseEnvelope<T>(window.localStorage.getItem(localKey(section)), section);
  } catch (error) {
    warnOnce("local", "read", error);
    return null;
  }
}

/** Written before returning, so a tab closed right away still leaves a copy. */
export function writeLocalReplica<T>(envelope: Envelope<T>, compact?: (data: T) => T): boolean {
  if (frozen || typeof window === "undefined") {
    return false;
  }
  const key = localKey(envelope.section);
  if ((readLocalReplica(envelope.section)?.rev ?? 0) > envelope.rev) {
    return true;
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(envelope));
    return true;
  } catch (error) {
    warnOnce("local", "write", error);
  }
  if (!compact) {
    return false;
  }
  try {
    window.localStorage.setItem(key, JSON.stringify({ ...envelope, data: compact(envelope.data) }));
    return true;
  } catch (error) {
    warnOnce("local", "compact write", error);
    return false;
  }
}

const latest = new Map<ReplicaSection, Envelope>();
const writing = new Map<ReplicaSection, Promise<ReplicaName[]>>();

async function writeOthers(envelope: Envelope, stores: Replica[]): Promise<ReplicaName[]> {
  const raw = JSON.stringify(envelope);
  const done = await Promise.all(
    stores.map(async (store) => {
      try {
        await bounded(
          (async () => {
            // Another tab may have stored a later copy.
            const held = parseEnvelope(await store.read(envelope.section), envelope.section);
            if (!frozen && (!held || held.rev < envelope.rev)) {
              await store.write(envelope.section, raw);
            }
          })(),
        );
        return store.name;
      } catch (error) {
        warnOnce(store.name, "write", error);
        return null;
      }
    }),
  );
  return done.filter((name): name is ReplicaName => name !== null);
}

/** Copies `envelope` to every store. Resolves with the stores that hold it. */
export async function writeReplicas<T>(envelope: Envelope<T>, compact?: (data: T) => T, stores?: Replica[]): Promise<ReplicaName[]> {
  if (frozen) {
    return [];
  }
  if (stores) {
    return writeOthers(envelope, stores);
  }
  const local = writeLocalReplica(envelope, compact);
  const { section } = envelope;
  const queued = latest.get(section);
  if (!queued || queued.rev < envelope.rev) {
    latest.set(section, envelope);
  }
  let run = writing.get(section);
  if (!run) {
    run = (async () => {
      let held: ReplicaName[] = [];
      for (let next = latest.get(section); next; next = latest.get(section)) {
        latest.delete(section);
        held = await writeOthers(next, replicas().filter((store) => store.name !== "local"));
      }
      writing.delete(section);
      return held;
    })();
    writing.set(section, run);
  }
  const held = await run;
  return local ? ["local", ...held] : held;
}

/** Only for an explicit reset of this device. Blocks later writes until reload. */
export async function clearReplicas(): Promise<void> {
  frozen = true;
  latest.clear();
  await Promise.all([...writing.values()]);
  await Promise.all(replicas().map((store) => bounded(store.clear()).catch((error: unknown) => warnOnce(store.name, "clear", error))));
}
