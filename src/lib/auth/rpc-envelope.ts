import { asRecord } from "@/lib/auth/pos-user";

type Body = Record<string, unknown>;
export type Envelope = { ok: true; body: Body } | { ok: false; error: string };

const ARABIC = /[\u0600-\u06FF]/;

const KNOWN_ERRORS: Array<[RegExp, string]> = [
  [/too.?many|rate.?limit|locked|throttl/i, "محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة."],
  [/inactive|disabled|deactivated|not.?active/i, "هذا الحساب غير نشط. تواصل مع المدير."],
  [/exist|taken|duplicate|in.?use|conflict/i, "اسم المستخدم مستخدم بالفعل."],
  [/forbidden|denied|not.?allowed|unauthori[sz]ed|admin.?only|not.?admin|permission/i, "ليست لديك صلاحية تنفيذ هذه العملية."],
  [/weak|short|password.?(length|min)/i, "كلمة المرور قصيرة جدًا."],
  [/invalid.?username|username.?(invalid|required)/i, "اسم المستخدم غير صالح."],
  [/missing|required/i, "أكمل جميع الحقول المطلوبة."],
];

/** Arabic text for an error a user function returned as a message or a code. */
export function describeAuthError(value: unknown, fallback: string): string {
  const message = typeof value === "string" ? value.trim() : "";
  if (!message) {
    return fallback;
  }
  if (ARABIC.test(message)) {
    return message;
  }
  return KNOWN_ERRORS.find(([pattern]) => pattern.test(message))?.[1] || fallback;
}

/**
 * Reads what the user functions return: `{ ok, error }`, `{ success }`, a bare
 * user row, a one-row list, or a bare id.
 */
export function readAuthEnvelope(data: unknown, fallback: string): Envelope {
  const value = Array.isArray(data) ? data[0] : data;
  if (typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value)) {
    return { ok: true, body: { id: value } };
  }
  if (value === true) {
    return { ok: true, body: {} };
  }
  const body = asRecord(value);
  if (!body) {
    return { ok: false, error: fallback };
  }
  const error = body.error ?? body.error_message ?? body.error_code;
  const flag = body.ok ?? body.success ?? body.authenticated ?? body.valid;
  const status = typeof body.status === "string" ? body.status.toLowerCase() : "";
  const failed = flag === false || ["error", "failed", "fail"].includes(status) || (Boolean(error) && flag !== true);
  if (failed) {
    return { ok: false, error: describeAuthError(error ?? body.message ?? body.code, fallback) };
  }
  if (flag === true || ["ok", "success"].includes(status) || body.id || body.user_id || asRecord(body.user) || asRecord(body.data)) {
    return { ok: true, body };
  }
  return { ok: false, error: describeAuthError(body.message, fallback) };
}

/** The user inside an envelope, whether nested or flat. */
export function envelopeUser(body: Body): Body {
  const user = asRecord(body.user) ?? asRecord(body.data) ?? asRecord(body.profile) ?? body;
  return { ...user, id: user.id ?? user.user_id ?? body.user_id ?? body.id };
}

export function envelopeToken(body: Body): unknown {
  return body.session_token ?? body.token ?? asRecord(body.session)?.token ?? null;
}
