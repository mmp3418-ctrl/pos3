import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";

import { readPosSession } from "@/lib/auth/pos-session";
import { POS_SESSION_HEADER } from "@/lib/auth/pos-user";
import { requireSupabasePublicConfig } from "@/lib/env";
import { instanceScoped } from "@/lib/instance";
import { withLiveTables } from "@/lib/pos3/client";
import { createDisconnectedClient, isSchemaDetached } from "@/lib/supabase/disconnected";
import { createGuardedFetch, requestUrl } from "@/lib/supabase/network";
import type { Database } from "@/types/database";

let client: SupabaseClient<Database> | null = null;
let syncClient: SupabaseClient | null = null;

function fetchWithSession(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const token = readPosSession()?.token;
  if (!token || !requestUrl(input).includes("/rest/v1/")) {
    return fetch(input, init);
  }
  const headers = new Headers(init?.headers);
  headers.set(POS_SESSION_HEADER, token);
  return fetch(input, { ...init, headers });
}

/** Untyped client for sync work, which handles its own retries and both schema layouts. */
export function createSyncClient(): SupabaseClient {
  if (isSchemaDetached()) {
    return createDisconnectedClient();
  }
  if (!syncClient) {
    const { url, anonKey } = requireSupabasePublicConfig();
    syncClient = withLiveTables(
      createSupabaseClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: instanceScoped("manzuma-sync") },
        db: { retry: false },
        global: { fetch: createGuardedFetch("sync", fetchWithSession) },
      }),
    );
  }
  return syncClient;
}

export function createClient(): SupabaseClient<Database> {
  if (isSchemaDetached()) {
    return createDisconnectedClient();
  }
  if (!client) {
    const { url, anonKey } = requireSupabasePublicConfig();
    client = withLiveTables(
      createSupabaseClient<Database>(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: instanceScoped("manzuma") },
        // The library's own retries would hold the screen for several seconds.
        db: { retry: false },
        global: { fetch: createGuardedFetch("app", fetchWithSession) },
      }),
    );
  }
  return client;
}
