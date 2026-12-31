import assert from "node:assert/strict";
import test from "node:test";

import { getSupabasePublicConfig, hasInstanceId, resolveSupabaseEnv } from "./env";

const URL_A = "https://aaaaaaaaaaaaaaaaaaaa.supabase.co";
const URL_B = "https://bbbbbbbbbbbbbbbbbbbb.supabase.co";
const KEY = "sb_publishable_example_Key-123";

const jwt = (role: string) => `header.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
const pair = (url: string, key: string) => ({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: key });

test("primary variables accept publishable and legacy anon keys", () => {
  for (const key of [KEY, jwt("anon"), "opaque-key", "a.%%%.c"]) {
    assert.deepEqual(resolveSupabaseEnv(pair(URL_A, key)), { vars: pair(URL_A, key), missing: [] });
  }
});

test("only the named public variables are read", () => {
  const others = { SUPABASE_URL: URL_B, SUPABASE_ANON_KEY: "other" };
  assert.deepEqual(resolveSupabaseEnv({ ...pair(URL_A, KEY), ...others }).vars, pair(URL_A, KEY));
  assert.deepEqual(resolveSupabaseEnv(others).vars, pair("", ""));
  assert.deepEqual(
    resolveSupabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: URL_A, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: KEY }).vars,
    pair(URL_A, KEY),
  );
  assert.deepEqual(resolveSupabaseEnv({ ...pair(URL_A, "  "), NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: KEY }).vars, pair(URL_A, KEY));
  assert.deepEqual(resolveSupabaseEnv({ ...pair(URL_A, "  "), ...others }).missing, ["NEXT_PUBLIC_SUPABASE_ANON_KEY"]);
  assert.ok(hasInstanceId({ NEXT_PUBLIC_INSTANCE_ID: "shop" }));
  assert.ok(!hasInstanceId({ NEXT_PUBLIC_INSTANCE_ID: " " }));
});

test("whitespace, wrapping quotes and trailing slashes are removed", () => {
  assert.deepEqual(resolveSupabaseEnv(pair(` "${URL_A}/" `, `'${KEY}'\n`)).vars, pair(URL_A, KEY));
});

test("missing variables are reported by name", () => {
  assert.deepEqual(resolveSupabaseEnv({}), {
    vars: pair("", ""),
    missing: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"],
  });
  assert.deepEqual(resolveSupabaseEnv(pair(URL_A, "")).missing, ["NEXT_PUBLIC_SUPABASE_ANON_KEY"]);
});

test("secret keys are refused without echoing them", () => {
  for (const key of ["sb_secret_example", jwt("service_role")]) {
    assert.throws(
      () => resolveSupabaseEnv(pair(URL_A, key)),
      (error: Error) => error.message.includes("SUPABASE_ANON_KEY") && !error.message.includes(key),
    );
  }
});

test("runtime lookup returns the config only when both values exist", (t) => {
  const saved = { ...process.env };
  t.after(() => {
    for (const name of [...Object.keys(pair("", "")), "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });
  Object.assign(process.env, pair(URL_A, KEY));
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  assert.deepEqual(getSupabasePublicConfig(), { url: URL_A, anonKey: KEY });
  Object.assign(process.env, pair(URL_A, ""));
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = KEY;
  assert.deepEqual(getSupabasePublicConfig(), { url: URL_A, anonKey: KEY });
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  assert.equal(getSupabasePublicConfig(), null);
});
