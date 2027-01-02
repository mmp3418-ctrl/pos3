import type { SupabaseClient } from "@supabase/supabase-js";

import { liveTable } from "@/lib/pos3/schema";
import type { Database } from "@/types/database";

type AnyClient = SupabaseClient<Database> | SupabaseClient;

/** Routes every `.from(logical)` call onto the live `pos3_*` relation. */
export function withLiveTables<T extends AnyClient>(client: T): T {
  const original = client.from.bind(client) as (relation: string) => ReturnType<T["from"]>;
  client.from = ((relation: string) => original(liveTable(relation))) as T["from"];
  return client;
}
