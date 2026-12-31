import type { SupabaseClient } from "@supabase/supabase-js";

import { readPosSession } from "@/lib/auth/pos-session";
import type { AppDb } from "@/lib/data/db";
import { saveStoreAndAdminDualWrite } from "@/lib/dual-write-settings";
import { loadHardwareRegistry, saveHardwareRegistry } from "@/lib/hardware/storage";
import type { HardwareRegistry } from "@/lib/hardware/types";
import { acceptsOnlySyncFunctions } from "@/lib/offline/engine";
import { fetchSettingsRow, settingsRowId } from "@/lib/settings/canonical-row";

export async function persistHardwareConfig(
  db: AppDb,
  registry: HardwareRegistry = loadHardwareRegistry(),
): Promise<{ storedRemotely: boolean }> {
  if (await acceptsOnlySyncFunctions()) {
    if (readPosSession()?.user.role !== "admin") {
      return { storedRemotely: false };
    }
    const result = await saveStoreAndAdminDualWrite({ settings: { hardware_config: { ...registry } } });
    return { storedRemotely: result.status === "both" || result.status === "db_only" };
  }

  const current = await fetchSettingsRow(db, "id, hardware_config");
  if (current.error || !current.data) {
    return { storedRemotely: false };
  }

  const { data, error } = await (db as unknown as SupabaseClient)
    .from("store_settings")
    .update({ hardware_config: registry })
    .eq("id", settingsRowId(current.data))
    .select("id");

  return { storedRemotely: !error && (data?.length ?? 0) > 0 };
}

export async function loadHardwareConfigFromStore(db: AppDb): Promise<HardwareRegistry | null> {
  const { data, error } = await fetchSettingsRow(db, "hardware_config");

  if (error || !data || typeof data !== "object" || !("hardware_config" in data)) {
    return null;
  }

  const config = (data as { hardware_config?: unknown }).hardware_config;
  if (!config || typeof config !== "object") {
    return null;
  }

  return config as HardwareRegistry;
}

export function applyRemoteHardwareRegistry(registry: HardwareRegistry): void {
  const local = loadHardwareRegistry();
  const merged = { ...local };
  for (const role of Object.keys(registry) as Array<keyof HardwareRegistry>) {
    if (!local[role]?.device && registry[role]) {
      merged[role] = {
        transport: registry[role].transport,
        device: registry[role].device,
      };
    }
  }
  saveHardwareRegistry(merged);
}
