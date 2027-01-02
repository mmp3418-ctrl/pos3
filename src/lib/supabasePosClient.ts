import type { SupabaseClient } from "@supabase/supabase-js";

import { appendDiagnosticLog } from "@/lib/offline/diagnostic-log";
import { liveTable } from "@/lib/pos3/schema";
import { isSchemaDetached } from "@/lib/supabase/disconnected";

export const POS_RPC = {
  login: ["pos3_authenticate_user", "pos3_login", "authenticate_pos_user", "verify_pos_login", "pos_login"] as const,
  listUsers: ["list_pos_users", "list_users", "pos_list_users"] as const,
  createUser: ["create_pos_user", "create_user", "pos_create_user"] as const,
  updateUser: ["update_pos_user", "pos_update_user"] as const,
  password: [
    "change_pos_user_password",
    "reset_pos_user_password",
    "set_pos_user_password",
    "update_pos_user_password",
  ] as const,
  product: ["pos3_upsert_product", "upsert_product_sync", "sync_pos_outbox_item"] as const,
  sale: ["pos3_create_sale", "create_sale_atomic", "sync_pos_outbox_item"] as const,
  shift: ["pos3_open_shift", "pos3_close_shift", "upsert_shift_sync", "sync_pos_outbox_item"] as const,
  settings: ["pos3_save_settings", "upsert_store_settings_sync", "upsert_store_settings", "save_store_settings"] as const,
  purchase: ["pos3_create_purchase", "complete_purchase"] as const,
  payment: ["pos3_record_customer_payment", "record_customer_payment"] as const,
  outbox: ["sync_pos_outbox_item", "sync_operation"] as const,
};

export const POS_NUMERIC_DEFAULTS = [
  "sale_price",
  "cost_price",
  "wholesale_price",
  "stock_qty",
  "min_stock_alert",
  "opening_stock",
  "discount",
  "paid_amount",
  "amount",
  "opening_cash",
  "closing_cash",
  "qty",
  "tax_rate",
] as const;

export type PosRpcError = {
  code?: string;
  message?: string;
  details?: string | null;
};

export type PosRpcResult = {
  data: unknown;
  error: PosRpcError | null;
  status: number;
  endpoint: string;
};

const SECRET_KEYS = /password|token|secret|authorization|anon|key/i;
const UUID_KEYS = /^(id|.+_id)$/;

export function redactPosParams(params: unknown): unknown {
  if (Array.isArray(params)) {
    return params.map(redactPosParams);
  }
  if (!params || typeof params !== "object") {
    return params;
  }
  return Object.fromEntries(
    Object.entries(params as Record<string, unknown>).map(([key, value]) => [
      key,
      SECRET_KEYS.test(key) ? "[redacted]" : redactPosParams(value),
    ]),
  );
}

function sanitizeNested(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? sanitizePosPayload(item as Record<string, unknown>)
        : item,
    );
  }
  if (value && typeof value === "object") {
    return sanitizePosPayload(value as Record<string, unknown>);
  }
  return value;
}

/** Empty UUID/FK strings become null; empty numeric fields take a zero default. */
export function sanitizePosPayload<T extends Record<string, unknown>>(fields: T): T {
  const next: Record<string, unknown> = { ...fields };
  for (const [key, value] of Object.entries(next)) {
    next[key] = sanitizeNested(value);
    if (UUID_KEYS.test(key) && (next[key] === "" || next[key] === undefined)) {
      next[key] = null;
    }
  }
  for (const key of POS_NUMERIC_DEFAULTS) {
    if (next[key] === "" || next[key] === null || next[key] === undefined) {
      if (key in fields || next[key] === "") {
        next[key] = "0";
      }
    }
  }
  return next as T;
}

export function isMissingRpc(error: PosRpcError | null | undefined, status = 0): boolean {
  if (!error && status !== 404) {
    return false;
  }
  const code = error?.code ?? "";
  if (code === "PGRST000" || code === "PGRST001" || code === "PGRST002" || code === "PGRST003") {
    return false;
  }
  const text = `${error?.message ?? ""} ${error?.details ?? ""}`;
  return (
    status === 404 ||
    code === "PGRST202" ||
    code === "PGRST205" ||
    code === "42883" ||
    /could not find the (function|table)/i.test(text)
  );
}

export function formatPosFailure(endpoint: string, error: PosRpcError | null | undefined, status = 0): string {
  const code = error?.code?.trim() || (status ? String(status) : "");
  const message = error?.message?.trim() || "";
  return [endpoint, code, message].filter(Boolean).join(" · ");
}

function shouldLog(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_POS_DIAGNOSTICS === "1";
}

export function logPosFailure(entry: {
  endpoint: string;
  params?: unknown;
  status?: number;
  code?: string;
  message?: string;
}): void {
  const line = JSON.stringify({
    endpoint: entry.endpoint,
    params: redactPosParams(entry.params ?? null),
    status: entry.status ?? 0,
    code: entry.code ?? "",
    message: entry.message ?? "",
  });
  console.warn("pos supabase request failed", line);
  if (shouldLog() || typeof window !== "undefined") {
    void appendDiagnosticLog(line).catch((error: unknown) => console.warn("diagnostic log write failed", error));
  }
}

export async function callPosRpc(
  client: SupabaseClient,
  name: string,
  params?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<PosRpcResult> {
  const endpoint = `/rest/v1/rpc/${name}`;
  if (isSchemaDetached()) {
    return {
      data: null,
      error: { code: "P0001", message: "طبقة البيانات مفصولة عن القاعدة." },
      status: 400,
      endpoint,
    };
  }
  const safeParams = params ? sanitizePosPayload(params) : undefined;
  try {
    const request = safeParams ? client.rpc(name, safeParams) : client.rpc(name);
    const result = (await (signal ? request.abortSignal(signal) : request)) as {
      data: unknown;
      error: PosRpcError | null;
      status: number;
    };
    if (result.error) {
      logPosFailure({
        endpoint,
        params: safeParams,
        status: result.status,
        code: result.error.code,
        message: result.error.message,
      });
    }
    return { ...result, endpoint };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logPosFailure({ endpoint, params: safeParams, status: 0, message });
    return { data: null, error: { message }, status: 0, endpoint };
  }
}

export function tableEndpoint(table: string): string {
  return `/rest/v1/${liveTable(table)}`;
}

export function logPosTableFailure(
  table: string,
  error: PosRpcError | null | undefined,
  status = 0,
  params?: unknown,
): void {
  if (!error) {
    return;
  }
  logPosFailure({
    endpoint: tableEndpoint(table),
    params,
    status,
    code: error.code,
    message: error.message,
  });
}

export async function observePosTable<T extends { data: unknown; error: PosRpcError | null; status: number }>(
  table: string,
  request: PromiseLike<T>,
  params?: unknown,
): Promise<T & { endpoint: string }> {
  const endpoint = tableEndpoint(table);
  if (isSchemaDetached()) {
    return { data: [], error: null, status: 200, endpoint } as T & { endpoint: string };
  }
  try {
    const result = await request;
    if (result.error) {
      logPosTableFailure(table, result.error, result.status, params);
    }
    return Object.assign(result, { endpoint });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logPosFailure({ endpoint, params, status: 0, message });
    return { data: null, error: { message }, status: 0, endpoint } as T & { endpoint: string };
  }
}

export function parseSyncFailure(error: string | null | undefined): { endpoint: string | null; code: string | null } {
  if (!error) {
    return { endpoint: null, code: null };
  }
  const endpoint = /\/rest\/v1\/[^\s·]+/.exec(error)?.[0] ?? null;
  const code = /\b(PGRST\d{3}|[0-9A-Z]{5})\b/.exec(error)?.[1] ?? null;
  return { endpoint, code };
}

export function passwordArgSets(input: {
  actorId: string;
  userId: string;
  newPassword: string;
}): Array<Record<string, string>> {
  return [
    { p_target_id: input.userId, p_actor_id: input.actorId, p_new_password: input.newPassword },
    { p_user_id: input.userId, p_actor_id: input.actorId, p_new_password: input.newPassword },
    { p_user_id: input.userId, p_new_password: input.newPassword },
    { p_target_id: input.userId, p_new_password: input.newPassword },
    { user_id: input.userId, new_password: input.newPassword },
    { user_id: input.userId, actor_id: input.actorId, new_password: input.newPassword },
  ];
}

export function passwordRpcNames(_reset = false): readonly string[] {
  return POS_RPC.password;
}
