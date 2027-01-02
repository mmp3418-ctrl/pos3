export const LOGIN_RPC_NAMES = [
  "pos3_authenticate_user",
  "pos3_login",
  "authenticate_pos_user",
  "verify_pos_login",
  "pos_login",
] as const;

export type LoginRpcName = (typeof LOGIN_RPC_NAMES)[number];

export type LoginRpcError = {
  code?: string;
  message?: string;
  details?: string | null;
};

const SCHEMA_RELOAD_CODES = new Set(["PGRST000", "PGRST001", "PGRST002", "PGRST003"]);

export function loginRpcArgs(username: string, password: string): { p_username: string; p_password: string } {
  return { p_username: username, p_password: password };
}

/** Schema cache reloads are temporary and must not be treated as a missing login function. */
export function isSchemaCacheReloading(error: LoginRpcError | null): boolean {
  if (!error) {
    return false;
  }
  const code = error.code ?? "";
  if (SCHEMA_RELOAD_CODES.has(code)) {
    return true;
  }
  const text = `${error.message ?? ""} ${error.details ?? ""}`;
  if (code === "PGRST202" || code === "PGRST205" || /could not find the (function|table)/i.test(text)) {
    return false;
  }
  return /schema cache/i.test(text);
}

export function isMissingLoginFunction(error: LoginRpcError | null): boolean {
  if (!error || isSchemaCacheReloading(error)) {
    return false;
  }
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function")) ||
    Boolean(error.message?.includes("Could not find the table"))
  );
}

export function formatLoginDiagnostic(error: LoginRpcError | null): string | null {
  if (!error) {
    return null;
  }
  const code = error.code?.trim() ?? "";
  const message = error.message?.trim() ?? "";
  if (!code && !message) {
    return null;
  }
  return [code, message].filter(Boolean).join(": ");
}

export function shouldExposeLoginDiagnostics(): boolean {
  return process.env.NODE_ENV !== "production";
}

export function withLoginDiagnostics(message: string, error: LoginRpcError | null): string {
  const diagnostic = shouldExposeLoginDiagnostics() ? formatLoginDiagnostic(error) : null;
  return diagnostic ? `${message} (${diagnostic})` : message;
}
