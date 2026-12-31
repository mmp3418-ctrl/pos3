import type { SupabaseClient } from "@supabase/supabase-js";

import {
  asRecord,
  cleanFullName,
  normalizePermissions,
  normalizeUsername,
  parsePosSession,
  parsePosUser,
  validateFullName,
  validatePassword,
  validateUsername,
  type PosPermissions,
  type PosSession,
  type PosUser,
} from "@/lib/auth/pos-user";
import {
  LOGIN_RPC_NAMES,
  isMissingLoginFunction,
  isSchemaCacheReloading,
  loginRpcArgs,
  withLoginDiagnostics,
  type LoginRpcError,
  type LoginRpcName,
} from "@/lib/auth/login-rpc";
import { describeAuthError, envelopeToken, envelopeUser, readAuthEnvelope, type Envelope } from "@/lib/auth/rpc-envelope";
import { ALLOW_USER_MANAGEMENT } from "@/config/productionFlags";
import type { AppDb } from "@/lib/data/db";
import type { Database, UserRole } from "@/types/database";

const RPC_TIMEOUT_MS = 10_000;
const LIST_TIMEOUT_MS = 6000;
const SCHEMA_RETRY_MS = 400;
const NETWORK_ERROR = "تعذر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.";
const MISSING_FUNCTION_ERROR = "دوال تسجيل الدخول غير مثبتة في قاعدة البيانات.";
const POS_USER_COLUMNS = "id, username, full_name, role, permissions, is_active";

type RpcError = LoginRpcError;
/** `unreachable` marks a failure in which the database gave no answer. */
type Failure = { ok: false; error: string; unreachable?: boolean };
type UpdateArgs = Database["public"]["Functions"]["update_pos_user"]["Args"];
type RpcResult = { data: unknown; error: RpcError | null; status: number };

export type StoreUserRow = PosUser & { last_login_at: string | null };

export function isMissingFunction(error: RpcError | null): boolean {
  return isMissingLoginFunction(error);
}

function describeRpcError(scope: string, error: RpcError, fallback: string): string {
  console.warn(`${scope} failed`, error.code || "network", error.message || "");
  if (isSchemaCacheReloading(error)) {
    return withLoginDiagnostics(NETWORK_ERROR, error);
  }
  if (isMissingFunction(error)) {
    return withLoginDiagnostics(MISSING_FUNCTION_ERROR, error);
  }
  const described = error.code ? fallback : NETWORK_ERROR;
  return withLoginDiagnostics(described, error);
}

/** Reads the envelope the user functions return. */
function readEnvelope(
  scope: string,
  result: { data: unknown; error: RpcError | null },
  fallback: string,
): Envelope {
  if (result.error) {
    const described = describeRpcError(scope, result.error, fallback);
    return { ok: false, error: described === fallback ? describeAuthError(result.error.message, fallback) : described };
  }
  return readAuthEnvelope(result.data, fallback);
}

const timeout = () => AbortSignal.timeout(RPC_TIMEOUT_MS);

function isUnreachable({ error, status }: { error: RpcError | null; status: number }): boolean {
  return Boolean(error) && (!error?.code || status === 0 || status === 408 || status >= 500 || isSchemaCacheReloading(error));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asUntyped(db: AppDb): SupabaseClient {
  return db as unknown as SupabaseClient;
}

async function retrySchemaReload<T extends RpcResult>(run: () => PromiseLike<T>): Promise<T> {
  const first = await run();
  if (!first.error || (!isSchemaCacheReloading(first.error) && !isMissingFunction(first.error))) {
    return first;
  }
  await sleep(SCHEMA_RETRY_MS);
  return run();
}

async function callLoginRpc(
  db: AppDb,
  name: LoginRpcName,
  username: string,
  password: string,
): Promise<RpcResult> {
  return retrySchemaReload(() =>
    db.rpc(name, loginRpcArgs(username, password)).abortSignal(timeout()) as PromiseLike<RpcResult>,
  );
}

async function readPosUsersFromTable(
  db: AppDb,
  username?: string,
): Promise<{ rows: unknown[]; error: RpcError | null; status: number }> {
  let query = asUntyped(db).from("pos_users").select(POS_USER_COLUMNS);
  if (username) {
    query = query.eq("username", username).limit(1);
  }
  const { data, error, status } = await query.abortSignal(AbortSignal.timeout(LIST_TIMEOUT_MS));
  return { rows: Array.isArray(data) ? data : [], error, status };
}

async function hydrateLoginUser(db: AppDb, username: string, body: Record<string, unknown>): Promise<PosUser | null> {
  const parsed = parsePosUser(envelopeUser(body));
  if (parsed?.username) {
    return parsed;
  }
  const listed = await readPosUsersFromTable(db, username);
  if (listed.error) {
    console.warn("login user lookup failed", listed.error.code || "network");
    return parsed;
  }
  return parsePosUser(listed.rows[0]) ?? parsed;
}

export async function authenticatePosUser(
  db: AppDb,
  username: string,
  password: string,
): Promise<{ ok: true; session: PosSession } | Failure> {
  const normalized = normalizeUsername(username);
  let lastMissing: RpcResult | null = null;

  for (const name of LOGIN_RPC_NAMES) {
    const result = await callLoginRpc(db, name, normalized, password);
    if (result.error && isMissingFunction(result.error)) {
      lastMissing = result;
      continue;
    }

    const outcome = readEnvelope(name, result, "اسم المستخدم أو كلمة المرور غير صحيحة.");
    if (!outcome.ok) {
      if (isUnreachable(result)) {
        return { ok: false, error: withLoginDiagnostics(NETWORK_ERROR, result.error), unreachable: true };
      }
      return outcome;
    }

    const user = await hydrateLoginUser(db, normalized, outcome.body);
    const session = parsePosSession({
      user,
      token: envelopeToken(outcome.body),
      signed_in_at: new Date().toISOString(),
    });
    if (!session) {
      return { ok: false, error: "تعذر قراءة بيانات الحساب." };
    }
    if (!session.user.is_active) {
      return { ok: false, error: "هذا الحساب غير نشط. تواصل مع المدير." };
    }
    return { ok: true, session };
  }

  return {
    ok: false,
    error: withLoginDiagnostics(MISSING_FUNCTION_ERROR, lastMissing?.error ?? null),
  };
}

function mapUserRows(rows: unknown[]): StoreUserRow[] {
  return rows.flatMap((row) => {
    const user = parsePosUser(row);
    const lastLogin = asRecord(row)?.last_login_at;
    return user ? [{ ...user, last_login_at: typeof lastLogin === "string" ? lastLogin : null }] : [];
  });
}

export async function listPosUsers(
  db: AppDb,
): Promise<{ ok: true; users: StoreUserRow[] } | Failure> {
  const response = await retrySchemaReload(
    () => db.rpc("list_pos_users").abortSignal(AbortSignal.timeout(LIST_TIMEOUT_MS)) as PromiseLike<RpcResult>,
  );
  const { data, error } = response;
  if (error && isMissingFunction(error)) {
    const listed = await readPosUsersFromTable(db);
    if (listed.error) {
      const described = describeRpcError("pos_users", listed.error, "تعذر تحميل المستخدمين.");
      return isUnreachable(listed) ? { ok: false, error: NETWORK_ERROR, unreachable: true } : { ok: false, error: described };
    }
    return { ok: true, users: mapUserRows(listed.rows) };
  }
  if (error) {
    const described = describeRpcError("list_pos_users", error, "تعذر تحميل المستخدمين.");
    return isUnreachable(response) ? { ok: false, error: NETWORK_ERROR, unreachable: true } : { ok: false, error: described };
  }
  const body = asRecord(data);
  const rows = body && body.ok !== false && Array.isArray(body.users) ? body.users : data;
  if (!Array.isArray(rows)) {
    return { ok: false, error: "تعذر تحميل المستخدمين.", unreachable: data === null };
  }

  return { ok: true, users: mapUserRows(rows) };
}

export async function hasPosUsers(db: AppDb, timeoutMs = LIST_TIMEOUT_MS): Promise<boolean | null> {
  const listed = await listPosUsers(db);
  if (listed.ok) {
    return listed.users.length > 0;
  }

  const response = await retrySchemaReload(
    () => db.rpc("has_pos_users").abortSignal(AbortSignal.timeout(timeoutMs)) as PromiseLike<RpcResult>,
  );
  if (!response.error) {
    return null;
  }
  if (!isMissingFunction(response.error) && isUnreachable(response)) {
    return null;
  }

  const table = await readPosUsersFromTable(db);
  if (table.error) {
    return null;
  }
  return table.rows.length > 0;
}

export async function createPosUser(
  db: AppDb,
  input: {
    username: string;
    password: string;
    fullName: string;
    role: UserRole;
    permissions: PosPermissions | null;
  },
): Promise<{ ok: true; id: string } | Failure> {
  if (!ALLOW_USER_MANAGEMENT) {
    return { ok: false, error: "إدارة المستخدمين غير متاحة في هذا النشر." };
  }
  const invalid =
    validateFullName(input.fullName) ?? validateUsername(input.username) ?? validatePassword(input.password);
  if (invalid) {
    return { ok: false, error: invalid };
  }

  const result = await db
    .rpc("create_pos_user", {
      p_username: normalizeUsername(input.username),
      p_password: input.password,
      p_full_name: cleanFullName(input.fullName),
      p_role: input.role,
      p_permissions: normalizePermissions(input.permissions, input.role),
    })
    .abortSignal(timeout());
  const outcome = readEnvelope("create_pos_user", result, "تعذر إنشاء المستخدم.");
  if (!outcome.ok) {
    return outcome;
  }
  const { id } = envelopeUser(outcome.body);
  return { ok: true, id: typeof id === "string" ? id : "" };
}

export async function updatePosUser(
  db: AppDb,
  input: {
    actorId: string;
    userId: string;
    fullName?: string;
    role?: UserRole;
    isActive?: boolean;
    permissions?: PosPermissions;
    newPassword?: string;
  },
): Promise<{ ok: true } | Failure> {
  if (!ALLOW_USER_MANAGEMENT) {
    return { ok: false, error: "إدارة المستخدمين غير متاحة في هذا النشر." };
  }
  if (input.userId === input.actorId) {
    if (input.isActive === false) {
      return { ok: false, error: "لا يمكن تعطيل حسابك الحالي." };
    }
    if (input.role !== undefined && input.role !== "admin") {
      return { ok: false, error: "لا يمكن تغيير دور حسابك الحالي." };
    }
  }

  const invalid =
    (input.fullName !== undefined ? validateFullName(input.fullName) : null) ??
    (input.newPassword !== undefined ? validatePassword(input.newPassword) : null);
  if (invalid) {
    return { ok: false, error: invalid };
  }

  const args: UpdateArgs = { p_target_id: input.userId, p_actor_id: input.actorId };
  if (input.fullName !== undefined) args.p_full_name = cleanFullName(input.fullName);
  if (input.role !== undefined) args.p_role = input.role;
  if (input.isActive !== undefined) args.p_is_active = input.isActive;
  if (input.permissions !== undefined) {
    args.p_permissions = normalizePermissions(input.permissions, input.role ?? "cashier");
  }
  if (input.newPassword !== undefined) args.p_new_password = input.newPassword;

  const result = await db.rpc("update_pos_user", args).abortSignal(timeout());
  const outcome = readEnvelope("update_pos_user", result, "تعذر حفظ بيانات المستخدم.");
  return outcome.ok ? { ok: true } : outcome;
}
