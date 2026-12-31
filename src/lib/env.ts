export type SupabasePublicConfig = {
  url: string;
  anonKey: string;
};

type EnvSource = Record<string, string | undefined>;

const URL_VAR = "NEXT_PUBLIC_SUPABASE_URL";
const KEY_VAR = "NEXT_PUBLIC_SUPABASE_ANON_KEY";
export const INSTANCE_VAR = "NEXT_PUBLIC_INSTANCE_ID";

/** Hosting dashboards keep quotes that .env files would strip. */
function clean(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  const quoted = /^(["'])(.*)\1$/.exec(trimmed);
  return quoted ? quoted[2].trim() : trimmed;
}

function cleanUrl(value: string | undefined): string {
  return clean(value).replace(/\/+$/, "");
}

/** Any other format, including sb_publishable_ and legacy anon keys, is left to Supabase to judge. */
function isSecretKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) {
    return true;
  }
  const payload = key.split(".")[1];
  if (!payload) {
    return false;
  }
  try {
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { role?: unknown } | null;
    return claims?.role === "service_role";
  } catch {
    return false;
  }
}

/** Runs in next.config.ts. Only these variables configure the connection. */
export function resolveSupabaseEnv(env: EnvSource): {
  vars: { NEXT_PUBLIC_SUPABASE_URL: string; NEXT_PUBLIC_SUPABASE_ANON_KEY: string };
  missing: string[];
} {
  const url = cleanUrl(env[URL_VAR]);
  const key = clean(env[KEY_VAR]);
  if (key && isSecretKey(key)) {
    throw new Error(
      `${KEY_VAR} holds a secret Supabase key, which must not reach the browser. Use the publishable or anon key.`,
    );
  }
  return {
    vars: { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: key },
    missing: [...(url ? [] : [URL_VAR]), ...(key ? [] : [KEY_VAR])],
  };
}

export function hasInstanceId(env: EnvSource): boolean {
  return clean(env[INSTANCE_VAR]) !== "";
}

export function getSupabasePublicConfig(): SupabasePublicConfig | null {
  const url = cleanUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anonKey = clean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  if (!url || !anonKey) {
    return null;
  }

  return { url, anonKey };
}

export function requireSupabasePublicConfig(): SupabasePublicConfig {
  const config = getSupabasePublicConfig();

  if (!config) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY. Copy .env.example to .env.local and add your project values.",
    );
  }

  return config;
}
