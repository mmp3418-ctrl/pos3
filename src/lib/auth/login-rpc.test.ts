import assert from "node:assert/strict";
import test from "node:test";

import {
  formatLoginDiagnostic,
  isMissingLoginFunction,
  isSchemaCacheReloading,
  loginRpcArgs,
  LOGIN_RPC_NAMES,
} from "./login-rpc";

test("login discovery prefers pos3 login functions and keeps repo fallbacks", () => {
  assert.deepEqual([...LOGIN_RPC_NAMES], [
    "pos3_authenticate_user",
    "pos3_login",
    "authenticate_pos_user",
    "verify_pos_login",
    "pos_login",
  ]);
  assert.deepEqual(loginRpcArgs("Admin", "secret"), { p_username: "Admin", p_password: "secret" });
});

test("schema cache reload is not treated as a missing login function", () => {
  assert.equal(isSchemaCacheReloading({ code: "PGRST002", message: "Could not query the database for the schema cache" }), true);
  assert.equal(isMissingLoginFunction({ code: "PGRST002", message: "Could not query the database for the schema cache" }), false);
  assert.equal(
    isMissingLoginFunction({
      code: "PGRST202",
      message: "Could not find the function public.authenticate_pos_user in the schema cache",
    }),
    true,
  );
  assert.equal(isSchemaCacheReloading({ code: "PGRST202", message: "Could not find the function in the schema cache" }), false);
  assert.equal(
    isMissingLoginFunction({
      code: "PGRST205",
      message: "Could not find the table 'public.authenticate_pos_user' in the schema cache",
    }),
    true,
  );
  assert.equal(
    isSchemaCacheReloading({
      code: "PGRST205",
      message: "Could not find the table 'public.authenticate_pos_user' in the schema cache",
    }),
    false,
  );
});

test("diagnostics keep the real Supabase code and message", () => {
  assert.equal(
    formatLoginDiagnostic({ code: "PGRST202", message: "Could not find the function public.verify_pos_login" }),
    "PGRST202: Could not find the function public.verify_pos_login",
  );
});
