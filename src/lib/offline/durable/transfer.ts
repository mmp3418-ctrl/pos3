import { instanceKey } from "@/lib/instance";
import { isFields, isRow, parseIds, parseSafeJson, parseSyncItem, savedMeta, withSyncKeys, type SavedMeta } from "@/lib/offline/durable/snapshot";
import { applyEffect } from "@/lib/offline/effects";
import { remapItem } from "@/lib/offline/ids";
import type { Actor, SyncItem } from "@/lib/offline/operations";
import { inOrder, isUnsynced } from "@/lib/offline/queue";
import type { LocalState, MirrorMeta } from "@/lib/offline/store";
import { MIRRORED_TABLES, isMirroredTable, type MirroredTable, type Row, type Tables } from "@/lib/offline/tables";
import { isHeldCart } from "@/lib/pos/held-carts";
import { isQueuedSale, normalizeQueuedSale, type QueuedOfflineSale } from "@/lib/pos/offline-queue";
import type { HeldCart } from "@/lib/pos/types";
import { SYNCED_SETTINGS, type SettingsPatch } from "@/lib/settings/columns";

export const TRANSFER_FORMAT = "manzuma-offline-queue";
export const TRANSFER_VERSION = 1;
export const MAX_TRANSFER_BYTES = 20 * 1024 * 1024;
const MAX_ITEMS = 10_000;
const MAX_ROWS = 20_000;

export type QueueTransfer = {
  format: typeof TRANSFER_FORMAT;
  version: typeof TRANSFER_VERSION;
  instance: string;
  exported_at: string;
  exported_by: { id: string; username: string };
  sync_queue: SyncItem[];
  offline_sales: QueuedOfflineSale[];
  store_settings: { pending: SettingsPatch; idempotency_key: string | null; client_sync_id: string | null } | null;
  local_state: {
    meta: SavedMeta;
    held_carts: HeldCart[];
    settings: SettingsPatch;
    tables: Partial<Record<MirroredTable, Row[]>>;
    pos_users: Row[];
  };
};

export class TransferError extends Error {}

const mayHandle = (actor: Actor, item: SyncItem) => actor.role === "admin" || item.actor_id === actor.id;

const SETTINGS_KEYS = new Set<string>([...SYNCED_SETTINGS, "hardware_config"]);
const pickSettings = (value: unknown): SettingsPatch =>
  isFields(value) ? Object.fromEntries(Object.entries(value).filter(([key, v]) => SETTINGS_KEYS.has(key) && v !== undefined)) : {};

/** Only the id mappings the given operations use. */
function usedIds(items: SyncItem[], ids: Record<string, string>): Record<string, string> {
  const used = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      if (Object.hasOwn(ids, value)) used.add(value);
    } else if (value && typeof value === "object") {
      Object.values(value).forEach(visit);
    }
  };
  items.forEach((item) => visit([item.payload, item.refs, item.creates, item.effects]));
  return Object.fromEntries([...used].map((local) => [local, ids[local]]));
}

/** Admins carry the working copy; others carry only rows their operations touch. */
function exportedTables(tables: Tables, items: SyncItem[], ids: Record<string, string>, actor: Actor): Partial<Record<MirroredTable, Row[]>> {
  const touched = new Set(items.flatMap((item) => {
    const mapped = remapItem(item, ids);
    return [...mapped.refs, ...mapped.creates, ...mapped.effects.map((e) => e.id)];
  }));
  const out: Partial<Record<MirroredTable, Row[]>> = {};
  for (const name of MIRRORED_TABLES) {
    const rows = [...tables[name].values()].filter((row) => actor.role === "admin" || touched.has(row.id));
    if (rows.length > 0) out[name] = rows;
  }
  return out;
}

export function buildTransfer(input: {
  actor: Actor & { username: string };
  queue: SyncItem[];
  meta: Partial<MirrorMeta>;
  tables: Tables;
  sales: QueuedOfflineSale[];
  carts: HeldCart[];
  settings: { settings: SettingsPatch; pending: SettingsPatch; key?: string } | null;
  posUsers?: Row[];
  now: string;
}): QueueTransfer {
  const admin = input.actor.role === "admin";
  const items = inOrder(input.queue).filter((item) => isUnsynced(item) && mayHandle(input.actor, item)).map((item) => {
    const copy = { ...withSyncKeys(item) };
    delete copy.result;
    delete copy.synced_at;
    return copy;
  });
  const meta = savedMeta(input.meta);
  const ids = usedIds(items, meta.ids);
  const pending = admin && input.settings ? pickSettings(input.settings.pending) : {};
  const key = input.settings?.key ?? null;
  return {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    instance: instanceKey,
    exported_at: input.now,
    exported_by: { id: input.actor.id, username: input.actor.username },
    sync_queue: items,
    offline_sales: input.sales.map(normalizeQueuedSale),
    store_settings: Object.keys(pending).length > 0 ? { pending, idempotency_key: key, client_sync_id: key } : null,
    local_state: {
      meta: { ...meta, ids },
      held_carts: input.carts,
      settings: admin && input.settings ? pickSettings(input.settings.settings) : {},
      tables: exportedTables(input.tables, items, ids, input.actor),
      pos_users: admin ? (input.posUsers ?? []).map(publicUser) : [],
    },
  };
}

const SECRET_USER_KEYS = ["password", "password_hash", "pin", "pin_hash", "secret", "token"];

function publicUser(row: Row): Row {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !SECRET_USER_KEYS.includes(key))) as Row;
}

function list<T>(value: unknown, parse: (entry: unknown) => T | null, what: string): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ITEMS) {
    throw new TransferError(`قائمة ${what} في الملف غير صالحة.`);
  }
  return value.map((entry, index) => {
    const parsed = parse(entry);
    if (!parsed) {
      throw new TransferError(`العنصر رقم ${index + 1} في ${what} غير صالح. لم يُستورد أي شيء.`);
    }
    return parsed;
  });
}

/** Reads and validates a backup file. Throws a TransferError with a message to show. */
export function parseTransfer(raw: string): QueueTransfer {
  if (raw.length > MAX_TRANSFER_BYTES) {
    throw new TransferError("حجم الملف أكبر من المسموح (20 ميغابايت).");
  }
  let data: unknown;
  try {
    data = parseSafeJson(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new TransferError("الملف ليس بصيغة JSON صالحة.");
  }
  if (!isFields(data) || data.format !== TRANSFER_FORMAT) {
    throw new TransferError("هذا الملف ليس نسخة من العمليات المعلّقة.");
  }
  if (data.version !== TRANSFER_VERSION) {
    throw new TransferError("إصدار هذا الملف غير مدعوم. حدّث التطبيق ثم أعد المحاولة.");
  }
  if (data.instance !== instanceKey) {
    throw new TransferError("هذا الملف يخص منظومة أخرى ولا يمكن استيراده هنا.");
  }
  const local = isFields(data.local_state) ? data.local_state : {};
  const settings = isFields(data.store_settings) ? data.store_settings : null;
  const pending = pickSettings(settings?.pending);
  const key = typeof settings?.idempotency_key === "string" && /^[\w-]{8,100}$/.test(settings.idempotency_key) ? settings.idempotency_key : null;
  const tables: Partial<Record<MirroredTable, Row[]>> = {};
  for (const [name, rows] of Object.entries(isFields(local.tables) ? local.tables : {})) {
    if (isMirroredTable(name) && Array.isArray(rows)) {
      tables[name] = rows.slice(0, MAX_ROWS).filter(isRow);
    }
  }
  const by = isFields(data.exported_by) ? data.exported_by : {};
  return {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    instance: instanceKey,
    exported_at: typeof data.exported_at === "string" && Number.isFinite(Date.parse(data.exported_at)) ? data.exported_at : "",
    exported_by: { id: String(by.id ?? ""), username: typeof by.username === "string" ? by.username.slice(0, 80) : "" },
    sync_queue: list(data.sync_queue, parseSyncItem, "العمليات").filter(isUnsynced),
    offline_sales: list(data.offline_sales, (v) => (isQueuedSale(v) ? normalizeQueuedSale(v) : null), "الفواتير").filter((s) => s.status !== "synced"),
    store_settings: Object.keys(pending).length > 0 ? { pending, idempotency_key: key, client_sync_id: key } : null,
    local_state: {
      meta: savedMeta(isFields(local.meta) ? local.meta : null),
      held_carts: list(local.held_carts, (v) => (isHeldCart(v) ? v : null), "السلال المعلّقة"),
      settings: pickSettings(local.settings),
      tables,
      pos_users: Array.isArray(local.pos_users) ? local.pos_users.slice(0, MAX_ROWS).filter(isRow).map(publicUser) : [],
    },
  };
}

export type MergeResult = { added: number; duplicates: number; forbidden: number; review: number };

/**
 * Appends imported operations after those already queued. Nothing on this
 * device is replaced. Operations the database cannot deduplicate wait for review.
 */
export function mergeTransfer(state: LocalState, transfer: QueueTransfer, actor: Actor, repeatable: (item: SyncItem) => boolean): MergeResult {
  const result: MergeResult = { added: 0, duplicates: 0, forbidden: 0, review: 0 };
  const known = new Set(state.queue.flatMap((item) => [item.id, item.idempotency_key || item.id]));
  const chosen: SyncItem[] = [];
  for (const item of inOrder(transfer.sync_queue)) {
    const key = item.idempotency_key || item.id;
    if (!mayHandle(actor, item)) {
      result.forbidden += 1;
    } else if (known.has(item.id) || known.has(key)) {
      result.duplicates += 1;
    } else {
      known.add(item.id).add(key);
      chosen.push(item);
    }
  }

  const ids = { ...usedIds(chosen, parseIds(transfer.local_state.meta.ids)), ...state.meta.ids };
  const empty = !state.meta.pulled_at && MIRRORED_TABLES.every((name) => state.tables[name].size === 0);
  const seed = empty && actor.role === "admin" && Object.keys(transfer.local_state.tables).length > 0;
  if (seed) {
    // The copy already contains the effect of its own operations.
    for (const [name, rows] of Object.entries(transfer.local_state.tables) as Array<[MirroredTable, Row[]]>) {
      state.tables[name] = new Map(rows.map((row) => [row.id, row]));
    }
  }

  let seq = Math.max(state.meta.seq, state.queue.at(-1)?.seq ?? 0);
  for (const item of chosen) {
    const safe = repeatable(item);
    const review = !safe || item.uncertain === true;
    seq += 1;
    const next = {
      ...item,
      seq,
      status: review ? "conflict" : "pending",
      // It may have reached the database from the other device.
      attempts: Math.max(item.attempts, 1),
      retry_count: 0,
      next_retry_at: null,
      uncertain: review,
      error: review ? (item.error && item.uncertain ? item.error : "قد تكون هذه العملية سُجّلت من الجهاز الآخر. راجع السجل قبل إرسالها.") : null,
    } as SyncItem;
    state.queue.push(next);
    if (!seed) {
      remapItem(next, ids).effects.forEach((effect) => applyEffect(state.tables, effect));
    }
    result.added += 1;
    if (review) result.review += 1;
  }
  const support = state.meta.keyed === undefined ? transfer.local_state.meta : {};
  state.meta = { ...support, ...state.meta, ids, seq, ...(seed || (chosen.length > 0 && !state.meta.pulled_at) ? { local_only: true } : {}) };
  return result;
}
