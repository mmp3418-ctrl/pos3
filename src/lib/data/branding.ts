import type { AppDb } from "@/lib/data/db";
import { DEFAULT_STORE_SETTINGS, loadStoreSettings } from "@/lib/data/settings";

export type PublicStoreBranding = {
  store_name: string;
  logo_url: string | null;
};

export async function loadPublicStoreBranding(
  db: AppDb,
): Promise<PublicStoreBranding> {
  const rpc = await db.rpc("get_public_store_branding" as never);
  const payload = rpc.data as { name?: string; logo_url?: string | null } | null;
  if (!rpc.error && payload?.name) {
    return {
      store_name: payload.name,
      logo_url: payload.logo_url ?? null,
    };
  }

  const settings = await loadStoreSettings(db);
  return {
    store_name: settings.store_name || DEFAULT_STORE_SETTINGS.store_name,
    logo_url: settings.logo_url,
  };
}
