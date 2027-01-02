"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { RotateCw } from "lucide-react";

import { DashboardChrome } from "@/components/layout/dashboard-chrome";
import { Icon } from "@/components/ui/Icon";
import { restoreStoredSession } from "@/lib/auth/pos-session";
import { ADMIN_PERMISSIONS } from "@/lib/auth/pos-user";
import type { DashboardSession } from "@/lib/auth/session";
import {
  readShellCache,
  readShellCookieFromDocument,
  subscribeSessionCache,
  writeShellCache,
} from "@/lib/cache/session-cache";
import { idbGet, IDB_KEYS } from "@/lib/cache/idb";
import type { LiveProfile } from "@/lib/data/session";
import {
  DEFAULT_STORE_SETTINGS,
  loadSavedSettings,
  type LiveStoreSettings,
} from "@/lib/data/settings";
import { readLiveShift, type LiveShift } from "@/lib/data/shifts";
import { createClient } from "@/lib/supabase/client";
import { DETACHED_PROFILE, isSchemaDetached } from "@/lib/supabase/disconnected";
import { withinTime } from "@/lib/supabase/network";
import { AppSyncProvider } from "@/providers/AppSyncProvider";
import { HardwareProvider } from "@/providers/HardwareProvider";
import { OfflineSyncProvider } from "@/providers/OfflineSyncProvider";

type ShellState = {
  storeSettings: LiveStoreSettings;
  profile: LiveProfile;
  activeShift: LiveShift | null;
};

const FALLBACK_SHELL: ShellState = {
  storeSettings: {
    ...DEFAULT_STORE_SETTINGS,
    store_name: "محل احمد لمواد التنظيف",
    uninitialized: true,
  },
  profile: {
    id: DETACHED_PROFILE.id,
    full_name: DETACHED_PROFILE.full_name,
    username: DETACHED_PROFILE.username,
    role: DETACHED_PROFILE.role,
    is_active: true,
    permissions: ADMIN_PERMISSIONS,
  },
  activeShift: null,
};

function toSession(state: ShellState): DashboardSession {
  return {
    profile: {
      id: state.profile.id,
      full_name: state.profile.full_name,
      role: state.profile.role,
      is_active: state.profile.is_active,
    },
    store: {
      store_name: state.storeSettings.store_name,
      logo_url: state.storeSettings.logo_url,
      currency_code: state.storeSettings.currency_code,
    },
    activeShift: state.activeShift
      ? {
          id: state.activeShift.id,
          opened_at: state.activeShift.opened_at,
          status: state.activeShift.status,
        }
      : null,
  };
}

function asShellState(value: unknown): ShellState | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const shell = value as Partial<ShellState>;
  if (!shell.profile?.id || !shell.storeSettings) {
    return null;
  }

  return shell as ShellState;
}

function getCachedShell(): ShellState | null {
  return (
    asShellState(readShellCache<ShellState>()) ??
    asShellState(readShellCookieFromDocument())
  );
}

export function DashboardShell({
  children,
  initialShell = null,
}: {
  children: React.ReactNode;
  initialShell?: ShellState | null;
}) {
  const cached = useSyncExternalStore(
    subscribeSessionCache,
    getCachedShell,
    () => initialShell,
  );
  const [live, setLive] = useState<ShellState | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const shell = live ?? cached ?? initialShell ?? FALLBACK_SHELL;

  useEffect(() => {
    let cancelled = false;

    // Only device storage is read here; AppSyncProvider refreshes from the database.
    async function hydrate() {
      let stored;
      try {
        stored = await restoreStoredSession();
      } catch (cause) {
        console.warn("stored session unreadable", cause);
        if (!cancelled) {
          setUnreadable(true);
        }
        return;
      }
      if (cancelled) {
        return;
      }
      if (!stored) {
        if (isSchemaDetached()) {
          setLive(FALLBACK_SHELL);
          return;
        }
        window.location.replace("/login");
        return;
      }

      const [cachedShell, saved] = await Promise.all([
        getCachedShell() ?? idbGet(IDB_KEYS.shell).then(asShellState),
        withinTime(loadSavedSettings(), 4000, null),
      ]);
      const cachedSettings = cachedShell?.storeSettings;
      const storeSettings = saved ?? (cachedSettings?.store_name ? cachedSettings : FALLBACK_SHELL.storeSettings);
      const known = cachedShell?.profile.id === stored.user.id ? (cachedShell.activeShift ?? null) : null;
      const shift = await withinTime(
        readLiveShift(createClient(), stored.user.id, storeSettings.currency_code, storeSettings.locale, { localOnly: true }),
        3000,
        undefined,
      );
      if (cancelled) {
        return;
      }
      const restored: ShellState = { storeSettings, profile: stored.user, activeShift: shift === undefined ? known : shift };
      writeShellCache(restored);
      setLive(restored);
    }

    hydrate().catch((cause: unknown) => {
      console.warn("restoring the app failed", cause);
      if (!cancelled) {
        setUnreadable(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const session = useMemo(() => toSession(shell), [shell]);

  if (unreadable && !shell.profile.id) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-4">
        <section role="alert" className="app-card flex w-full max-w-md flex-col items-center gap-4 p-8 text-center">
          <h1 className="text-xl font-semibold text-foreground">تعذر قراءة بيانات الجلسة على هذا الجهاز</h1>
          <p className="text-muted">أغلق النوافذ الأخرى للمنظومة ثم أعد المحاولة.</p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setUnreadable(false);
              setAttempt((count) => count + 1);
            }}
          >
            <Icon icon={RotateCw} />
            إعادة المحاولة
          </button>
        </section>
      </main>
    );
  }

  return (
    <AppSyncProvider
      key={shell.profile.id || "pending"}
      initialStoreSettings={shell.storeSettings}
      initialProfile={shell.profile}
      initialShift={shell.activeShift}
    >
      <HardwareProvider>
        <OfflineSyncProvider>
          <DashboardChrome session={session}>{children}</DashboardChrome>
        </OfflineSyncProvider>
      </HardwareProvider>
    </AppSyncProvider>
  );
}
