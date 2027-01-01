import assert from "node:assert/strict";
import test from "node:test";

import { isMissingFunction } from "./offline/remote";
import {
  POS_RPC,
  formatPosFailure,
  isMissingRpc,
  parseSyncFailure,
  passwordArgSets,
  passwordRpcNames,
  redactPosParams,
  sanitizePosPayload,
} from "./supabasePosClient";

test("password fallback starts with change_pos_user_password and the requested alternates", () => {
  assert.deepEqual([...passwordRpcNames(false)], [
    "change_pos_user_password",
    "reset_pos_user_password",
    "set_pos_user_password",
    "update_pos_user_password",
  ]);
  assert.deepEqual([...passwordRpcNames(true)], [...POS_RPC.password]);
  const shapes = passwordArgSets({ actorId: "a1", userId: "u1", newPassword: "secret" });
  assert.deepEqual(shapes[0], { p_target_id: "u1", p_actor_id: "a1", p_new_password: "secret" });
  assert.ok(shapes.some((shape) => shape.p_user_id === "u1" && shape.p_new_password === "secret"));
  assert.ok(shapes.some((shape) => shape.user_id === "u1" && shape.new_password === "secret"));
});

test("empty UUID and FK strings become null and numeric fields get defaults", () => {
  assert.deepEqual(
    sanitizePosPayload({ id: "p1", category_id: "", sale_price: "", stock_qty: null, name: "شاي" }),
    { id: "p1", category_id: null, sale_price: "0", stock_qty: "0", name: "شاي" },
  );
  assert.deepEqual(
    sanitizePosPayload({ p_payload: { id: "s1", customer_id: "", shift_id: "sh1", paid_amount: "" } }),
    { p_payload: { id: "s1", customer_id: null, shift_id: "sh1", paid_amount: "0" } },
  );
});

test("PGRST205, 404 and missing-function answers trigger fallback", () => {
  assert.equal(isMissingRpc({ code: "PGRST205", message: "Could not find the table" }, 404), true);
  assert.equal(isMissingRpc({ code: "PGRST202", message: "Could not find the function" }, 404), true);
  assert.equal(isMissingRpc({ message: "not found" }, 404), true);
  assert.equal(isMissingRpc({ code: "42501", message: "permission denied" }, 403), false);
  assert.equal(isMissingRpc({ code: "PGRST002", message: "Could not query the database for the schema cache" }, 503), false);
  assert.equal(isMissingFunction({ data: null, error: { code: "PGRST205", message: "missing" }, status: 404 }), true);
});

test("diagnostics redact passwords and keep the exact endpoint and code", () => {
  assert.deepEqual(redactPosParams({ p_user_id: "u1", p_new_password: "secret", nested: { password: "x" } }), {
    p_user_id: "u1",
    p_new_password: "[redacted]",
    nested: { password: "[redacted]" },
  });
  assert.equal(
    formatPosFailure("/rest/v1/rpc/change_pos_user_password", { code: "PGRST205", message: "Could not find the function" }, 404),
    "/rest/v1/rpc/change_pos_user_password · PGRST205 · Could not find the function",
  );
  assert.deepEqual(parseSyncFailure("/rest/v1/rpc/upsert_product_sync · PGRST205 · missing"), {
    endpoint: "/rest/v1/rpc/upsert_product_sync",
    code: "PGRST205",
  });
  assert.deepEqual([...POS_RPC.product], ["upsert_product_sync", "sync_pos_outbox_item"]);
});
