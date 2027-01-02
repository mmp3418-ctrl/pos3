import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { POS_SESSION_COOKIE, POS_SESSION_HEADER, decodePosSession } from "@/lib/auth/pos-user";
import { requireSupabasePublicConfig } from "@/lib/env";
import { withLiveTables } from "@/lib/pos3/client";
import { createDisconnectedClient, isSchemaDetached } from "@/lib/supabase/disconnected";
import { createGuardedFetch } from "@/lib/supabase/network";
import type { Database } from "@/types/database";

export async function createClient() {
  if (isSchemaDetached()) {
    return createDisconnectedClient();
  }
  const cookieStore = await cookies();
  const token = decodePosSession(cookieStore.get(POS_SESSION_COOKIE)?.value)?.token;
  const { url, anonKey } = requireSupabasePublicConfig();

  return withLiveTables(
    createSupabaseClient<Database>(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      db: { retry: false },
      global: { fetch: createGuardedFetch("server"), ...(token ? { headers: { [POS_SESSION_HEADER]: token } } : {}) },
    }),
  );
}
