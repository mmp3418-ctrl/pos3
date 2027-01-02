import { readJson, readList, restorePersistentStore, writeJson } from "@/lib/json-store";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc } from "@/lib/rpc";
import { createCafeClient } from "@/lib/supabase";
import {
  coalesceOutbox,
  dueOutboxHead,
  isRetryableSyncError,
  isRpcAcked,
  nextBackoffMs,
  pendingCount,
  SYNC_TABLES,
  type OutboxItem,
  type SyncOpType,
  type SyncTable,
} from "@/lib/sync-logic";

export const OUTBOX_KEY = "cafe7070.outbox";
export const DEVICE_ID_KEY = "cafe7070.device_id";
export const SYNC_STATUS_EVENT = "cafe7070-sync-status";
export const MIGRATED_KEY = "cafe7070.outbox.v2";

export type SyncHandler = (payload: unknown, item: OutboxItem) => Promise<{ ok: boolean; error: string | null }>;
export type TableChangeHandler = (table: SyncTable) => void;

export type SyncStatus = {
  online: boolean;
  pending: number;
};

const handlers = new Map<SyncOpType, SyncHandler>();
let flushing = false;
let flushWaiters: Array<() => void> = [];
let hydrating = false;
let started = false;
let retryTimer: number | null = null;
let tableHandler: TableChangeHandler | null = null;
let hydrateAll: (() => Promise<void>) | null = null;

export function registerSyncHandler(type: SyncOpType, handler: SyncHandler): void {
  handlers.set(type, handler);
}

export function deviceId(): string {
  const existing = readJson<string>(DEVICE_ID_KEY, "");
  if (existing && existing.trim()) {
    return existing.trim();
  }
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `dev_${Date.now()}`;
  writeJson(DEVICE_ID_KEY, id);
  return id;
}

export function readOutbox(): OutboxItem[] {
  return (readList(OUTBOX_KEY) as OutboxItem[]).filter(
    (item) => item && typeof item === "object" && typeof item.op_key === "string" && typeof item.type === "string",
  );
}

function writeOutbox(queue: OutboxItem[]): OutboxItem[] {
  writeJson(OUTBOX_KEY, queue);
  emitStatus();
  return queue;
}

export function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

export function readSyncStatus(): SyncStatus {
  return {
    online: isOnline(),
    pending: pendingCount(readOutbox()),
  };
}

export function emitStatus(): void {
  emitEvent(SYNC_STATUS_EVENT);
}

export function subscribeSyncStatus(onChange: () => void): () => void {
  const stopLocal = subscribeEvent(SYNC_STATUS_EVENT, onChange);
  if (typeof window === "undefined") {
    return stopLocal;
  }
  const kick = () => {
    emitStatus();
    onChange();
  };
  window.addEventListener("online", kick);
  window.addEventListener("offline", kick);
  return () => {
    stopLocal();
    window.removeEventListener("online", kick);
    window.removeEventListener("offline", kick);
  };
}

export function pendingOf(type: SyncOpType): OutboxItem[] {
  return readOutbox().filter((item) => item.type === type);
}

export function importOutboxItems(items: OutboxItem[]): void {
  let queue = readOutbox();
  for (const item of items) {
    if (!item?.op_key || !item.type) {
      continue;
    }
    queue = coalesceOutbox(queue, item);
  }
  writeOutbox(queue);
}

export function enqueueOp(input: {
  type: SyncOpType;
  payload: unknown;
  op_key?: string;
  entity_id?: string;
}): string {
  const op_key = input.op_key?.trim() || crypto.randomUUID();
  const item: OutboxItem = {
    op_key,
    device_id: deviceId(),
    type: input.type,
    entity_id: input.entity_id?.trim() || op_key,
    payload: input.payload,
    created_at: new Date().toISOString(),
    attempts: 0,
    last_error: null,
    next_retry_at: 0,
  };
  writeOutbox(coalesceOutbox(readOutbox(), item));
  void flushOutbox();
  return op_key;
}

export async function commitOp(input: {
  type: SyncOpType;
  payload: unknown;
  op_key?: string;
  entity_id?: string;
}): Promise<{ synced: boolean; error: string | null; op_key: string }> {
  const op_key = enqueueOp(input);
  await flushOutbox();
  const queued = readOutbox().find((item) => item.op_key === op_key);
  if (!queued) {
    return { synced: true, error: null, op_key };
  }
  return {
    synced: false,
    error: queued.last_error || (isOnline() ? "تعذر حفظ العملية في الخادم" : "offline"),
    op_key,
  };
}

async function recordSyncOp(item: OutboxItem): Promise<void> {
  await callRpc("cafe_record_sync_op", [
    {
      p_payload: {
        op_key: item.op_key,
        idempotency_key: item.op_key,
        device_id: item.device_id,
        type: item.type,
        created_at: item.created_at,
      },
    },
    {
      p_op_key: item.op_key,
      p_idempotency_key: item.op_key,
      p_device_id: item.device_id,
      p_type: item.type,
      p_created_at: item.created_at,
    },
  ], 8000, true);
}

function armRetry(): void {
  if (typeof window === "undefined") {
    return;
  }
  if (retryTimer !== null) {
    return;
  }
  if (pendingCount(readOutbox()) === 0) {
    return;
  }
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    void flushOutbox().finally(() => {
      armRetry();
    });
  }, 5000);
}

export async function flushOutbox(): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }
  if (flushing) {
    await new Promise<void>((resolve) => {
      flushWaiters.push(resolve);
    });
    if (isOnline() && dueOutboxHead(readOutbox(), Date.now())) {
      await flushOutbox();
    }
    return;
  }
  if (!isOnline()) {
    emitStatus();
    armRetry();
    return;
  }
  flushing = true;
  try {
    let queue = readOutbox();
    while (queue.length > 0) {
      const head = dueOutboxHead(queue, Date.now());
      if (!head) {
        break;
      }
      const handler = handlers.get(head.type);
      if (!handler) {
        const attempts = head.attempts + 1;
        queue = [
          {
            ...head,
            attempts,
            last_error: "handler",
            next_retry_at: Date.now() + 5000,
          },
          ...queue.slice(1),
        ];
        writeOutbox(queue);
        break;
      }
      const result = await handler(head.payload, head);
      const latest = readOutbox();
      if (isRpcAcked(result)) {
        void recordSyncOp(head);
        queue = latest.filter((item) => item.op_key !== head.op_key);
        writeOutbox(queue);
        continue;
      }
      const attempts = head.attempts + 1;
      const wait = isRetryableSyncError(result.error) ? 5000 : nextBackoffMs(attempts - 1);
      const failed = {
        ...head,
        attempts,
        last_error: result.error,
        next_retry_at: Date.now() + wait,
      };
      queue = latest.some((item) => item.op_key === head.op_key)
        ? latest.map((item) => (item.op_key === head.op_key ? failed : item))
        : latest;
      writeOutbox(queue);
      break;
    }
  } finally {
    flushing = false;
    emitStatus();
    armRetry();
    const waiters = flushWaiters;
    flushWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
  }
  if (!flushing && isOnline() && dueOutboxHead(readOutbox(), Date.now())) {
    await flushOutbox();
  }
}

async function hydrateAndFlush(): Promise<void> {
  if (typeof window === "undefined" || hydrating) {
    return;
  }
  hydrating = true;
  try {
    await hydrateAll?.();
  } finally {
    hydrating = false;
  }
  await flushOutbox();
}

function subscribeRealtime(): () => void {
  const client = createCafeClient();
  if (!client) {
    return () => undefined;
  }
  const channel = client.channel(`cafe_live_${deviceId()}`);
  const events = ["INSERT", "UPDATE", "DELETE"] as const;
  for (const table of SYNC_TABLES) {
    for (const event of events) {
      channel.on("postgres_changes", { event, schema: "public", table }, () => {
        tableHandler?.(table);
      });
    }
  }
  channel.subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}

export async function startSyncEngine(hooks: {
  hydrate: () => Promise<void>;
  onTableChange: TableChangeHandler;
}): Promise<() => void> {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  hydrateAll = hooks.hydrate;
  tableHandler = hooks.onTableChange;
  if (started) {
    void hydrateAndFlush();
    armRetry();
    return () => undefined;
  }
  started = true;
  await restorePersistentStore();
  const onVisible = () => {
    if (document.visibilityState === "visible") {
      void hydrateAndFlush();
    }
  };
  const onOnline = () => {
    void hydrateAndFlush();
  };
  window.addEventListener("online", onOnline);
  window.addEventListener("focus", onVisible);
  window.addEventListener("pageshow", onVisible);
  document.addEventListener("visibilitychange", onVisible);
  const stopRealtime = subscribeRealtime();
  await hydrateAndFlush();
  armRetry();
  return () => {
    started = false;
    tableHandler = null;
    hydrateAll = null;
    window.removeEventListener("online", onOnline);
    window.removeEventListener("focus", onVisible);
    window.removeEventListener("pageshow", onVisible);
    document.removeEventListener("visibilitychange", onVisible);
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    stopRealtime();
  };
}
