import { readPosSession } from "@/lib/auth/pos-session";
import { canAccessPath, type PosUser } from "@/lib/auth/pos-user";
import { idbSet, IDB_KEYS } from "@/lib/cache/idb";
import { writeModuleCache, writeShellCache } from "@/lib/cache/session-cache";
import { loadCustomersModule } from "@/lib/data/customers";
import type { AppDb } from "@/lib/data/db";
import { loadExpensesModule } from "@/lib/data/expenses";
import { loadProductsModule } from "@/lib/data/inventory";
import { loadPosCatalog } from "@/lib/data/pos";
import { loadPurchasesModule } from "@/lib/data/purchases";
import { loadStoreKpis } from "@/lib/data/reports";
import { loadSalesModule } from "@/lib/data/sales";
import { loadLiveShellState } from "@/lib/data/session";
import type { LiveStoreSettings } from "@/lib/data/settings";
import { flushPendingSettings, pullStoreSettings } from "@/lib/dual-write-settings";
import { persistOfflineStoreSettings } from "@/lib/offline-db";
import { isBrowserOffline } from "@/lib/offline/connectivity";
import { acceptsOnlySyncFunctions } from "@/lib/offline/engine";
import { refreshMirror } from "@/lib/offline/mirror";
import { MIRRORED_TABLES } from "@/lib/offline/tables";
import { saveLocalSetupFlag } from "@/lib/setup/state";
import { createClient } from "@/lib/supabase/client";
import { domainsOverlap } from "@/lib/sync/bus";
import type { SyncDomain } from "@/lib/sync/domains";

type ModuleLoader = {
  key: string;
  path?: string;
  domains: SyncDomain[];
  load: (db: AppDb, user: PosUser) => Promise<unknown>;
};

const MODULE_LOADERS: ModuleLoader[] = [
  { key: "pos", domains: ["products", "categories", "customers", "settings"], load: (db) => loadPosCatalog(db) },
  { key: "products", domains: ["products", "categories", "settings"], load: (db, user) => loadProductsModule(db, user.role) },
  { key: "sales", domains: ["sales", "customers", "settings"], load: (db) => loadSalesModule(db) },
  { key: "customers", domains: ["customers", "sales", "settings"], load: (db) => loadCustomersModule(db) },
  { key: "expenses", domains: ["expenses", "shifts", "sales", "settings"], load: (db, user) => loadExpensesModule(db, user.id) },
  { key: "purchases", domains: ["purchases", "suppliers", "products", "settings"], load: (db) => loadPurchasesModule(db) },
  { key: "dashboard", path: "/", domains: ["reports", "sales", "customers", "products", "expenses"], load: (db) => loadStoreKpis(db) },
  { key: "reports", domains: ["reports", "sales", "customers", "products", "expenses"], load: (db) => loadStoreKpis(db) },
];

const stillSignedIn = (user: PosUser) => readPosSession()?.user.id === user.id;

async function cacheModule(key: string, value: unknown): Promise<void> {
  writeModuleCache(key, value);
  await idbSet(`module.${key}`, value);
}

const started = new Map<string, number>();
const stored = new Map<string, number>();

/** Refreshes the cached copy of every module the user may open. Returns the keys that failed. */
export async function pullModules(user: PosUser, domains: SyncDomain[] = ["all"]): Promise<string[]> {
  const db = createClient();
  // Tables no module reads directly are still needed offline.
  if (domains.includes("all") && !isBrowserOffline()) {
    await refreshMirror(MIRRORED_TABLES);
  }
  const loaders = MODULE_LOADERS.filter(
    (loader) => canAccessPath(user, loader.path ?? `/${loader.key}`) && domainsOverlap(loader.domains, domains),
  );
  const results = await Promise.allSettled(
    loaders.map(async (loader) => {
      const ticket = (started.get(loader.key) ?? 0) + 1;
      started.set(loader.key, ticket);
      const data = await loader.load(db, user);
      // A later load that finished first holds newer data.
      if (stillSignedIn(user) && ticket > (stored.get(loader.key) ?? 0)) {
        stored.set(loader.key, ticket);
        await cacheModule(loader.key, data);
      }
    }),
  );
  return results.flatMap((result, index) => {
    if (result.status === "fulfilled") {
      return [];
    }
    console.warn(`pulling ${loaders[index].key} failed`, result.reason);
    return [loaders[index].key];
  });
}

/** Loads settings, users, and operational data right after sign-in. */
export async function hydrateAfterSignIn(user: PosUser): Promise<LiveStoreSettings> {
  const db = createClient();
  await saveLocalSetupFlag(true);
  try {
    await flushPendingSettings();
  } catch (cause) {
    console.warn("settings sync failed", cause);
  }

  const [fresh, shell] = await Promise.all([
    pullStoreSettings().catch((cause: unknown) => {
      console.warn("pulling settings failed", cause);
      return null;
    }),
    loadLiveShellState(db, user.id),
    pullModules(user),
    // Remembered now so the first offline operation knows how it will be sent.
    acceptsOnlySyncFunctions().catch((cause: unknown) => console.warn("sync support unknown", cause)),
  ]);
  const storeSettings = fresh ?? shell.storeSettings;
  if (shell.profile?.is_active && stillSignedIn(user)) {
    const state = { storeSettings, profile: shell.profile, activeShift: shell.activeShift };
    writeShellCache(state);
    await Promise.all([
      idbSet(IDB_KEYS.shell, state),
      cacheModule("settings", storeSettings),
      persistOfflineStoreSettings(storeSettings),
    ]);
  }
  return storeSettings;
}

/** Waits for hydration, but never holds the user back longer than the limit. */
export async function hydrateWithin(user: PosUser, limitMs = 10_000): Promise<LiveStoreSettings | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs);
  });
  try {
    return await Promise.race([hydrateAfterSignIn(user), limit]);
  } catch (cause) {
    console.warn("loading store data after sign-in failed", cause);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
