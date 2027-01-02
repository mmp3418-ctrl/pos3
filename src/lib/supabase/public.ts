import { createClient } from "@supabase/supabase-js";

import { requireSupabasePublicConfig } from "@/lib/env";
import { withLiveTables } from "@/lib/pos3/client";
import { createDisconnectedClient, isSchemaDetached } from "@/lib/supabase/disconnected";
import { createGuardedFetch } from "@/lib/supabase/network";
import type { Database } from "@/types/database";

export function createPublicClient() {
  if (isSchemaDetached()) {
    return createDisconnectedClient();
  }
  const { url, anonKey } = requireSupabasePublicConfig();

  return withLiveTables(
    createClient<Database>(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      db: { retry: false },
      global: { fetch: createGuardedFetch("server") },
    }),
  );
}
