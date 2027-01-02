import { mergeOutboxStores, parseOutboxList } from "@/lib/sync-logic";

const memory = new Map<string, string>();
const IDB_NAME = "cafe7070";
const IDB_STORE = "kv";
const OUTBOX_STORE_KEY = "cafe7070.outbox";

function parseValue<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function readLocal(key: string): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  if (memory.has(key)) {
    return memory.get(key) ?? null;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (raw !== null) {
      memory.set(key, raw);
    }
    return raw;
  } catch {
    return null;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(IDB_STORE)) {
        request.result.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("idb"));
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return;
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("idb"));
    });
    db.close();
  } catch {
    return;
  }
}

async function idbGetAll(): Promise<Array<[string, string]>> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return [];
  }
  try {
    const db = await openDb();
    const rows = await new Promise<Array<[string, string]>>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const store = tx.objectStore(IDB_STORE);
      const request = store.openCursor();
      const collected: Array<[string, string]> = [];
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve(collected);
          return;
        }
        if (typeof cursor.key === "string" && typeof cursor.value === "string") {
          collected.push([cursor.key, cursor.value]);
        }
        cursor.continue();
      };
      request.onerror = () => reject(request.error ?? new Error("idb"));
    });
    db.close();
    return rows;
  } catch {
    return [];
  }
}

export function readJson<T>(key: string, fallback: T): T {
  return parseValue(readLocal(key), fallback);
}

export function writeJson(key: string, value: unknown): void {
  if (typeof window === "undefined") {
    return;
  }
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    void idbSet(key, raw);
    return;
  }
  void idbSet(key, raw);
}

export function readList(key: string): unknown[] {
  const parsed = readJson<unknown>(key, []);
  return Array.isArray(parsed) ? parsed : [];
}

function mergeOutboxRaw(localRaw: string | null, idbRaw: string): string {
  return JSON.stringify(
    mergeOutboxStores(parseOutboxList(parseValue(localRaw, [])), parseOutboxList(parseValue(idbRaw, []))),
  );
}

export async function restorePersistentStore(): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }
  const rows = await idbGetAll();
  for (const [key, value] of rows) {
    if (key === OUTBOX_STORE_KEY) {
      const merged = mergeOutboxRaw(readLocal(key), value);
      memory.set(key, merged);
      try {
        window.localStorage.setItem(key, merged);
      } catch {
        /* keep memory + idb */
      }
      void idbSet(key, merged);
      continue;
    }
    if (readLocal(key)) {
      continue;
    }
    memory.set(key, value);
    try {
      window.localStorage.setItem(key, value);
    } catch {
      continue;
    }
  }
}
