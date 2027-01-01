"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { isCloudSyncEnabled } from "@/config/productionFlags";
import { readPosSession } from "@/lib/auth/pos-session";
import {
  CONNECTIVITY_EVENT,
  isBrowserOffline,
  pingSupabaseReachability,
  reportConnectivity,
} from "@/lib/offline/connectivity";
import { onBackgroundSync, scheduleBackgroundSync, schedulePeriodicSync } from "@/lib/offline/durable/background-sync";
import { discardOperation, retryFailedOperations, retryOperation, skipFailedOperation } from "@/lib/offline/engine";
import { requestPersistentStorage, type StoragePersistenceStatus } from "@/lib/offline/durable/persistence";
import { verifyOfflineFirstContract, type OfflineFirstReport } from "@/lib/offline/verify-contract";
import { ensureMirror } from "@/lib/offline/mirror";
import type { SyncItem } from "@/lib/offline/operations";
import { countQueue, isUnsynced } from "@/lib/offline/queue";
import {
  flushEverything,
  getReconnectSyncStatus,
  RECONNECT_SYNC_EVENT,
  runReconnectSync,
} from "@/lib/offline/reconnect-sync";
import { readQueue, subscribeQueue } from "@/lib/offline/store";
import { hydrateHeldCarts } from "@/lib/pos/held-carts";
import { hydrateOfflineSales, OFFLINE_QUEUE_EVENT, pendingOfflineSales } from "@/lib/pos/offline-queue";
import { isAbandonedSetup, readLocalSettings, subscribeLocalSettings } from "@/lib/settings/local-store";
import { useAppSync } from "@/providers/AppSyncProvider";

const FLUSH_INTERVAL_MS = 20_000;
const OFFLINE_PROBE_MS = 8000;

type OfflineSyncContextValue = {
  online: boolean;
  pending: number;
  failed: number;
  items: SyncItem[];
  legacySales: number;
  settingsPending: boolean;
  syncing: boolean;
  message: string | null;
  syncNow: () => Promise<void>;
  retry: (id: string) => Promise<void>;
  retryFailed: () => Promise<void>;
  discard: (id: string) => Promise<void>;
  skip: (id: string) => Promise<void>;
  storagePersistenceStatus: StoragePersistenceStatus;
  contract: OfflineFirstReport | null;
};

const OfflineSyncContext = createContext<OfflineSyncContextValue | null>(null);

export function OfflineSyncProvider({ children }: { children: React.ReactNode }) {
  const { profile } = useAppSync();
  const [online, setOnline] = useState(true);
  const [items, setItems] = useState<SyncItem[]>([]);
  const [legacySales, setLegacySales] = useState(0);
  const [settingsPending, setSettingsPending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [contract, setContract] = useState<OfflineFirstReport | null>(null);
  const [storagePersistenceStatus, setStoragePersistenceStatus] = useState<StoragePersistenceStatus>("unsupported");
  const readTicket = useRef(0);

  const refreshLocalState = useCallback(() => {
    const sync = getReconnectSyncStatus();
    setOnline(!isBrowserOffline());
    setSyncing(sync.running);
    setMessage(sync.message);
    setLegacySales(pendingOfflineSales().length);
    const settings = readLocalSettings();
    // The flag is also raised while an ordinary save is in flight.
    setSettingsPending(Boolean(settings?.pending_db_sync && settings.db_error && !isAbandonedSetup(settings)));
    const ticket = ++readTicket.current;
    readQueue()
      .then((queue) => {
        if (ticket === readTicket.current) {
          const user = readPosSession()?.user;
          setItems(queue.filter((item) => isUnsynced(item) && (user?.role === "admin" || item.actor_id === user?.id)));
        }
      })
      .catch((error: unknown) => console.warn("reading the sync queue failed", error));
    void verifyOfflineFirstContract()
      .then((report) => {
        if (ticket === readTicket.current) {
          setContract(report);
        }
      })
      .catch((error: unknown) => console.warn("offline contract check failed", error));
  }, []);

  const syncNow = useCallback(async () => {
    if (!isCloudSyncEnabled() || !profile.id) {
      return;
    }
    await runReconnectSync({ userId: profile.id, role: profile.role });
  }, [profile.id, profile.role]);

  useEffect(() => {
    void requestPersistentStorage()
      .then((state) => setStoragePersistenceStatus(state.status))
      .catch((error: unknown) => console.warn("storage persistence request failed", error));
  }, []);

  useEffect(() => {
    if (!profile.id || !isCloudSyncEnabled()) {
      return;
    }
    let wasOffline = isBrowserOffline();

    const flush = () => {
      flushEverything().catch((error: unknown) => console.warn("sync failed", error));
    };

    async function check() {
      const reachable = await pingSupabaseReachability();
      if (!reachable) {
        wasOffline = true;
        void scheduleBackgroundSync();
        return;
      }
      if (wasOffline) {
        wasOffline = false;
        await syncNow();
        return;
      }
      await ensureMirror();
      flush();
    }

    function onConnectivity() {
      refreshLocalState();
      if (isBrowserOffline()) {
        wasOffline = true;
      } else if (wasOffline) {
        wasOffline = false;
        void syncNow();
      }
    }
    function onOffline() {
      wasOffline = true;
      reportConnectivity(false);
      refreshLocalState();
    }
    function onOnline() {
      wasOffline = true;
      void check();
    }
    function onFocus() {
      if (document.visibilityState === "visible") {
        void check();
      }
    }
    function onVisibility() {
      if (document.visibilityState === "visible") {
        void check();
      } else {
        // The browser may freeze this page; let the service worker carry on.
        void scheduleBackgroundSync();
      }
    }
    function onPageShow() {
      refreshLocalState();
      void check();
    }
    const stopBackground = onBackgroundSync(async () => (await pingSupabaseReachability()) && flushEverything({ force: true }));
    void schedulePeriodicSync();

    void requestPersistentStorage()
      .then((state) => setStoragePersistenceStatus(state.status))
      .catch((error: unknown) => console.warn("storage persistence request failed", error));
    void hydrateHeldCarts();
    void hydrateOfflineSales()
      .catch((error: unknown) => console.warn("reading saved sales failed", error))
      .then(() => {
        refreshLocalState();
        return check();
      })
      .catch((error: unknown) => console.warn("connection check failed", error));

    const stopQueue = subscribeQueue(refreshLocalState);
    const stopSettings = subscribeLocalSettings(refreshLocalState);
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshLocalState);
    window.addEventListener(CONNECTIVITY_EVENT, onConnectivity);
    window.addEventListener(RECONNECT_SYNC_EVENT, refreshLocalState);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);
    const interval = window.setInterval(() => {
      if (navigator.onLine !== false) {
        void check();
      }
    }, FLUSH_INTERVAL_MS);
    const probe = window.setInterval(() => {
      if (isBrowserOffline() && navigator.onLine) {
        void check();
      }
    }, OFFLINE_PROBE_MS);

    return () => {
      stopQueue();
      stopSettings();
      stopBackground();
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshLocalState);
      window.removeEventListener(CONNECTIVITY_EVENT, onConnectivity);
      window.removeEventListener(RECONNECT_SYNC_EVENT, refreshLocalState);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(interval);
      window.clearInterval(probe);
    };
  }, [profile.id, refreshLocalState, syncNow]);

  const value = useMemo(() => {
    const counts = countQueue(items);
    return {
      online,
      pending: counts.pending + legacySales + (settingsPending ? 1 : 0),
      failed: counts.failed,
      items,
      legacySales,
      settingsPending,
      syncing: syncing || items.some((item) => item.status === "syncing"),
      message,
      syncNow,
      retry: retryOperation,
      retryFailed: retryFailedOperations,
      discard: discardOperation,
      skip: skipFailedOperation,
      storagePersistenceStatus,
      contract,
    };
  }, [contract, items, legacySales, message, online, settingsPending, storagePersistenceStatus, syncNow, syncing]);

  return (
    <OfflineSyncContext.Provider value={value}>{children}</OfflineSyncContext.Provider>
  );
}

export function useOfflineSync(): OfflineSyncContextValue {
  const value = useContext(OfflineSyncContext);
  if (!value) {
    throw new Error("useOfflineSync must be used within OfflineSyncProvider.");
  }
  return value;
}
