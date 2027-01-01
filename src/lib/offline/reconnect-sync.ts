import { readPosSession } from "@/lib/auth/pos-session";
import { readShellCache, writeModuleCache, writeShellCache } from "@/lib/cache/session-cache";
import { persistInvoiceSnapshot } from "@/lib/data/invoice-snapshot";
import { afterSuccessfulMutation } from "@/lib/data/mutate";
import { loadLiveShellState } from "@/lib/data/session";
import { flushPendingSettings } from "@/lib/dual-write-settings";
import { instanceScoped } from "@/lib/instance";
import { isBackingOff, nextRetry } from "@/lib/offline/durable/backoff";
import type { SyncItem } from "@/lib/offline/operations";
import {
  hydrateOfflineSales,
  pendingOfflineSales,
  removeOfflineSale,
  updateOfflineSale,
  type QueuedOfflineSale,
} from "@/lib/pos/offline-queue";
import { isBrowserOffline, pingSupabaseReachability } from "@/lib/offline/connectivity";
import { flushQueue, sendStandalone } from "@/lib/offline/engine";
import { flushUserOutbox } from "@/lib/offline/user-local";
import { syncPinnedItems } from "@/lib/pos/pinned-sync";
import { callPosRpc } from "@/lib/supabasePosClient";
import { pullAllTables } from "@/lib/offline/mirror";
import { countQueue, isUnsynced } from "@/lib/offline/queue";
import { readQueue } from "@/lib/offline/store";
import { createClient } from "@/lib/supabase/client";
import { emitSyncEvent } from "@/lib/sync/bus";
import { pullModules } from "@/lib/sync/hydrate";
import type { UserRole } from "@/types/database";

export const RECONNECT_SYNC_EVENT = "manzuma.offline.sync";

export type ReconnectSyncStatus = {
  running: boolean;
  message: string | null;
};

let lastStatus: ReconnectSyncStatus = { running: false, message: null };

function setStatus(status: ReconnectSyncStatus): void {
  lastStatus = status;
  window.dispatchEvent(new Event(RECONNECT_SYNC_EVENT));
}

export function getReconnectSyncStatus(): ReconnectSyncStatus {
  return lastStatus;
}

/** Operations recorded on this device that the database has not confirmed. */
export async function countUnsynced(): Promise<number> {
  return (await readQueue()).filter(isUnsynced).length + pendingOfflineSales().length;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function asOperation(sale: QueuedOfflineSale, actorId: string): SyncItem {
  const key = sale.idempotency_key || sale.id;
  return {
    kind: "sale_complete",
    payload: {
      id: key,
      shift_id: sale.shift_id,
      customer_id: null,
      discount: sale.discount,
      paid_amount: sale.paid_amount,
      payment_method: sale.payment_method,
      items: sale.items,
      store_snapshot: { ...sale.snapshot },
      created_at: sale.queued_at,
    },
    id: sale.id,
    idempotency_key: key,
    client_sync_id: sale.client_sync_id || key,
    seq: 0,
    label: "",
    actor_id: actorId,
    status: "syncing",
    // These sales may have reached the database before they were queued.
    attempts: 2,
    error: null,
    created_at: sale.queued_at,
    creates: [],
    refs: [],
    effects: [],
  };
}

// Sales queued while no local copy of the store was available.
async function replaySale(sale: QueuedOfflineSale, actorId: string): Promise<"ok" | "retry" | "fail"> {
  updateOfflineSale(sale.id, { status: "syncing", error: null });
  const retry = (error: string) => {
    updateOfflineSale(sale.id, { status: "pending", error, ...nextRetry(sale, new Date().toISOString(), Math.random()) });
    return "retry" as const;
  };

  try {
    const outcome = await sendStandalone(asOperation(sale, actorId));
    if (outcome.status === "retry" && !outcome.uncertain) {
      return retry(outcome.error);
    }
    if (outcome.status !== "synced") {
      updateOfflineSale(sale.id, { status: "failed", error: outcome.error || "تعذر مزامنة الفاتورة.", next_retry_at: null });
      return "fail";
    }

    removeOfflineSale(sale.id);
    await afterSuccessfulMutation("complete_sale");
    const saleId = outcome.result?.sale_id;
    if (typeof saleId === "string") {
      const db = createClient();
      await persistInvoiceSnapshot(db, { saleId, invoiceNumber: String(outcome.result?.invoice_number ?? ""), snapshot: sale.snapshot })
        .then(() => callPosRpc(db, "freeze_invoice_identity", { p_sale_id: saleId }))
        .catch((error: unknown) => console.warn("invoice snapshot not stored", error));
    }
    return "ok";
  } catch (syncError: unknown) {
    console.warn("replaying a saved sale failed", syncError);
    return retry("تعذر الوصول إلى الخادم. ستتم إعادة المحاولة تلقائيًا.");
  }
}

let drainingLegacy: Promise<void> | null = null;

async function drainLegacySales(force: boolean): Promise<void> {
  const actorId = readPosSession()?.user.id;
  if (!actorId || isBrowserOffline()) {
    return;
  }
  const confirmed = new Set<string>();

  for (const sale of pendingOfflineSales(await hydrateOfflineSales())) {
    const key = sale.idempotency_key || sale.id;
    if (confirmed.has(key)) {
      removeOfflineSale(sale.id);
      continue;
    }
    if (!force && isBackingOff(sale)) {
      break;
    }

    let attempt = 0;
    let result: "ok" | "retry" | "fail" = "retry";
    while (attempt < 3 && result === "retry") {
      result = await replaySale(sale, actorId);
      if (result === "retry") {
        attempt += 1;
        if (isBrowserOffline()) {
          break;
        }
        if (attempt < 3) {
          await wait(400 * 2 ** (attempt - 1));
        }
      }
    }

    if (result === "ok") {
      confirmed.add(key);
    }
    if (result === "retry") {
      break;
    }
  }
}

const LEGACY_LOCK = instanceScoped("manzuma-legacy-flush");

/** Sends everything queued, oldest first. `force` skips the backoff. */
export async function flushPendingOperations(options?: { force?: boolean }): Promise<void> {
  const force = options?.force === true;
  drainingLegacy ??= (navigator.locks ? navigator.locks.request(LEGACY_LOCK, () => drainLegacySales(force)) : drainLegacySales(force))
    .then(() => undefined)
    .catch((error: unknown) => console.warn("sending saved sales failed", error))
    .finally(() => {
      drainingLegacy = null;
    });
  await drainingLegacy;
  await flushQueue({ force });
}

/** Sends queued operations and settings. True when nothing is left waiting for another attempt. */
export async function flushEverything(options?: { force?: boolean }): Promise<boolean> {
  await Promise.all([
    flushPendingSettings({ auto: !options?.force }).catch((error: unknown) => console.warn("settings sync failed", error)),
    flushPendingOperations(options),
    flushUserOutbox(createClient()).catch((error: unknown) => console.warn("user sync failed", error)),
    syncPinnedItems().catch((error: unknown) => console.warn("pinned sync failed", error)),
  ]);
  const user = readPosSession()?.user;
  const waiting = (await readQueue()).filter((item) => (item.status === "pending" || item.status === "syncing") && (user?.role === "admin" || item.actor_id === user?.id));
  return waiting.length === 0 && !pendingOfflineSales().some((sale) => sale.status !== "failed");
}

async function refreshOfflineCatalogs(userId: string): Promise<void> {
  const pulled = await pullAllTables();
  const shell = await loadLiveShellState(createClient(), userId);

  if (shell.profile?.is_active) {
    const failed = await pullModules(shell.profile);
    if (!pulled && (failed.includes("pos") || failed.includes("products"))) {
      throw new Error(`catalog refresh failed: ${failed.join(", ")}`);
    }
    // Read again, so edits saved while the modules loaded are kept.
    const latest = await loadLiveShellState(createClient(), userId);
    if (latest.profile?.is_active && !latest.storeSettings.uninitialized) {
      writeShellCache({
        storeSettings: latest.storeSettings,
        profile: latest.profile,
        activeShift: latest.shiftKnown ? latest.activeShift : (readShellCache<{ activeShift?: unknown }>()?.activeShift ?? null),
      });
      writeModuleCache("settings", latest.storeSettings);
    }
  }
}

export async function runReconnectSync(input: {
  userId: string;
  role: UserRole;
}): Promise<ReconnectSyncStatus> {
  if (lastStatus.running) {
    return lastStatus;
  }
  setStatus({ running: true, message: null });

  try {
    if (!(await pingSupabaseReachability())) {
      setStatus({ running: false, message: "تعذر الوصول إلى الخادم. العمليات محفوظة على هذا الجهاز." });
      return lastStatus;
    }
    await flushPendingSettings();
    await flushPendingOperations({ force: true });
    await refreshOfflineCatalogs(input.userId);
    emitSyncEvent("all");
    const { pending } = countQueue(await readQueue());
    setStatus({
      running: false,
      message: pending > 0 ? "بعض العمليات تنتظر عملية سابقة أو حساب صاحبها." : null,
    });
  } catch (error) {
    console.warn("sync failed", error);
    setStatus({ running: false, message: "تعذر إكمال المزامنة. أعد المحاولة." });
  }

  return lastStatus;
}
