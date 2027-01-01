"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { signOutAndLeave } from "@/lib/auth/pos-auth";
import { readPosSession } from "@/lib/auth/pos-session";
import { writeModuleCache, writeShellCache } from "@/lib/cache/session-cache";
import { localSettingsOverlay, readLocalSettings } from "@/lib/settings/local-store";
import { saveSessionLockMinutes } from "@/lib/settings/session-lock";
import {
  DEFAULT_COLOR_MODE,
  adoptStoreColorMode,
  applyColorMode,
  applyStoreTheme,
  isThemePalette,
  loadLocalColorMode,
  resolveStoreTheme,
  saveLocalColorMode,
  saveLocalTheme,
  subscribeColorMode,
  type ColorMode,
} from "@/lib/settings/theme";
import { checkStoreConfigured } from "@/lib/setup/guard";
import { loadLiveShellState } from "@/lib/data/session";
import type { LiveProfile } from "@/lib/data/session";
import {
  loadSavedSettings,
  preferSavedSettings,
  withSettingsDefaults,
  type LiveStoreSettings,
} from "@/lib/data/settings";
import {
  DUAL_WRITE_RETRY_MS,
  flushPendingSettings,
  pullStoreSettings,
  saveStoreAndAdminDualWrite,
  type DualWriteResult,
} from "@/lib/dual-write-settings";
import { readLiveShift, type LiveShift } from "@/lib/data/shifts";
import { isOnline, subscribeConnectivity } from "@/lib/offline/connectivity";
import { kickOutboxFlush } from "@/lib/offline/kick-flush";
import { forgetSettingsRow } from "@/lib/offline/reader";
import { deadline } from "@/lib/offline/remote";
import { createClient, createSyncClient } from "@/lib/supabase/client";
import { domainsOverlap, emitSyncEvent, subscribeLateRefresh, subscribeSync } from "@/lib/sync/bus";
import { tableToDomains, type SyncDomain } from "@/lib/sync/domains";
import { pullModules } from "@/lib/sync/hydrate";
import { serialRefresh } from "@/lib/sync/serial";

type AppSyncContextValue = {
  storeSettings: LiveStoreSettings;
  profile: LiveProfile;
  activeShift: LiveShift | null;
  colorMode: ColorMode;
  setColorMode: (mode: ColorMode, persist?: boolean) => Promise<DualWriteResult | null>;
  emitSyncEvent: typeof emitSyncEvent;
};

const AppSyncContext = createContext<AppSyncContextValue | null>(null);

// One unpublished table fails its whole channel, so optional tables get their own.
const REALTIME_GROUPS: ReadonlyArray<readonly string[]> = [
  ["store_settings", "products", "sales"],
  ["categories", "customers", "shifts", "expenses"],
  ["suppliers", "purchases", "payments"],
  ["profiles"],
  ["sale_items"],
  ["sale_refunds", "sale_refund_items"],
  ["stock_movements"],
  ["pos_users"],
];
const RESYNC_GAP_MS = 1500;
const MODULE_PULL_DELAY_MS = 1500;
const USERS_POLL_MS = 60_000;

type AppSyncProviderProps = {
  initialStoreSettings: LiveStoreSettings;
  initialProfile: LiveProfile;
  initialShift: LiveShift | null;
  children: React.ReactNode;
};

export function AppSyncProvider({
  initialStoreSettings,
  initialProfile,
  initialShift,
  children,
}: AppSyncProviderProps) {
  const [storeSettings, setStoreSettings] = useState(() =>
    withSettingsDefaults(initialStoreSettings),
  );
  const [profile, setProfile] = useState(initialProfile);
  const [activeShift, setActiveShift] = useState(initialShift);
  const refreshTimer = useRef<number | null>(null);
  const currencyRef = useRef({ code: storeSettings.currency_code, locale: storeSettings.locale });
  useEffect(() => {
    currencyRef.current = { code: storeSettings.currency_code, locale: storeSettings.locale };
  }, [storeSettings.currency_code, storeSettings.locale]);
  const localColorMode = useSyncExternalStore(subscribeColorMode, loadLocalColorMode, () => null);
  const colorMode = localColorMode ?? storeSettings.color_mode ?? DEFAULT_COLOR_MODE;
  const { color_mode: storeColorMode, color_mode_shared: colorModeShared } = storeSettings;

  useEffect(() => {
    if (colorModeShared) {
      adoptStoreColorMode(storeColorMode);
    }
  }, [colorModeShared, storeColorMode]);

  useEffect(() => {
    applyColorMode(loadLocalColorMode() ?? colorMode);
  }, [colorMode]);

  const setColorMode = useCallback(
    async (mode: ColorMode, persist = profile.role === "admin") => {
      saveLocalColorMode(mode);
      applyColorMode(mode);
      return persist ? saveStoreAndAdminDualWrite({ settings: { color_mode: mode } }) : null;
    },
    [profile.role],
  );

  const flushSettings = useCallback(() => {
    if (isOnline()) {
      flushPendingSettings({ auto: true }).catch((cause) => console.warn("settings sync failed", cause));
    }
  }, []);

  useEffect(() => {
    if (!profile.id) {
      return;
    }
    flushSettings();
    const stopWatching = subscribeConnectivity(flushSettings);
    window.addEventListener("focus", flushSettings);
    const timer = window.setInterval(flushSettings, DUAL_WRITE_RETRY_MS);
    return () => {
      stopWatching();
      window.removeEventListener("focus", flushSettings);
      window.clearInterval(timer);
    };
  }, [flushSettings, profile.id]);

  useEffect(() => {
    if (!profile.id) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const { configured, remote } = await checkStoreConfigured();
      if (!cancelled && remote && configured === false) {
        await signOutAndLeave();
      }
    })().catch((cause) => console.warn("setup check failed", cause));
    return () => {
      cancelled = true;
    };
  }, [profile.id]);

  useEffect(() => {
    // An empty name marks the placeholder shown before any settings load.
    if (!profile.id || !readPosSession() || !storeSettings.store_name || storeSettings.uninitialized) {
      return;
    }

    writeShellCache({ storeSettings, profile, activeShift });
    saveSessionLockMinutes(storeSettings.session_lock_minutes);
    const theme = resolveStoreTheme(
      storeSettings.theme_palette,
      storeSettings.theme_accent,
    );
    applyStoreTheme(theme);
    if (isThemePalette(storeSettings.theme_palette)) {
      saveLocalTheme(theme);
    }
  }, [activeShift, profile, storeSettings]);

  const loadSavedShell = useCallback(async () => {
    if (!profile.id) {
      return;
    }
    const { code, locale } = currencyRef.current;
    const [saved, shift] = await Promise.all([
      loadSavedSettings(),
      readLiveShift(createClient(), profile.id, code, locale, { localOnly: true }),
    ]);
    setStoreSettings((current) => {
      if (!current.store_name || current.uninitialized) {
        return saved ?? current;
      }
      const edits = localSettingsOverlay(current, readLocalSettings());
      return Object.keys(edits).length > 0 ? withSettingsDefaults({ ...current, ...edits }) : current;
    });
    if (shift !== undefined) {
      setActiveShift(shift);
    }
  }, [profile.id]);

  const loadShell = useCallback(async () => {
    if (!profile.id) {
      return;
    }
    try {
      await loadSavedShell();
      if (!isOnline()) {
        return;
      }
      const [next, fresh] = await Promise.all([
        loadLiveShellState(createClient(), profile.id),
        pullStoreSettings(),
      ]);

      if (!isOnline()) {
        await loadSavedShell();
        return;
      }
      if (!next.profile) {
        return;
      }
      if (!next.profile.is_active) {
        await signOutAndLeave();
        return;
      }

      setProfile(next.profile);
      if (next.shiftKnown) {
        setActiveShift(next.activeShift);
      }
      setStoreSettings((current) => preferSavedSettings(current, fresh ?? next.storeSettings));
      if (fresh) {
        writeModuleCache("settings", fresh);
      }
    } catch (cause) {
      console.warn("refreshing store state failed", cause);
    }
  }, [loadSavedShell, profile.id]);

  const refreshShell = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    refreshShell.current = serialRefresh(loadShell);
  }, [loadShell]);

  const scheduleShellRefresh = useCallback(() => {
    if (refreshTimer.current) {
      window.clearTimeout(refreshTimer.current);
    }

    refreshTimer.current = window.setTimeout(() => {
      void refreshShell.current();
    }, 250);
  }, []);

  useEffect(() => {
    // The initial values can come from a cache written before this page opened.
    scheduleShellRefresh();
    const stopLate = subscribeLateRefresh(scheduleShellRefresh);
    const stop = subscribeSync((domains) => {
      if (
        domainsOverlap(
          ["settings", "profiles", "shifts", "expenses", "sales", "all"],
          domains,
        )
      ) {
        // Changes made on this device show at once, even during a slow refresh.
        loadSavedShell().catch((cause: unknown) => console.warn("reading saved store state failed", cause));
        scheduleShellRefresh();
      }
    });
    return () => {
      stop();
      stopLate();
    };
  }, [loadSavedShell, scheduleShellRefresh]);

  useEffect(() => {
    if (!profile.id) {
      return;
    }
    const supabase = createClient();
    let channels: Array<ReturnType<typeof supabase.channel>> = [];
    const pendingDomains = new Set<SyncDomain>();
    const staleDomains = new Set<SyncDomain>();
    let realtimeTimer: number | null = null;
    let pullTimer: number | null = null;
    let lastResync = 0;

    // Keeps the cached copies of pages that are not open current.
    const stopPulling = subscribeSync((domains) => {
      for (const domain of domains) {
        staleDomains.add(domain);
      }
      if (pullTimer) {
        window.clearTimeout(pullTimer);
      }
      pullTimer = window.setTimeout(() => {
        pullTimer = null;
        const changed = [...staleDomains];
        staleDomains.clear();
        const user = readPosSession()?.user;
        if (user) {
          pullModules(user, changed).catch((cause) => console.warn("refreshing cached data failed", cause));
        }
      }, MODULE_PULL_DELAY_MS);
    });

    function queueRealtime(table: string) {
      if (table === "store_settings") {
        forgetSettingsRow();
      }
      for (const domain of tableToDomains(table)) {
        pendingDomains.add(domain);
      }

      if (realtimeTimer) {
        window.clearTimeout(realtimeTimer);
      }

      realtimeTimer = window.setTimeout(() => {
        const domains = [...pendingDomains];
        pendingDomains.clear();
        realtimeTimer = null;
        flushSettings();
        kickOutboxFlush();
        emitSyncEvent(domains);
      }, 250);
    }

    let generation = 0;

    // Changes made while a channel was down are never delivered.
    function onSubscribed(seen: { lost: boolean }, status: string) {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        seen.lost = true;
      } else if (status === "SUBSCRIBED" && seen.lost) {
        seen.lost = false;
        forgetSettingsRow();
        pendingDomains.add("all");
        queueRealtime("");
      }
    }

    function attachChannels() {
      const stamp = Date.now();
      const mine = ++generation;
      // Databases that hide rows from Realtime announce changes in sync_signals.
      void createSyncClient()
        .from("sync_signals")
        .select("table_name")
        .limit(1)
        .abortSignal(deadline())
        .then(({ error }) => {
          if (mine !== generation) {
            return;
          }
          if (error) {
            attachTableChannels(stamp);
            return;
          }
          const seen = { lost: false };
          channels = [
            supabase
              .channel(`app-sync-signals-${stamp}`)
              .on("postgres_changes", { event: "*", schema: "public", table: "sync_signals" }, (change) => {
                const table = (change.new as { table_name?: unknown }).table_name;
                queueRealtime(typeof table === "string" ? table : "");
              })
              .subscribe((status) => {
                onSubscribed(seen, status);
                if (status === "SUBSCRIBED") {
                  flushSettings();
                }
              }),
          ];
        });
    }

    function attachTableChannels(stamp: number) {
      channels = REALTIME_GROUPS.map((tables, index) => {
        const channel = supabase.channel(`app-sync-${index}-${stamp}`);
        for (const table of tables) {
          channel.on(
            "postgres_changes",
            { event: "*", schema: "public", table },
            () => {
              queueRealtime(table);
            },
          );
        }
        const seen = { lost: false };
        return channel.subscribe((status) => {
          onSubscribed(seen, status);
          if (status === "SUBSCRIBED" && index === 0) {
            flushSettings();
          }
        });
      });
    }

    function detachChannels() {
      generation += 1;
      for (const channel of channels) {
        void supabase.removeChannel(channel);
      }
      channels = [];
    }

    let connected = isOnline();
    if (connected) {
      attachChannels();
    }

    function resync() {
      lastResync = Date.now();
      emitSyncEvent("all");
    }

    function onConnectivity() {
      const now = isOnline();
      if (now === connected) {
        return;
      }
      connected = now;
      detachChannels();
      if (now) {
        forgetSettingsRow();
        attachChannels();
        kickOutboxFlush();
        resync();
      }
    }

    function onVisibility() {
      // Returning to a tab fires both events.
      if (document.visibilityState === "visible" && isOnline() && Date.now() - lastResync > RESYNC_GAP_MS) {
        kickOutboxFlush();
        resync();
      }
    }

    // Covers databases that do not publish pos_users.
    const usersTimer = window.setInterval(() => {
      if (document.visibilityState === "visible" && isOnline()) {
        emitSyncEvent("profiles");
      }
    }, USERS_POLL_MS);

    document.addEventListener("visibilitychange", onVisibility);
    const stopWatching = subscribeConnectivity(onConnectivity);
    window.addEventListener("focus", onVisibility);

    return () => {
      stopPulling();
      document.removeEventListener("visibilitychange", onVisibility);
      stopWatching();
      window.removeEventListener("focus", onVisibility);
      window.clearInterval(usersTimer);
      for (const timer of [refreshTimer.current, realtimeTimer, pullTimer]) {
        if (timer) {
          window.clearTimeout(timer);
        }
      }
      detachChannels();
    };
  }, [flushSettings, profile.id]);

  const value = useMemo<AppSyncContextValue>(
    () => ({
      storeSettings,
      profile,
      activeShift,
      colorMode,
      setColorMode,
      emitSyncEvent,
    }),
    [activeShift, colorMode, profile, setColorMode, storeSettings],
  );

  return <AppSyncContext.Provider value={value}>{children}</AppSyncContext.Provider>;
}

export function useAppSync(): AppSyncContextValue {
  const value = useContext(AppSyncContext);
  if (!value) {
    throw new Error("useAppSync must be used within AppSyncProvider.");
  }
  return value;
}

export function useDomainSync(
  domains: SyncDomain[],
  refetchFn: () => void | Promise<void>,
): void {
  const refetchRef = useRef(refetchFn);
  const domainKey = domains.join("|");

  useEffect(() => {
    refetchRef.current = refetchFn;
  }, [refetchFn]);

  useEffect(() => {
    const watched = domainKey.split("|") as SyncDomain[];
    let active = true;
    const refetch = serialRefresh(
      () => (active ? refetchRef.current() : undefined),
      (cause) => console.warn("refreshing page data failed", cause),
    );

    void refetch();

    const stop = subscribeSync((incoming) => {
      if (domainsOverlap(watched, incoming)) {
        void refetch();
      }
    });
    const stopLate = subscribeLateRefresh(() => void refetch());
    return () => {
      active = false;
      stop();
      stopLate();
    };
  }, [domainKey]);
}
