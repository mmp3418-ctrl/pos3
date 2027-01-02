import { createCafeClient } from "@/lib/supabase";
import { isDedupedData, isMissingFunction, isMissingRelation, rpcFailureMessage } from "@/lib/sync-logic";

export function isDuplicateMessage(message: string): boolean {
  return /duplicate|idempotency|already exists|23505/i.test(message);
}

export async function callRpc(
  name: string,
  shapes: Array<Record<string, unknown>>,
  timeoutMs = 8000,
  quiet = false,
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
      const failure = rpcFailureMessage(data);
      if ((!error && !failure) || (error && isDuplicateMessage(error.message)) || isDedupedData(data)) {
        return { ok: true, data, error: null };
      }
      last = failure || error?.message || "rpc";
      if (isMissingFunction(last)) {
        continue;
      }
      if (!quiet) {
        console.error(`[${name}]`, last);
      }
      return { ok: false, data, error: last };
    } catch (caught) {
      last = caught instanceof Error ? caught.message : "offline";
      if (!quiet) {
        console.error(`[${name}]`, last);
      }
      return { ok: false, data: null, error: /abort|timeout|fetch|network|failed/i.test(last) ? "offline" : last };
    }
  }
  if (!quiet) {
    console.error(`[${name}]`, last);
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
      console.error(`[${table}]`, error.message);
      return { rows: isMissingRelation(error.message) ? [] : null, missing: isMissingRelation(error.message) };
    }
    if (!Array.isArray(data)) {
      return { rows: null, missing: false };
    }
    return { rows: data, missing: false };
  } catch (caught) {
    console.error(`[${table}]`, caught instanceof Error ? caught.message : "offline");
    return { rows: null, missing: false };
  }
}
