import { instanceKey, instanceScoped } from "@/lib/instance";
import { clearReplicas } from "@/lib/offline/durable/replicas";
import { MIRRORED_TABLES } from "@/lib/offline/tables";
import { isSchemaDetached } from "@/lib/supabase/disconnected";

/** Primary local database for this instance. Older copies used `<key>:manzuma-offline`. */
export const POS_DB_NAME = `${instanceKey}_pos_db`;
export const LEGACY_OFFLINE_DB_NAME = instanceScoped("manzuma-offline");
const DB_NAME = POS_DB_NAME;
const DB_VERSION = 2;
// Some browsers never answer an open request; callers must not wait forever.
const OPEN_TIMEOUT_MS = 8000;
export const LOCAL_SETTINGS_ID = "default";

export const OFFLINE_STORES = {
  kv: "kv",
  products: "products",
  storeSettings: "store_settings",
  posUsers: "pos_users",
  profiles: "profiles",
  heldCarts: "held_carts",
  offlineSalesQueue: "offline_sales_queue",
  syncQueue: "sync_queue",
  syncOutbox: "sync_outbox",
  syncMeta: "sync_meta",
  pinnedItems: "pinned_pos_items",
  returns: "returns",
  debts: "debts",
  outbox: "outbox",
} as const;

export type OfflineHeldCartRecord = {
  id: string;
  held_at: string;
  payload: unknown;
};

export type OfflineSaleQueueRecord = {
  id: string;
  idempotency_key: string;
  queued_at: string;
  status: string;
  payload: unknown;
};

export function canUseIdb(): boolean {
  if (isSchemaDetached()) {
    return false;
  }
  try {
    return typeof window !== "undefined" && typeof window.indexedDB !== "undefined" && window.indexedDB !== null;
  } catch (error) {
    // Some privacy settings throw on access.
    console.warn("IndexedDB is blocked", error);
    return false;
  }
}

/** Object stores carry the instance key, like every other storage name. */
export const physicalStore = (name: string): string => instanceScoped(name);

const ALL_STORES: string[] = [...new Set<string>([...Object.values(OFFLINE_STORES), ...MIRRORED_TABLES])];
const storeOptions = (name: string): IDBObjectStoreParameters | undefined => (name === OFFLINE_STORES.kv ? undefined : { keyPath: "id" });

/** Moves a store of an earlier version to its scoped name inside the upgrade transaction. */
function ensureStore(db: IDBDatabase, tx: IDBTransaction | null, name: string): void {
  const target = physicalStore(name);
  const legacy = db.objectStoreNames.contains(name) && tx !== null;
  if (legacy && !db.objectStoreNames.contains(target)) {
    const store = tx.objectStore(name);
    try {
      store.name = target;
      if (db.objectStoreNames.contains(target)) {
        return;
      }
    } catch (error) {
      console.warn("copying instead of renaming a local store", error);
    }
  }
  const store = db.objectStoreNames.contains(target) ? tx?.objectStore(target) : db.createObjectStore(target, storeOptions(name));
  if (legacy && store) {
    const cursor = tx.objectStore(name).openCursor();
    cursor.onsuccess = () => {
      const at = cursor.result;
      if (!at) {
        db.deleteObjectStore(name);
        return;
      }
      if (name === OFFLINE_STORES.kv) store.put(at.value, at.primaryKey);
      else store.put(at.value);
      at.continue();
    };
  }
}

/** A transaction addressed by the logical names in OFFLINE_STORES. */
export type LocalTx = {
  raw: IDBTransaction;
  objectStore: (name: string) => IDBObjectStore;
  abort: () => void;
  done: Promise<void>;
};

export function localTx(db: IDBDatabase, names: string | readonly string[], mode: IDBTransactionMode): LocalTx {
  const list = (typeof names === "string" ? [names] : names).map(physicalStore);
  let raw: IDBTransaction;
  try {
    raw = mode === "readwrite" ? db.transaction(list, mode, { durability: "strict" }) : db.transaction(list, mode);
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "InvalidStateError") {
      connection = null;
    }
    throw error;
  }
  const done = new Promise<void>((resolve, reject) => {
    raw.oncomplete = () => resolve();
    raw.onerror = () => reject(raw.error);
    raw.onabort = () => reject(raw.error ?? new Error("local transaction aborted"));
  });
  done.catch(() => undefined);
  return { raw, done, objectStore: (name) => raw.objectStore(physicalStore(name)), abort: () => raw.abort() };
}

let connection: Promise<IDBDatabase> | null = null;

function openNamed(name: string, version: number | null): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = version === null ? window.indexedDB.open(name) : window.indexedDB.open(name, version);
    let abandoned = false;
    const timer = setTimeout(() => {
      abandoned = true;
      reject(new Error("تعذر فتح التخزين المحلي."));
    }, OPEN_TIMEOUT_MS);
    request.onupgradeneeded = () => {
      if (name !== DB_NAME) {
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      for (const store of ALL_STORES) {
        ensureStore(db, request.transaction, store);
      }
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (abandoned) {
        db.close();
        return;
      }
      if (name === DB_NAME) {
        const forget = () => {
          connection = null;
        };
        db.onversionchange = () => {
          db.close();
          forget();
        };
        db.onclose = forget;
      }
      resolve(db);
    };
    request.onerror = () => {
      clearTimeout(timer);
      // A newer release already upgraded this database; its queue stays readable.
      if (version !== null && request.error?.name === "VersionError") {
        openNamed(name, null).then(resolve, reject);
        return;
      }
      reject(request.error ?? new Error("تعذر فتح التخزين المحلي."));
    };
  });
}

function requestResult<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function copyDatabase(from: IDBDatabase, to: IDBDatabase): Promise<void> {
  const names = Array.from(from.objectStoreNames).filter((name) => to.objectStoreNames.contains(name));
  if (names.length === 0) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const read = from.transaction(names, "readonly");
    const write = to.transaction(names, "readwrite");
    for (const name of names) {
      const source = read.objectStore(name);
      const target = write.objectStore(name);
      const cursor = source.openCursor();
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) {
          return;
        }
        if (source.keyPath === null) {
          target.put(at.value, at.key);
        } else {
          target.put(at.value);
        }
        at.continue();
      };
    }
    write.oncomplete = () => resolve();
    write.onerror = () => reject(write.error);
    write.onabort = () => reject(write.error ?? new Error("legacy copy aborted"));
    read.onerror = () => reject(read.error);
  });
}

async function migrateLegacyDatabase(target: IDBDatabase): Promise<void> {
  try {
    const listed = (await window.indexedDB.databases?.()) ?? [];
    const hasLegacy = listed.some((entry) => entry.name === LEGACY_OFFLINE_DB_NAME);
    if (!hasLegacy && listed.length > 0) {
      return;
    }
    const probe = target.transaction(physicalStore(OFFLINE_STORES.syncMeta), "readonly");
    const migrated = await requestResult(probe.objectStore(physicalStore(OFFLINE_STORES.syncMeta)).get("migrated"));
    if (migrated) {
      return;
    }
    const source = await openNamed(LEGACY_OFFLINE_DB_NAME, null).catch(() => null);
    if (source) {
      await copyDatabase(source, target);
      source.close();
    }
    const mark = target.transaction(physicalStore(OFFLINE_STORES.syncMeta), "readwrite");
    mark.objectStore(physicalStore(OFFLINE_STORES.syncMeta)).put({ id: "migrated", at: new Date().toISOString() });
    await new Promise<void>((resolve, reject) => {
      mark.oncomplete = () => resolve();
      mark.onerror = () => reject(mark.error);
    });
  } catch (error) {
    console.warn("legacy offline database not copied", error);
  }
}

function connect(version: number | null = DB_VERSION): Promise<IDBDatabase> {
  return openNamed(DB_NAME, version).then(async (db) => {
    await migrateLegacyDatabase(db);
    return db;
  });
}

export function openOfflineDb(): Promise<IDBDatabase> {
  connection ??= connect().catch((error: unknown) => {
    connection = null;
    throw error;
  });
  return connection;
}

/** Opens a transaction, reconnecting once when the browser dropped the connection. */
export async function beginTx(names: string | readonly string[], mode: IDBTransactionMode): Promise<LocalTx> {
  const db = await openOfflineDb();
  try {
    return localTx(db, names, mode);
  } catch (error) {
    if (connection !== null) {
      throw error;
    }
    return localTx(await openOfflineDb(), names, mode);
  }
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function read<T>(storeName: string, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = await beginTx(storeName, "readonly");
  return Promise.race([result(run(tx.objectStore(storeName))), tx.done.then(() => null as T)]);
}

async function write(storeName: string, run: (store: IDBObjectStore) => void): Promise<boolean> {
  if (!canUseIdb() || writesFrozen) {
    return false;
  }
  try {
    const tx = await beginTx(storeName, "readwrite");
    run(tx.objectStore(storeName));
    await tx.done;
    return true;
  } catch (error) {
    console.warn("local write failed", storeName, error);
    return false;
  }
}

/** Like kvGet, but a storage failure throws. */
export async function kvGetStrict<T>(key: string): Promise<T | null> {
  if (!canUseIdb()) {
    return null;
  }
  return ((await read(OFFLINE_STORES.kv, (store) => store.get(key))) as T | undefined) ?? null;
}

export async function kvGet<T>(key: string): Promise<T | null> {
  try {
    return await kvGetStrict<T>(key);
  } catch (error) {
    console.warn("local read failed", error);
    return null;
  }
}

export async function kvSet(key: string, value: unknown): Promise<boolean> {
  return write(OFFLINE_STORES.kv, (store) => store.put(value, key));
}

let writesFrozen = false;

export function offlineWritesFrozen(): boolean {
  return writesFrozen;
}

/** Drops cached shell and page data while keeping queued operations and frozen snapshots. */
export async function clearCachedShells(): Promise<void> {
  if (!canUseIdb()) {
    return;
  }

  try {
    const tx = await beginTx(
      [OFFLINE_STORES.kv, OFFLINE_STORES.storeSettings, OFFLINE_STORES.posUsers, OFFLINE_STORES.syncQueue, OFFLINE_STORES.returns, OFFLINE_STORES.debts, OFFLINE_STORES.outbox, ...MIRRORED_TABLES],
      "readwrite",
    );
    const kv = tx.objectStore(OFFLINE_STORES.kv);
    kv.delete("shell");
    kv.delete("auth.unlock");
    kv.delete("store_settings.current");
    kv.delete(IDBKeyRange.bound("module.", "module.\uffff"));
    tx.objectStore(OFFLINE_STORES.storeSettings).clear();
    tx.objectStore(OFFLINE_STORES.posUsers).clear();
    // Unsynced operations keep their working copy; the next account resets it.
    const queue = tx.objectStore(OFFLINE_STORES.syncQueue).getAll();
    queue.onsuccess = () => {
      if ((queue.result as Array<{ status?: string }>).some((item) => item.status !== "synced")) {
        return;
      }
      for (const table of MIRRORED_TABLES) {
        tx.objectStore(table).clear();
      }
      tx.objectStore(OFFLINE_STORES.returns).clear();
      tx.objectStore(OFFLINE_STORES.debts).clear();
      kv.delete(IDBKeyRange.bound("mirror.", "mirror.\uffff"));
    };
    await tx.done;
  } catch (error) {
    console.warn("clearing cached shell failed", error);
  }
}

const STALE_OFFLINE_DB = /manzuma-offline|pos1_demo|pos2_|unconfigured/i;

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const request = window.indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

/** Drops this instance database and leftover demo or earlier-copy databases. */
export async function deleteScopedOfflineDatabases(): Promise<void> {
  if (!canUseIdb()) {
    return;
  }
  if (connection) {
    try {
      (await connection).close();
    } catch (error) {
      console.warn("closing offline storage failed", error);
    }
    connection = null;
  }

  const names = new Set<string>([DB_NAME, LEGACY_OFFLINE_DB_NAME]);
  try {
    const listed = (await window.indexedDB.databases?.()) ?? [];
    for (const entry of listed) {
      if (entry.name && (entry.name === DB_NAME || entry.name === LEGACY_OFFLINE_DB_NAME || STALE_OFFLINE_DB.test(entry.name))) {
        names.add(entry.name);
      }
    }
  } catch (error) {
    console.warn("listing offline databases failed", error);
  }

  await Promise.all([...names].map((name) => deleteDatabase(name)));
}

/** Clears every store and blocks later writes until the page reloads. */
export async function clearOfflineDb(): Promise<boolean> {
  writesFrozen = true;
  await clearReplicas();
  if (!canUseIdb()) {
    return true;
  }

  try {
    const db = await openOfflineDb();
    const names = Array.from(db.objectStoreNames);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(names, "readwrite");
      for (const name of names) {
        tx.objectStore(name).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return true;
  } catch (error) {
    console.error("clearing offline storage failed", error);
    return false;
  }
}

async function replaceAll(storeName: string, rows: Array<Record<string, unknown>>): Promise<boolean> {
  return write(storeName, (store) => {
    store.clear();
    for (const row of rows) {
      store.put(row);
    }
  });
}

async function getAll<T>(storeName: string): Promise<T[]> {
  if (!canUseIdb()) {
    return [];
  }
  try {
    return ((await read(storeName, (store) => store.getAll())) as T[] | null) ?? [];
  } catch (error) {
    console.warn("local read failed", storeName, error);
    return [];
  }
}

export async function persistOfflinePosUsers(users: Array<{ id: string }>): Promise<boolean> {
  return replaceAll(OFFLINE_STORES.posUsers, users.map((user) => ({ ...user })));
}

export async function readOfflinePosUsers<T>(): Promise<T[]> {
  return getAll<T>(OFFLINE_STORES.posUsers);
}

export async function persistOfflineStoreSettings(
  settings: Record<string, unknown>,
): Promise<boolean> {
  // The shell placeholder shown before settings load has no name.
  if (!settings.store_name || settings.uninitialized === true) {
    return false;
  }
  await kvSet("store_settings.current", settings);
  return replaceAll(OFFLINE_STORES.storeSettings, [
    { ...settings, id: LOCAL_SETTINGS_ID, remote_id: settings.remote_id ?? settings.id },
  ]);
}

export async function readOfflineStoreSettings<T>(): Promise<T | null> {
  const rows = await getAll<T & { id?: string; remote_id?: string | boolean }>(OFFLINE_STORES.storeSettings);
  // Earlier versions stored the row under "current".
  const current = rows.find((row) => row.id === LOCAL_SETTINGS_ID) ?? rows.find((row) => row.id === "current") ?? rows[0];
  if (current) {
    if (current.remote_id === undefined) {
      return current;
    }
    const { remote_id: id, ...rest } = current;
    return { ...rest, id } as unknown as T;
  }
  return kvGet<T>("store_settings.current");
}

export async function persistOfflineProfile(
  profile: Record<string, unknown> & { id: string },
): Promise<boolean> {
  if (!profile.id || !(await write(OFFLINE_STORES.profiles, (store) => store.put(profile)))) {
    return false;
  }
  await kvSet("profiles.current", profile);
  return true;
}

export async function readOfflineProfile<T extends { id?: string }>(): Promise<T | null> {
  const cached = await kvGet<T>("profiles.current");
  if (cached?.id) {
    return cached;
  }
  const rows = await getAll<T>(OFFLINE_STORES.profiles);
  return rows[0] ?? null;
}

export async function persistOfflineHeldCarts(
  carts: Array<{ id: string; held_at?: string }>,
): Promise<boolean> {
  await kvSet("pos.held-carts", carts);
  return replaceAll(
    OFFLINE_STORES.heldCarts,
    carts.map((cart) => ({
      id: cart.id,
      held_at: cart.held_at ?? "",
      payload: cart,
    })),
  );
}

export async function readOfflineHeldCarts<T>(): Promise<T[]> {
  const rows = await getAll<OfflineHeldCartRecord>(OFFLINE_STORES.heldCarts);
  if (rows.length > 0) {
    return rows.map((row) => row.payload as T);
  }
  const cached = await kvGet<T[]>("pos.held-carts");
  return Array.isArray(cached) ? cached : [];
}

export async function persistOfflineSalesQueue(
  sales: Array<{ id: string; idempotency_key?: string; queued_at?: string; status?: string }>,
): Promise<boolean> {
  await kvSet("pos.offline-sales", sales);
  return replaceAll(
    OFFLINE_STORES.offlineSalesQueue,
    sales.map((sale) => ({
      id: sale.id,
      idempotency_key: sale.idempotency_key || sale.id,
      queued_at: sale.queued_at ?? "",
      status: sale.status ?? "pending",
      payload: sale,
    })),
  );
}

export async function readOfflineSalesQueue<T>(): Promise<T[]> {
  const rows = await getAll<OfflineSaleQueueRecord>(OFFLINE_STORES.offlineSalesQueue);
  if (rows.length > 0) {
    return rows.map((row) => row.payload as T);
  }
  const cached = await kvGet<T[]>("pos.offline-sales");
  return Array.isArray(cached) ? cached : [];
}
