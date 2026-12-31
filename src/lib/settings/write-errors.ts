const NETWORK_FAILURE = /failed to fetch|networkerror|network request failed|fetch failed|load failed|timeouterror|aborterror/i;
const NETWORK_FAILURE_TEXT = "لا يوجد اتصال بالخادم، وستُعاد المحاولة تلقائيًا";
const UNKNOWN = "رفضت قاعدة البيانات حفظ الإعدادات. أعد المحاولة.";

const BY_CODE: Record<string, string> = {
  PGRST202: "دالة حفظ الإعدادات غير مثبتة في قاعدة البيانات. يلزم تحديث قاعدة البيانات.",
  "28000": "انتهت الجلسة. سجّل الدخول مجددًا لإكمال الحفظ.",
  "42501": "ليست لديك صلاحية حفظ الإعدادات في قاعدة البيانات.",
  "23514": "إحدى قيم الإعدادات خارج الحدود المسموحة.",
  "23502": "إحدى قيم الإعدادات المطلوبة فارغة.",
  "22P02": "إحدى قيم الإعدادات بصيغة غير صالحة.",
};

/** Arabic text for a failed settings or setup write. */
export function describeSettingsError(cause: unknown): string {
  const record = cause && typeof cause === "object" ? (cause as { code?: unknown; message?: unknown }) : {};
  const message = typeof cause === "string" ? cause : typeof record.message === "string" ? record.message : "";
  const code = typeof record.code === "string" ? record.code : "";
  if (!code && NETWORK_FAILURE.test(message)) {
    return NETWORK_FAILURE_TEXT;
  }
  if (/[\u0600-\u06FF]/.test(message)) {
    return message.replace(/^.*ERROR:\s*/i, "").trim();
  }
  return BY_CODE[code] ?? UNKNOWN;
}
