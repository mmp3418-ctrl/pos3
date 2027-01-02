import { idbGet, idbSet } from "@/lib/cache/idb";
import { instanceScoped } from "@/lib/instance";
import { OFFLINE_STORES, beginTx, canUseIdb } from "@/lib/offline-db";
import { putExtraOutbox } from "@/lib/offline/outbox-extra";
import { canUsePosLocalCache } from "@/lib/supabase/disconnected";

/** References only: price and stock always come from the live catalog. */
export type PinnedRef = {
  product_id: string;
  sort_order: number;
};

export type PinnedState = {
  items: PinnedRef[];
  updated_at: string;
  pending: boolean;
};

export const PINNED_LIMIT = 12;
export const PINNED_STORAGE_KEY = instanceScoped("manzuma.pos.pinned-items.v1");
export const PINNED_EVENT = "manzuma.pos.pinned-items.changed";
export const PINNED_FULL_NOTICE = `امتلأت قائمة المثبتات (${PINNED_LIMIT}). ألغِ تثبيت صنف قبل إضافة آخر.`;

const IDB_KEY = "pos.pinned-items";
const EMPTY_AT = "1970-01-01T00:00:00.000Z";

const emptyState = (): PinnedState => ({ items: [], updated_at: EMPTY_AT, pending: false });

function isProductId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 80;
}

/** Keeps product_id and sort_order only, drops duplicates, and reindexes from zero. */
export function normalizePinnedItems(raw: unknown): PinnedRef[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const seen = new Set<string>();
  const ranked: Array<{ product_id: string; sort_order: number; index: number }> = [];
  raw.forEach((entry, index) => {
    if (!entry || typeof entry !== "object") {
      return;
    }
    const row = entry as { product_id?: unknown; sort_order?: unknown };
    if (!isProductId(row.product_id) || seen.has(row.product_id)) {
      return;
    }
    seen.add(row.product_id);
    const order = typeof row.sort_order === "number" && Number.isFinite(row.sort_order) ? row.sort_order : index;
    ranked.push({ product_id: row.product_id, sort_order: order, index });
  });

  ranked.sort((a, b) => a.sort_order - b.sort_order || a.index - b.index);
  return ranked.slice(0, PINNED_LIMIT).map((row, sort_order) => ({ product_id: row.product_id, sort_order }));
}

export function parsePinnedState(raw: unknown): PinnedState {
  if (!raw || typeof raw !== "object") {
    return emptyState();
  }
  const value = raw as { items?: unknown; updated_at?: unknown; pending?: unknown };
  const updated_at = typeof value.updated_at === "string" && value.updated_at ? value.updated_at : EMPTY_AT;
  return {
    items: normalizePinnedItems(value.items),
    updated_at,
    pending: value.pending === true,
  };
}

function readLocalStorage(): PinnedState | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(PINNED_STORAGE_KEY);
    return raw ? parsePinnedState(JSON.parse(raw)) : null;
  } catch (error) {
    console.warn("pinned items storage unreadable", error);
    return null;
  }
}

export function loadPinnedState(): PinnedState {
  return readLocalStorage() ?? emptyState();
}

function persist(state: PinnedState): boolean {
  if (typeof window === "undefined" || !canUsePosLocalCache()) {
    return false;
  }
  const next = parsePinnedState(state);
  try {
    window.localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(next));
  } catch (error) {
    console.warn("pinned items could not be saved locally", error);
    return false;
  }
  void idbSet(IDB_KEY, next);
  void persistPinnedStore(next);
  void navigator.storage?.persist?.();
  window.dispatchEvent(new Event(PINNED_EVENT));
  return true;
}

async function persistPinnedStore(state: PinnedState): Promise<void> {
  if (!canUseIdb()) {
    return;
  }
  try {
    const tx = await beginTx(OFFLINE_STORES.pinnedItems, "readwrite");
    const store = tx.objectStore(OFFLINE_STORES.pinnedItems);
    store.clear();
    for (const item of state.items) {
      store.put({ id: item.product_id, ...item, updated_at: state.updated_at, pending: state.pending });
    }
    await tx.done;
    if (state.pending) {
      await putExtraOutbox({
        id: "pinned_pos_items",
        entity: "pinned_pos_items",
        op: "pinned_upsert",
        payload: { items: state.items, updated_at: state.updated_at },
        idempotency_key: `pinned:${state.updated_at}`,
      });
    }
  } catch (error) {
    console.warn("pinned items store write failed", error);
  }
}

export function savePinnedState(state: PinnedState, pending = true): boolean {
  return persist({
    items: normalizePinnedItems(state.items),
    updated_at: state.updated_at || new Date().toISOString(),
    pending,
  });
}

export async function hydratePinnedState(): Promise<PinnedState> {
  const local = readLocalStorage();
  if (local && (local.items.length > 0 || local.pending || local.updated_at !== EMPTY_AT)) {
    void idbSet(IDB_KEY, local);
    return local;
  }
  const stored = parsePinnedState(await idbGet<unknown>(IDB_KEY));
  if (stored.items.length > 0 || stored.pending) {
    persist(stored);
    return stored;
  }
  return local ?? emptyState();
}

function stamp(items: PinnedRef[]): PinnedState {
  return { items: normalizePinnedItems(items), updated_at: new Date().toISOString(), pending: true };
}

export function pinProduct(state: PinnedState, productId: string): { state: PinnedState; notice: string | null } {
  if (!isProductId(productId)) {
    return { state, notice: "تعذر تثبيت هذا الصنف." };
  }
  if (state.items.some((item) => item.product_id === productId)) {
    return { state, notice: null };
  }
  if (state.items.length >= PINNED_LIMIT) {
    return { state, notice: PINNED_FULL_NOTICE };
  }
  return {
    state: stamp([...state.items, { product_id: productId, sort_order: state.items.length }]),
    notice: null,
  };
}

export function unpinProduct(state: PinnedState, productId: string): PinnedState {
  return stamp(state.items.filter((item) => item.product_id !== productId));
}

export function movePinned(state: PinnedState, productId: string, direction: -1 | 1): PinnedState {
  const index = state.items.findIndex((item) => item.product_id === productId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= state.items.length) {
    return state;
  }
  const items = [...state.items];
  const [row] = items.splice(index, 1);
  items.splice(target, 0, row);
  return stamp(items.map((item, sort_order) => ({ ...item, sort_order })));
}

export function isPinned(state: PinnedState, productId: string): boolean {
  return state.items.some((item) => item.product_id === productId);
}

/** Remote wins only when this device has nothing waiting to upload and the server copy is newer. */
export function mergePinnedState(local: PinnedState, remote: PinnedState): PinnedState {
  if (local.pending) {
    return local;
  }
  if (!remote.updated_at || remote.updated_at > local.updated_at) {
    return { items: remote.items, updated_at: remote.updated_at || local.updated_at, pending: false };
  }
  return local;
}
