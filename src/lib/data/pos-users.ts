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
import { describeAuthError, envelopeToken, envelopeUser, readAuthEnvelope, type Envelope } from "@/lib/auth/rpc-envelope";
import { ALLOW_USER_MANAGEMENT } from "@/config/productionFlags";
import type { AppDb } from "@/lib/data/db";
import type { Database, UserRole } from "@/types/database";

const RPC_TIMEOUT_MS = 10_000;
const LIST_TIMEOUT_MS = 6000;
const NETWORK_ERROR = "تعذر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.";
const MISSING_FUNCTION_ERROR = "دوال تسجيل الدخول غير مثبتة في قاعدة البيانات.";

type RpcError = { code?: string; message?: string };
/** `unreachable` marks a failure in which the database gave no answer. */
type Failure = { ok: false; error: string; unreachable?: boolean };
type UpdateArgs = Database["public"]["Functions"]["update_pos_user"]["Args"];

export type StoreUserRow = PosUser & { last_login_at: string | null };

export function isMissingFunction(error: RpcError | null): boolean {
  return Boolean(
    error &&
      (error.code === "PGRST202" ||
        error.code === "42883" ||
        error.message?.includes("Could not find the function")),
  );
}

function describeRpcError(scope: string, error: RpcError, fallback: string): string {
  console.warn(`${scope} failed`, error.code || "network");
  if (isMissingFunction(error)) {
    return MISSING_FUNCTION_ERROR;
  }
  return error.code ? fallback : NETWORK_ERROR;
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
  return Boolean(error) && (!error?.code || status === 0 || status === 408 || status >= 500);
}

export async function authenticatePosUser(
  db: AppDb,
  username: string,
  password: string,
): Promise<{ ok: true; session: PosSession } | Failure> {
  const result = await db
    .rpc("authenticate_pos_user", { p_username: normalizeUsername(username), p_password: password })
    .abortSignal(timeout());
  const outcome = readEnvelope(
    "authenticate_pos_user",
    result,
    "اسم المستخدم أو كلمة المرور غير صحيحة.",
  );
  if (!outcome.ok) {
    return isUnreachable(result) ? { ok: false, error: NETWORK_ERROR, unreachable: true } : outcome;
  }

  const session = parsePosSession({
    user: envelopeUser(outcome.body),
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

export async function listPosUsers(
  db: AppDb,
): Promise<{ ok: true; users: StoreUserRow[] } | Failure> {
  const response = await db.rpc("list_pos_users").abortSignal(AbortSignal.timeout(LIST_TIMEOUT_MS));
  const { data, error } = response;
  if (error) {
    const described = describeRpcError("list_pos_users", error, "تعذر تحميل المستخدمين.");
    return isUnreachable(response) ? { ok: false, error: NETWORK_ERROR, unreachable: true } : { ok: false, error: described };
  }
  const body = asRecord(data);
  const rows = body && body.ok !== false && Array.isArray(body.users) ? body.users : data;
  if (!Array.isArray(rows)) {
    return { ok: false, error: "تعذر تحميل المستخدمين.", unreachable: data === null };
  }

  const users = rows.flatMap((row) => {
    const user = parsePosUser(row);
    const lastLogin = asRecord(row)?.last_login_at;
    return user ? [{ ...user, last_login_at: typeof lastLogin === "string" ? lastLogin : null }] : [];
  });
  return { ok: true, users };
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
