import { normalizeUsername, validateNewPassword } from "@/lib/auth-rules";
import { DEFAULT_PASSWORD, DEFAULT_USERNAME } from "@/lib/cafe";
import { createCafeClient } from "@/lib/supabase";

export { normalizeUsername, validateNewPassword };

export const CREDENTIALS_KEY = "cafe7070.credentials";
export const SESSION_KEY = "cafe7070.session";
const RPC_TIMEOUT_MS = 4000;

export type CafeSession = {
  username: string;
};

type StoredUser = {
  username: string;
  password_hash: string;
};

type AuthResult = { ok: true; username: string } | { ok: false; error: string };

function bytesToHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashPassword(password: string): Promise<string> {
  const payload = new TextEncoder().encode(`cafe7070:${password}`);
  return bytesToHex(await crypto.subtle.digest("SHA-256", payload));
}

function readUsers(): StoredUser[] {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(CREDENTIALS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (row): row is StoredUser =>
        Boolean(row) &&
        typeof row === "object" &&
        typeof (row as StoredUser).username === "string" &&
        typeof (row as StoredUser).password_hash === "string",
    );
  } catch {
    return [];
  }
}

function writeUsers(users: StoredUser[]): void {
  window.localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(users));
}

export async function ensureLocalAdmin(): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }
  const users = readUsers();
  if (users.some((user) => user.username === DEFAULT_USERNAME)) {
    return;
  }
  users.push({
    username: DEFAULT_USERNAME,
    password_hash: await hashPassword(DEFAULT_PASSWORD),
  });
  writeUsers(users);
}

export function readSession(): CafeSession | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    const parsed = raw ? (JSON.parse(raw) as CafeSession) : null;
    if (!parsed || typeof parsed.username !== "string" || !parsed.username.trim()) {
      return null;
    }
    return { username: normalizeUsername(parsed.username) };
  } catch {
    return null;
  }
}

export function writeSession(session: CafeSession | null): void {
  if (!session) {
    window.localStorage.removeItem(SESSION_KEY);
    return;
  }
  window.localStorage.setItem(SESSION_KEY, JSON.stringify({ username: normalizeUsername(session.username) }));
}

function rpcAccepted(data: unknown): string | null {
  if (data === true) {
    return DEFAULT_USERNAME;
  }
  if (typeof data === "string" && data.trim()) {
    return normalizeUsername(data);
  }
  if (!data || typeof data !== "object") {
    return null;
  }
  const row = data as Record<string, unknown>;
  if (row.ok === false || row.success === false) {
    return null;
  }
  const username =
    (typeof row.username === "string" && row.username) ||
    (typeof row.p_username === "string" && row.p_username) ||
    (row.user && typeof row.user === "object" && typeof (row.user as { username?: string }).username === "string"
      ? (row.user as { username: string }).username
      : "");
  if (username) {
    return normalizeUsername(username);
  }
  if (row.ok === true || row.success === true || row.valid === true) {
    return DEFAULT_USERNAME;
  }
  return null;
}

async function callRpc(
  name: string,
  shapes: Array<Record<string, string>>,
): Promise<{ data: unknown; error: string | null }> {
  const client = createCafeClient();
  if (!client) {
    return { data: null, error: "offline" };
  }
  let lastError = "rpc";
  for (const args of shapes) {
    try {
      const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(RPC_TIMEOUT_MS));
      if (!error) {
        return { data, error: null };
      }
      lastError = error.message || "rpc";
    } catch {
      return { data: null, error: "offline" };
    }
  }
  return { data: null, error: lastError };
}

export async function upsertLocalCredential(username: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  const users = readUsers().filter((user) => user.username !== username);
  users.push({ username, password_hash: hash });
  writeUsers(users);
}

async function localPasswordMatches(username: string, password: string): Promise<boolean> {
  const hash = await hashPassword(password);
  return readUsers().some((user) => user.username === username && user.password_hash === hash);
}

export async function login(usernameInput: string, password: string): Promise<AuthResult> {
  const username = normalizeUsername(usernameInput);
  if (!username || !password) {
    return { ok: false, error: "أدخل اسم المستخدم وكلمة المرور." };
  }

  await ensureLocalAdmin();

  const remote = await callRpc("cafe_verify_login", [
    { p_username: username, p_password: password },
    { username, password },
  ]);
  const accepted = remote.error ? null : rpcAccepted(remote.data);
  if (accepted) {
    await upsertLocalCredential(accepted, password);
    writeSession({ username: accepted });
    return { ok: true, username: accepted };
  }

  if (await localPasswordMatches(username, password)) {
    writeSession({ username });
    return { ok: true, username };
  }

  return { ok: false, error: "اسم المستخدم أو كلمة المرور غير صحيحة." };
}

export async function updatePassword(
  usernameInput: string,
  currentPassword: string,
  nextPassword: string,
  confirmPassword: string,
): Promise<AuthResult> {
  const username = normalizeUsername(usernameInput);
  const validation = validateNewPassword(nextPassword, confirmPassword);
  if (validation) {
    return { ok: false, error: validation };
  }
  if (!currentPassword) {
    return { ok: false, error: "أدخل كلمة المرور الحالية." };
  }
  if (currentPassword === nextPassword) {
    return { ok: false, error: "اختر كلمة مرور جديدة مختلفة عن الحالية." };
  }

  await ensureLocalAdmin();
  const localOk = await localPasswordMatches(username, currentPassword);
  if (!localOk) {
    return { ok: false, error: "كلمة المرور الحالية غير صحيحة." };
  }

  await callRpc("cafe_update_password", [
    {
      p_username: username,
      p_current_password: currentPassword,
      p_new_password: nextPassword,
    },
    {
      username,
      current_password: currentPassword,
      new_password: nextPassword,
    },
  ]);
  await upsertLocalCredential(username, nextPassword);
  return { ok: true, username };
}

export function logout(): void {
  writeSession(null);
}
