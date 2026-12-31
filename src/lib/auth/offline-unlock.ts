import { kvGet, kvSet } from "@/lib/offline-db";

// Lets the signed-in user unlock the screen without a connection. It is bound
// to the current session and removed with it.
const KEY = "auth.unlock";
const ITERATIONS = 210_000;
const MAX_ATTEMPTS = 5;
const COOLDOWN_MS = 60_000;

export type UnlockVerifier = {
  user_id: string;
  salt: string;
  hash: string;
  iterations: number;
  failures: number;
  blocked_until: number;
};

export type UnlockResult = "ok" | "wrong" | "blocked" | "unavailable";

const toHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));

async function derive(password: string, salt: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromHex(salt), iterations }, key, 256);
  return toHex(new Uint8Array(bits));
}

// Web Crypto is missing on plain-HTTP LAN addresses.
const supported = () => typeof crypto !== "undefined" && Boolean(crypto.subtle);

export async function createVerifier(userId: string, password: string, iterations = ITERATIONS): Promise<UnlockVerifier> {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  return { user_id: userId, salt, hash: await derive(password, salt, iterations), iterations, failures: 0, blocked_until: 0 };
}

export async function checkVerifier(
  verifier: UnlockVerifier | null,
  userId: string,
  password: string,
  now = Date.now(),
): Promise<{ result: UnlockResult; next: UnlockVerifier | null }> {
  if (!supported() || !verifier || verifier.user_id !== userId || !verifier.salt || !verifier.hash || !(verifier.iterations > 0)) {
    return { result: "unavailable", next: verifier };
  }
  if (verifier.blocked_until > now) {
    return { result: "blocked", next: verifier };
  }
  if ((await derive(password, verifier.salt, verifier.iterations)) === verifier.hash) {
    return { result: "ok", next: { ...verifier, failures: 0, blocked_until: 0 } };
  }
  const failures = (verifier.failures || 0) + 1;
  return failures >= MAX_ATTEMPTS
    ? { result: "blocked", next: { ...verifier, failures: 0, blocked_until: now + COOLDOWN_MS } }
    : { result: "wrong", next: { ...verifier, failures, blocked_until: 0 } };
}

export async function rememberUnlock(userId: string, password: string): Promise<void> {
  if (!supported()) {
    return;
  }
  try {
    await kvSet(KEY, await createVerifier(userId, password));
  } catch (cause) {
    console.warn("offline unlock not prepared", cause instanceof Error ? cause.name : "unknown");
  }
}

export async function hasUnlock(userId: string): Promise<boolean> {
  return supported() && (await kvGet<UnlockVerifier>(KEY))?.user_id === userId;
}

export async function unlockOffline(userId: string, password: string): Promise<UnlockResult> {
  const stored = await kvGet<UnlockVerifier>(KEY);
  const { result, next } = await checkVerifier(stored, userId, password);
  if (next && next !== stored) {
    await kvSet(KEY, next);
  }
  return result;
}
