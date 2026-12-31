import {
  kvGet,
  kvSet,
  persistOfflineHeldCarts,
  persistOfflineProfile,
  persistOfflineSalesQueue,
  persistOfflineStoreSettings,
} from "@/lib/offline-db";

const STORE = "kv";

export async function idbGet<T>(key: string): Promise<T | null> {
  return kvGet<T>(key);
}

export async function idbSet(key: string, value: unknown): Promise<boolean> {
  const stored = await kvSet(key, value);
  if (!stored) {
    return false;
  }

  if (key === "shell" && value && typeof value === "object") {
    const shell = value as {
      storeSettings?: Record<string, unknown>;
      profile?: Record<string, unknown> & { id?: string };
    };
    if (shell.storeSettings) {
      void persistOfflineStoreSettings(shell.storeSettings);
    }
    if (shell.profile?.id) {
      void persistOfflineProfile(shell.profile as Record<string, unknown> & { id: string });
    }
  }

  if (key === "pos.held-carts" && Array.isArray(value)) {
    void persistOfflineHeldCarts(value as Array<{ id: string; held_at?: string }>);
  }

  if (key === "pos.offline-sales" && Array.isArray(value)) {
    void persistOfflineSalesQueue(
      value as Array<{
        id: string;
        idempotency_key?: string;
        queued_at?: string;
        status?: string;
      }>,
    );
  }

  return true;
}

export const IDB_KEYS = {
  pos: "module.pos",
  products: "module.products",
  settings: "module.settings",
  heldCarts: "pos.held-carts",
  offlineSales: "pos.offline-sales",
  lastReceipt: "pos.last-receipt",
  shell: "shell",
} as const;

export { STORE };
