import { instanceKey } from "@/lib/instance";
import { POS_DB_NAME, canUseIdb, openOfflineDb } from "@/lib/offline-db";
import { detectDesktopBridge, type DesktopBridgeStatus } from "@/lib/offline/desktop-bridge";
import { readOutbox, readSyncMeta } from "@/lib/offline/outbox-extra";
import { countQueue } from "@/lib/offline/queue";
import { readQueue } from "@/lib/offline/store";
import { readLocalSettings } from "@/lib/settings/local-store";

export type OfflineLayerStatus = {
  indexedDb: boolean;
  localStorage: boolean;
  sessionStorage: boolean;
  serviceWorker: boolean;
  cacheStorage: boolean;
  opfs: boolean;
  desktop: DesktopBridgeStatus;
};

export type OfflineFirstReport = {
  ok: boolean;
  instanceId: string;
  dbName: string;
  layers: OfflineLayerStatus;
  pending: number;
  failed: number;
  lastSyncedAt: string | null;
  failures: string[];
};

function storageAvailable(kind: "localStorage" | "sessionStorage"): boolean {
  try {
    const storage = window[kind];
    const key = `${instanceKey}:offline-probe`;
    storage.setItem(key, "1");
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

async function opfsAvailable(): Promise<boolean> {
  if (typeof navigator === "undefined" || typeof navigator.storage?.getDirectory !== "function") {
    return false;
  }
  try {
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

/** Runtime gate for the local-first contract of this instance. */
export async function verifyOfflineFirstContract(): Promise<OfflineFirstReport> {
  const failures: string[] = [];
  const layers: OfflineLayerStatus = {
    indexedDb: false,
    localStorage: typeof window !== "undefined" && storageAvailable("localStorage"),
    sessionStorage: typeof window !== "undefined" && storageAvailable("sessionStorage"),
    serviceWorker: typeof navigator !== "undefined" && "serviceWorker" in navigator,
    cacheStorage: typeof caches !== "undefined",
    opfs: await opfsAvailable(),
    desktop: detectDesktopBridge(),
  };

  if (canUseIdb()) {
    try {
      const db = await openOfflineDb();
      layers.indexedDb = db.name === POS_DB_NAME;
      if (!layers.indexedDb) {
        failures.push(`قاعدة IndexedDB النشطة هي ${db.name} بدل ${POS_DB_NAME}.`);
      }
      const needed = ["products", "categories", "customers", "shifts", "sales", "sale_items", "sale_refunds", "returns", "debts", "payments", "expenses", "store_settings", "pos_users", "pinned_pos_items", "sync_outbox", "outbox", "sync_meta", "sync_queue"];
      for (const store of needed) {
        if (!db.objectStoreNames.contains(`${instanceKey}:${store}`)) {
          failures.push(`المخزن ${store} غير موجود في قاعدة هذه النسخة.`);
        }
      }
    } catch (error) {
      failures.push(error instanceof Error ? error.message : "تعذر فتح IndexedDB.");
    }
  } else {
    failures.push("IndexedDB غير متاح في هذا المتصفح.");
  }

  if (!POS_DB_NAME.startsWith(instanceKey) && !POS_DB_NAME.includes(instanceKey)) {
    failures.push("اسم قاعدة البيانات غير مربوط بمفتاح النسخة.");
  }

  const queue = await readQueue().catch(() => []);
  const extras = await readOutbox();
  const counts = countQueue(queue);
  const extraPending = extras.filter((row) => row.entity !== "sales" && row.status !== "synced" && row.status !== "failed").length;
  const extraFailed = extras.filter((row) => row.status === "failed" && !queue.some((item) => item.id === row.id)).length;
  const settings = readLocalSettings();
  const meta = await readSyncMeta();
  const pending = counts.pending + extraPending + (settings?.pending_db_sync ? 1 : 0);
  const failed = counts.failed + extraFailed;
  const lastSyncedAt =
    meta?.last_synced_at ??
    queue
      .filter((item) => item.status === "synced" && item.synced_at)
      .map((item) => item.synced_at as string)
      .sort()
      .at(-1) ??
    null;

  return {
    ok: failures.length === 0,
    instanceId: instanceKey,
    dbName: POS_DB_NAME,
    layers,
    pending,
    failed,
    lastSyncedAt,
    failures,
  };
}
