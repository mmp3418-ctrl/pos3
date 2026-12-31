import type { SyncItem } from "@/lib/offline/operations";

/** Replaces local ids with database ids inside any JSON-like value. */
export function remapIds<T>(value: T, ids: Record<string, string>): T {
  if (typeof value === "string") {
    return (Object.hasOwn(ids, value) ? ids[value] : value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => remapIds(entry, ids)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, remapIds(entry, ids)])) as T;
  }
  return value;
}

export function remapItem(item: SyncItem, ids: Record<string, string>): SyncItem {
  if (Object.keys(ids).length === 0) {
    return item;
  }
  return { ...item, payload: remapIds(item.payload, ids), creates: remapIds(item.creates, ids), refs: remapIds(item.refs, ids), effects: remapIds(item.effects, ids) } as SyncItem;
}
