import { createCafeClient } from "@/lib/supabase";
import { isDedupedData, isMissingRelation } from "@/lib/sync-logic";

export function isDuplicateMessage(message: string): boolean {
  return /duplicate|idempotency|already exists|23505/i.test(message);
}

export async function callRpc(
  name: string,
  shapes: Array<Record<string, unknown>>,
  timeoutMs = 8000,
): Promise<{ ok: boolean; data: unknown; error: string | null }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, data: null, error: "offline" };
  }
  const client = createCafeClient();
  if (!client) {
    return { ok: false, data: null, error: "offline" };
  }
  let last = "rpc";
  for (const args of shapes) {
    try {
      const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(timeoutMs));
      if (!error || isDuplicateMessage(error.message) || isDedupedData(data)) {
        return { ok: true, data, error: null };
      }
      last = error.message || "rpc";
      if (isMissingRelation(last)) {
        return { ok: false, data: null, error: last };
      }
    } catch {
      return { ok: false, data: null, error: "offline" };
    }
  }
  return { ok: false, data: null, error: last };
}

export async function fetchTable(
  table: string,
): Promise<{ rows: unknown[] | null; missing: boolean }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { rows: null, missing: false };
  }
  const client = createCafeClient();
  if (!client) {
    return { rows: null, missing: false };
  }
  try {
    const { data, error } = await client.from(table).select("*").abortSignal(AbortSignal.timeout(8000));
    if (error) {
      return { rows: isMissingRelation(error.message) ? [] : null, missing: isMissingRelation(error.message) };
    }
    if (!Array.isArray(data)) {
      return { rows: null, missing: false };
    }
    return { rows: data, missing: false };
  } catch {
    return { rows: null, missing: false };
  }
}
