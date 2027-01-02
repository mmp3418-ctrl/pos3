export const SYNC_TABLES = [
  "cafe_settings",
  "cafe_users",
  "cafe_products",
  "cafe_sales",
  "cafe_returns",
  "cafe_purchases",
  "cafe_expenses",
  "cafe_sync_journal",
] as const;

export type SyncTable = (typeof SYNC_TABLES)[number];

export type SyncOpType =
  | "sale"
  | "return"
  | "product_upsert"
  | "product_delete"
  | "purchase"
  | "expense_upsert"
  | "expense_delete"
  | "settings"
  | "user_upsert";

export type OutboxItem = {
  op_key: string;
  device_id: string;
  type: SyncOpType;
  entity_id: string;
  payload: unknown;
  created_at: string;
  attempts: number;
  last_error: string | null;
  next_retry_at: number;
};

const COALESCE_GROUPS: SyncOpType[][] = [
  ["product_upsert", "product_delete"],
  ["expense_upsert", "expense_delete"],
  ["settings"],
  ["user_upsert"],
];

export function isMissingRelation(message: string): boolean {
  return /42P01|PGRST205|schema cache|does not exist|relation .* does not exist/i.test(message);
}

export function nextBackoffMs(attempts: number): number {
  const steps = [1000, 2000, 4000, 8000, 16000, 30000, 60000];
  return steps[Math.min(Math.max(attempts, 0), steps.length - 1)];
}

export function mergeByKey<T>(remote: T[], pending: T[], keyOf: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of remote) {
    const key = keyOf(item);
    if (key) {
      map.set(key, item);
    }
  }
  for (const item of pending) {
    const key = keyOf(item);
    if (key) {
      map.set(key, item);
    }
  }
  return [...map.values()];
}

export function keepCacheIfRemoteEmpty<T>(remote: T[], cached: T[]): T[] {
  return remote.length === 0 && cached.length > 0 ? cached : remote;
}

export function pickRemoteOrCache<T>(
  result: { rows: unknown[] | null; missing: boolean },
  cached: T[],
  mapRow: (row: unknown) => T | null,
): T[] {
  if (result.rows === null || result.missing) {
    return cached;
  }
  const remote = result.rows.map(mapRow).filter((row): row is T => Boolean(row));
  return keepCacheIfRemoteEmpty(remote, cached);
}

export function coalesceOutbox(queue: OutboxItem[], incoming: OutboxItem): OutboxItem[] {
  const group = COALESCE_GROUPS.find((types) => types.includes(incoming.type));
  const next = group
    ? queue.filter((item) => !(group.includes(item.type) && item.entity_id === incoming.entity_id))
    : queue.filter((item) => item.op_key !== incoming.op_key);
  next.push(incoming);
  return next;
}

export function dueOutboxHead(queue: OutboxItem[], now: number): OutboxItem | null {
  const head = queue[0];
  if (!head || head.next_retry_at > now) {
    return null;
  }
  return head;
}

export function pendingCount(queue: OutboxItem[]): number {
  return queue.length;
}
