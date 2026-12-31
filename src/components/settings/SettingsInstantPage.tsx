"use client";

import { SettingsWorkspace } from "@/components/settings/SettingsWorkspace";
import { readModuleCache } from "@/lib/cache/session-cache";
import type { LiveStoreSettings } from "@/lib/data/settings";
import { settingsTime } from "@/lib/settings/reconcile";
import { useAppSync } from "@/providers/AppSyncProvider";

export function SettingsInstantPage({ initialTab }: { initialTab?: string }) {
  const { storeSettings } = useAppSync();
  const cached = readModuleCache<LiveStoreSettings>("settings");
  const useCached =
    cached?.store_name &&
    !cached.uninitialized &&
    (settingsTime(cached.updated_at) ?? 0) >= (settingsTime(storeSettings.updated_at) ?? 0);
  const initial = useCached ? cached : storeSettings;

  return <SettingsWorkspace initial={initial} initialTab={initialTab} />;
}
