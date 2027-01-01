import { readPosSession } from "@/lib/auth/pos-session";
import { flushPendingSettings, importPendingSettings } from "@/lib/dual-write-settings";
import { instanceKey } from "@/lib/instance";
import { isBrowserOffline } from "@/lib/offline/connectivity";
import { scheduleBackgroundSync } from "@/lib/offline/durable/background-sync";
import { requestPersistentStorage } from "@/lib/offline/durable/persistence";
import { MAX_TRANSFER_BYTES, TransferError, buildTransfer, mergeTransfer, parseTransfer, type MergeResult, type QueueTransfer } from "@/lib/offline/durable/transfer";
import { flushQueue, isRepeatable } from "@/lib/offline/engine";
import { claimMirror, ensureMirror, invalidateMirror } from "@/lib/offline/mirror";
import { persistOfflinePosUsers, readOfflinePosUsers } from "@/lib/offline-db";
import { localStoreAvailable, mutateState, readBackupQueue, readState } from "@/lib/offline/store";
import type { Row } from "@/lib/offline/tables";
import { emptyTables } from "@/lib/offline/tables";
import { hydrateHeldCarts, saveHeldCarts } from "@/lib/pos/held-carts";
import { hydrateOfflineSales, importOfflineSales, pendingOfflineSales } from "@/lib/pos/offline-queue";
import { hydrateLocalSettings, isAbandonedSetup } from "@/lib/settings/local-store";
import { emitSyncEvent } from "@/lib/sync/bus";

function signedIn() {
  const user = readPosSession()?.user;
  if (!user) {
    throw new TransferError("سجّل الدخول أولًا.");
  }
  return user;
}

async function localState() {
  if (localStoreAvailable()) {
    try {
      return await readState();
    } catch (error) {
      console.warn("exporting from backup copies", error);
    }
  }
  const saved = await readBackupQueue();
  return { queue: saved.items, meta: saved.meta, tables: emptyTables() };
}

export async function exportQueue(): Promise<{ filename: string; content: string; count: number }> {
  const user = signedIn();
  const [state, sales, carts, record, posUsers] = await Promise.all([
    localState(),
    hydrateOfflineSales(),
    hydrateHeldCarts(),
    hydrateLocalSettings(),
    readOfflinePosUsers<Row>(),
  ]);
  const now = new Date().toISOString();
  const usable = record && !isAbandonedSetup(record) ? record : null;
  const transfer = buildTransfer({
    actor: user,
    queue: state.queue,
    meta: state.meta,
    tables: state.tables,
    sales: pendingOfflineSales(sales),
    carts,
    settings: usable && { settings: usable.settings, pending: usable.pending_db_sync ? usable.pending : {}, key: usable.sync?.idempotency_key },
    posUsers,
    now,
  });
  return {
    filename: `pending-${instanceKey}-${now.slice(0, 16).replace(/[:T]/g, "-")}.json`,
    content: JSON.stringify(transfer),
    count: countTransfer(transfer),
  };
}

export function countTransfer(transfer: QueueTransfer): number {
  return transfer.sync_queue.length + transfer.offline_sales.length + (transfer.store_settings ? 1 : 0);
}

export async function readTransferFile(file: File): Promise<QueueTransfer> {
  if (file.size > MAX_TRANSFER_BYTES) {
    throw new TransferError("حجم الملف أكبر من المسموح (20 ميغابايت).");
  }
  if (!/\.json$/i.test(file.name) && !["application/json", "text/json"].includes(file.type)) {
    throw new TransferError("اختر ملفًا بصيغة JSON.");
  }
  if (file.size === 0) {
    throw new TransferError("الملف فارغ.");
  }
  return parseTransfer(await file.text());
}

export type ImportResult = MergeResult & { sales: number; settings: number; carts: number };

export async function importQueue(transfer: QueueTransfer): Promise<ImportResult> {
  const user = signedIn();
  if (!localStoreAvailable()) {
    throw new TransferError("التخزين المحلي غير متاح في هذا المتصفح.");
  }
  await ensureMirror();
  const repeatable = await isRepeatable();
  // Settings go first: invalid values stop the import before anything is queued.
  const settings = transfer.store_settings ? await importPendingSettings(transfer.store_settings.pending, transfer.store_settings.idempotency_key ?? undefined) : 0;
  const merged = await mutateState((state) => {
    claimMirror(state, user.id);
    return mergeTransfer(state, transfer, user, repeatable);
  });
  const sales = transfer.offline_sales.length > 0 ? await importOfflineSales(transfer.offline_sales) : 0;
  if (user.role === "admin" && transfer.local_state.pos_users.length > 0) {
    const existing = await readOfflinePosUsers<Row>();
    const known = new Set(existing.map((row) => row.id));
    const added = transfer.local_state.pos_users.filter((row) => !known.has(row.id));
    if (added.length > 0) {
      await persistOfflinePosUsers([...existing, ...added]);
    }
  }

  const carts = await hydrateHeldCarts();
  const fresh = transfer.local_state.held_carts.filter((cart) => !carts.some((held) => held.id === cart.id));
  const cartsSaved = fresh.length > 0 && saveHeldCarts([...carts, ...fresh]);

  void requestPersistentStorage();
  void scheduleBackgroundSync();
  invalidateMirror();
  emitSyncEvent("all");
  if (!isBrowserOffline()) {
    void flushQueue({ force: true });
    if (settings > 0) {
      flushPendingSettings().catch((error: unknown) => console.warn("settings sync failed", error));
    }
  }
  return { ...merged, sales, settings, carts: cartsSaved ? fresh.length : 0 };
}
