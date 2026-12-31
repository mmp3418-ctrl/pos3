import { createClient } from "@supabase/supabase-js";

import { requireSupabasePublicConfig } from "@/lib/env";
import { createGuardedFetch } from "@/lib/supabase/network";
import type { Database } from "@/types/database";

export function createPublicClient() {
  const { url, anonKey } = requireSupabasePublicConfig();

  return createClient<Database>(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    db: { retry: false },
    global: { fetch: createGuardedFetch("server") },
  });
}
