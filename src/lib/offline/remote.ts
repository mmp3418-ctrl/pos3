import { reportConnectivity } from "@/lib/offline/connectivity";
import { isNetworkCheckoutFailure } from "@/lib/pos/checkout-network";

export type RemoteError = { code?: string; message?: string; details?: string | null };
export type RemoteResponse<T = unknown> = { data: T | null; error: RemoteError | null; status: number };

const TIMEOUT_MS = 15_000;

/** AbortSignal.timeout is missing before Safari 16. */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

export const deadline = () => timeoutSignal(TIMEOUT_MS);

// Serialization failures, deadlocks and lock timeouts.
const ROLLED_BACK = ["40001", "40P01", "55P03", "57014"];

export function isTransient({ error, status }: RemoteResponse): boolean {
  if (!error) {
    return false;
  }
  if (status === 0 || status === 408 || status === 425 || status === 429 || status >= 500) {
    return true;
  }
  const code = error.code ?? "";
  return ROLLED_BACK.includes(code) || code.startsWith("08") || ["53300", "57P01", "57P02", "57P03", "PGRST000", "PGRST001", "PGRST002", "PGRST003"].includes(code) ||
    (!code && (isNetworkCheckoutFailure(error.message) || /abort|load failed|network connection was lost|internet connection appears|bad gateway|gateway time|service unavailable|internal server error|unexpected token|not valid json|did not match the expected pattern/i.test(error.message ?? "")));
}

/** Whether the database may have applied a request that ended this way. */
export function mayHaveApplied(response: RemoteResponse): boolean {
  return isTransient(response) && response.status !== 429 && !ROLLED_BACK.includes(response.error?.code ?? "");
}

export function isMissingFunction({ error, status }: RemoteResponse): boolean {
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

export function isMissingTable({ error }: RemoteResponse): boolean {
  return error?.code === "PGRST205" || error?.code === "42P01";
}

export function observe<T extends RemoteResponse>(response: T): T {
  if (response.error && response.status === 0) {
    reportConnectivity(false);
  } else if (response.status > 0 && response.status < 500) {
    reportConnectivity(true);
  }
  return response;
}

/** A message safe to show; business rules in the database raise Arabic text. */
export function describeRemoteError(error: RemoteError | null, fallback: string): string {
  const message = (error?.message ?? "").replace(/^.*ERROR:\s*/i, "").trim();
  const text = /[\u0600-\u06FF]/.test(message)
    ? message
    : (() => {
        switch (error?.code) {
          case "23505":
            if (/sku/i.test(`${message} ${error?.details ?? ""}`)) {
              return "رمز الصنف (SKU) مستخدم لصنف آخر.";
            }
            return /barcode/i.test(`${message} ${error?.details ?? ""}`) ? "هذا الباركود مستخدم لصنف آخر." : "السجل موجود مسبقًا في قاعدة البيانات.";
          case "23503":
            return "سجل مرتبط بهذه العملية غير موجود في قاعدة البيانات.";
          case "23514":
          case "23502":
          case "22P02":
            return "بيانات العملية لا تطابق قواعد قاعدة البيانات.";
          case "42501":
            return "ليست لديك صلاحية تنفيذ هذه العملية في قاعدة البيانات.";
          case "42703":
          case "42883":
          case "PGRST202":
            return "هذه العملية غير متاحة في قاعدة البيانات. يلزم تحديث قاعدة البيانات.";
          default:
            return fallback;
        }
      })();
  return error?.code ? `${error.code}: ${text}` : text;
}
