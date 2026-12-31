import type { SupabaseClient } from "@supabase/supabase-js";

import { majorToMinor } from "@/lib/money";
import type { Database } from "@/types/database";

export type AppDb = SupabaseClient<Database>;

export function asNumber(value: string | number | null | undefined): number {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    return Number(value);
  }

  return 0;
}

export function toMinor(
  value: string | number | null | undefined,
  scale: number,
): number {
  if (value == null || value === "") {
    return 0;
  }

  if (typeof value === "number") {
    return majorToMinor(value.toFixed(scale), scale);
  }

  return majorToMinor(value, scale);
}
