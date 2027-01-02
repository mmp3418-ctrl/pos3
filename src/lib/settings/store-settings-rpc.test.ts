import assert from "node:assert/strict";
import test from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  STORE_SETTINGS_RPCS,
  isMissingSettingsFunction,
  storeSettingsArgShapes,
  syncStoreSettings,
} from "./store-settings-rpc";

type Reply = { data: unknown; error: { code?: string; message: string } | null; status: number };

function missing(): Reply {
  return { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
}

function query(result: Reply) {
  const builder = {
    select() {
      return builder;
    },
    eq() {
      return builder;
    },
    abortSignal() {
      return Promise.resolve(result);
    },
  };
  return builder;
}

test("settings save tries the primary RPC then the known fallbacks", () => {
  assert.deepEqual([...STORE_SETTINGS_RPCS], [
    "pos3_save_settings",
    "upsert_store_settings_sync",
    "upsert_store_settings",
    "save_store_settings",
  ]);
  assert.deepEqual(storeSettingsArgShapes("upsert_store_settings_sync", { store_name: "متجر" }), [
    { p_payload: { store_name: "متجر" } },
  ]);
  const fallback = storeSettingsArgShapes("upsert_store_settings", {
    id: "default",
    store_name: "متجر",
    currency_code: "LYD",
    tax_rate: 0.15,
  });
  assert.equal(fallback[0]?.p_payload && typeof fallback[0].p_payload === "object", true);
  assert.deepEqual(fallback.at(-1), {
    id: "default",
    store_name: "متجر",
    currency: "LYD",
    tax_rate: 0.15,
  });
});

test("404 and PGRST202 count as a missing settings function", () => {
  assert.equal(isMissingSettingsFunction({ code: "PGRST202", message: "Could not find the function" }, 404), true);
  assert.equal(isMissingSettingsFunction({ code: "PGRST002", message: "schema cache" }, 503), false);
  assert.equal(isMissingSettingsFunction({ code: "42501", message: "permission denied" }, 401), false);
});

test("missing RPCs fall back to a direct store_settings upsert", async () => {
  const calls: Array<{ rpc: string; args: Record<string, unknown> }> = [];
  const writes: Array<{ op: string; row: Record<string, unknown> }> = [];
  const db = {
    rpc(name: string, args: Record<string, unknown>) {
      return {
        abortSignal() {
          calls.push({ rpc: name, args });
          if (name === "upsert_store_settings") {
            return Promise.resolve({ data: { ok: true, id: "default" }, error: null, status: 200 });
          }
          return Promise.resolve(missing());
        },
      };
    },
    from() {
      return {
        upsert(row: Record<string, unknown>) {
          writes.push({ op: "upsert", row });
          return query({ data: [{ id: "default" }], error: null, status: 200 });
        },
        update() {
          return query({ data: [], error: null, status: 200 });
        },
        insert() {
          return query({ data: [], error: { code: "23505", message: "duplicate" }, status: 409 });
        },
      };
    },
  } as unknown as SupabaseClient;

  const payload = { id: "default", store_name: "محل التجربة", currency_code: "LYD", tax_rate: 0 };
  const saved = await syncStoreSettings(db, payload, () => new AbortController().signal);
  assert.equal(saved.ok, true);
  assert.equal(calls[0]?.rpc, "pos3_save_settings");
  assert.deepEqual(calls[0]?.args, { p_payload: payload });
  assert.equal(calls.some((call) => call.rpc === "upsert_store_settings"), true);
  assert.equal(writes.length, 0);

  calls.length = 0;
  const missingDb = {
    ...db,
    rpc(name: string, args: Record<string, unknown>) {
      return {
        abortSignal() {
          calls.push({ rpc: name, args });
          return Promise.resolve(missing());
        },
      };
    },
  } as unknown as SupabaseClient;
  const fallback = await syncStoreSettings(missingDb, payload, () => new AbortController().signal);
  assert.equal(fallback.ok, true);
  assert.deepEqual(
    [...new Set(calls.map((call) => call.rpc))],
    ["pos3_save_settings", "upsert_store_settings_sync", "upsert_store_settings", "save_store_settings"],
  );
  assert.equal(writes[0]?.op, "upsert");
  assert.equal(writes[0]?.row.store_name, "محل التجربة");
  assert.equal(writes[0]?.row.currency, "LYD");
});
