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
import {
  POS_RPC,
  callPosRpc,
  formatPosFailure,
  isMissingRpc,
  logPosTableFailure,
  passwordArgSets,
  passwordRpcNames,
} from "@/lib/supabasePosClient";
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

export function isMissingFunction(error: RpcError | null, status = 0): boolean {
  return isMissingLoginFunction(error) || isMissingRpc(error, status);
}

function describeRpcError(scope: string, error: RpcError, fallback: string, login = false): string {
  console.warn(`${scope} failed`, error.code || "network", error.message || "");
  if (isSchemaCacheReloading(error)) {
    return withLoginDiagnostics(NETWORK_ERROR, error);
  }
  if (login && isMissingFunction(error)) {
    return withLoginDiagnostics(MISSING_FUNCTION_ERROR, error);
  }
  if (isMissingFunction(error)) {
    return withLoginDiagnostics(`${fallback} (${formatPosFailure(scope, error)})`, error);
  }
  const described = error.code ? fallback : NETWORK_ERROR;
  return withLoginDiagnostics(described, error);
}

/** Reads the envelope the user functions return. */
function readEnvelope(
  scope: string,
  result: { data: unknown; error: RpcError | null },
  fallback: string,
  login = false,
): Envelope {
  if (result.error) {
    const described = describeRpcError(scope, result.error, fallback, login);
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
  if (!first.error || (!isSchemaCacheReloading(first.error) && !isMissingFunction(first.error, first.status))) {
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
    callPosRpc(asUntyped(db), name, loginRpcArgs(username, password), timeout()) as PromiseLike<RpcResult>,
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
  if (error) {
    logPosTableFailure("pos_users", error, status, username ? { username } : undefined);
  }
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
    if (result.error && isMissingFunction(result.error, result.status)) {
      lastMissing = result;
      continue;
    }

    const outcome = readEnvelope(name, result, "اسم المستخدم أو كلمة المرور غير صحيحة.", true);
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
  const names = POS_RPC.listUsers;
  let response: RpcResult = { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
  for (const name of names) {
    response = await retrySchemaReload(
      () => callPosRpc(asUntyped(db), name, undefined, AbortSignal.timeout(LIST_TIMEOUT_MS)) as PromiseLike<RpcResult>,
    );
    if (!response.error || !isMissingFunction(response.error, response.status)) {
      break;
    }
  }
  const { data, error } = response;
  if (error && isMissingFunction(error, response.status)) {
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
    () => callPosRpc(asUntyped(db), "has_pos_users", undefined, AbortSignal.timeout(timeoutMs)) as PromiseLike<RpcResult>,
  );
  if (!response.error) {
    return null;
  }
  if (!isMissingFunction(response.error, response.status) && isUnreachable(response)) {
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

  const args = {
    p_username: normalizeUsername(input.username),
    p_password: input.password,
    p_full_name: cleanFullName(input.fullName),
    p_role: input.role,
    p_permissions: normalizePermissions(input.permissions, input.role),
  };
  const names = POS_RPC.createUser;
  let lastMissing: RpcResult | null = null;
  for (const name of names) {
    const result = await callPosRpc(asUntyped(db), name, args, timeout()) as RpcResult;
    if (result.error && isMissingFunction(result.error, result.status)) {
      lastMissing = result;
      continue;
    }
    const outcome = readEnvelope(name, result, "تعذر إنشاء المستخدم.");
    if (!outcome.ok) {
      return outcome;
    }
    const { id } = envelopeUser(outcome.body);
    return { ok: true, id: typeof id === "string" ? id : "" };
  }
  return {
    ok: false,
    error: describeRpcError("create_pos_user", lastMissing?.error ?? { message: "missing" }, "تعذر إنشاء المستخدم. دالة إنشاء الحساب غير متاحة في قاعدة البيانات."),
  };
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

  const hasProfileChange =
    input.fullName !== undefined ||
    input.role !== undefined ||
    input.isActive !== undefined ||
    input.permissions !== undefined;

  if (hasProfileChange) {
    const args: UpdateArgs = { p_target_id: input.userId, p_actor_id: input.actorId };
    if (input.fullName !== undefined) args.p_full_name = cleanFullName(input.fullName);
    if (input.role !== undefined) args.p_role = input.role;
    if (input.isActive !== undefined) args.p_is_active = input.isActive;
    if (input.permissions !== undefined) {
      args.p_permissions = normalizePermissions(input.permissions, input.role ?? "cashier");
    }
    const names = POS_RPC.updateUser;
    let updated = false;
    let lastMissing: RpcResult | null = null;
    for (const name of names) {
      const result = (await callPosRpc(asUntyped(db), name, args as Record<string, unknown>, timeout())) as RpcResult;
      if (result.error && isMissingFunction(result.error, result.status)) {
        lastMissing = result;
        continue;
      }
      const outcome = readEnvelope(name, result, "تعذر حفظ بيانات المستخدم.");
      if (!outcome.ok) {
        return outcome;
      }
      updated = true;
      break;
    }
    if (!updated) {
      const table = await asUntyped(db)
        .from("pos_users")
        .update({
          ...(input.fullName !== undefined ? { full_name: cleanFullName(input.fullName) } : {}),
          ...(input.role !== undefined ? { role: input.role } : {}),
          ...(input.isActive !== undefined ? { is_active: input.isActive } : {}),
          ...(input.permissions !== undefined
            ? { permissions: normalizePermissions(input.permissions, input.role ?? "cashier") }
            : {}),
        })
        .eq("id", input.userId)
        .abortSignal(timeout());
      if (table.error) {
        logPosTableFailure("pos_users", table.error, table.status ?? 0, { id: input.userId });
        return {
          ok: false,
          error: describeRpcError(
            "update_pos_user",
            table.error,
            lastMissing ? "تعذر حفظ بيانات المستخدم." : "تعذر حفظ بيانات المستخدم.",
          ),
        };
      }
    }
  }

  if (input.newPassword !== undefined) {
    const passwordResult = await setPosUserPassword(db, {
      actorId: input.actorId,
      userId: input.userId,
      newPassword: input.newPassword,
    });
    if (!passwordResult.ok) {
      return passwordResult;
    }
  }

  return { ok: true };
}

async function setPosUserPassword(
  db: AppDb,
  input: { actorId: string; userId: string; newPassword: string },
): Promise<{ ok: true } | Failure> {
  const reset = input.actorId !== input.userId;
  const names = passwordRpcNames(reset);
  const argSets = passwordArgSets(input);
  const failures: string[] = [];
  for (const name of names) {
    for (const args of argSets) {
      const result = (await callPosRpc(asUntyped(db), name, args, timeout())) as RpcResult & { endpoint?: string };
      if (result.error && (isMissingFunction(result.error, result.status) || isMissingRpc(result.error, result.status))) {
        failures.push(formatPosFailure(result.endpoint ?? `/rest/v1/rpc/${name}`, result.error, result.status));
        continue;
      }
      const outcome = readEnvelope(name, result, "تعذر تغيير كلمة المرور.");
      if (outcome.ok) {
        return { ok: true };
      }
      return {
        ok: false,
        error: `${outcome.error} (${formatPosFailure(result.endpoint ?? `/rest/v1/rpc/${name}`, result.error, result.status)})`,
      };
    }
  }

  return {
    ok: false,
    error: failures.length > 0
      ? `تعذر تغيير كلمة المرور. ${failures.at(-1)}`
      : "تعذر تغيير كلمة المرور.",
  };
}
