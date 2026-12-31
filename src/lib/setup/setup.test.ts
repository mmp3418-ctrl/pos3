import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_CASHIER_PERMISSIONS,
  canAccessPath,
  decodePosSession,
  homePathFor,
  parsePosUser,
  validatePassword,
  validateUsername,
} from "@/lib/auth/pos-user";
import { DEFAULT_ENABLED_ROUTES } from "@/lib/settings/enabled-routes";
import {
  isAbandonedSetup,
  localSettingsOverlay,
  mergeRemoteSettings,
  parseLocalSettings,
  toSettingsPayload,
} from "@/lib/settings/local-store";
import { tableToDomains } from "@/lib/sync/domains";

import { parseHasUsers, resolveStoreConfigured } from "./access";
import { normalizeStoreOptions, withOptionAliases } from "@/lib/settings/options";

import { resolveSetupCompleted } from "./state";
import { isFirstRunResetConfirmed, isResetConfirmed, validateAdminSetup, validateStoreSetup } from "./validation";

const store = {
  category: "grocery",
  custom_activity: "",
  store_name: "متجر النور",
  phone: "٠٩١٠٠٠٠٠٠٠",
  address: "",
  currency_code: "LYD",
};

test("store setup normalizes input and requires a custom activity for other", () => {
  const result = validateStoreSetup(store);
  assert.ok(result.ok);
  assert.equal(result.values.phone, "0910000000");
  assert.equal(result.values.address, null);

  assert.equal(validateStoreSetup({ ...store, category: "other" }).ok, false);
  const custom = validateStoreSetup({ ...store, category: "other", custom_activity: " مكتبة " });
  assert.ok(custom.ok);
  assert.equal(custom.values.business_activity, "مكتبة");

  const invalid = validateStoreSetup({ ...store, store_name: " ", phone: "abc", currency_code: "XXX" });
  assert.ok(!invalid.ok);
  assert.deepEqual(Object.keys(invalid.errors).sort(), ["currency_code", "phone", "store_name"]);
});

test("first-run reset requires the explicit confirmation word", () => {
  assert.equal(isFirstRunResetConfirmed("إعادة"), true);
  assert.equal(isFirstRunResetConfirmed(" تصفير "), false);
  assert.equal(isResetConfirmed("تصفير"), true);
});

test("admin setup accepts a username only and checks confirmation", () => {
  const valid = { full_name: " أحمد ", username: "Owner", password: "secret123", confirm_password: "secret123" };
  const result = validateAdminSetup(valid);
  assert.ok(result.ok);
  assert.deepEqual(result.values, { full_name: "أحمد", username: "owner", password: "secret123" });

  for (const patch of [
    { full_name: " " },
    { username: "" },
    { username: "owner@example.com" },
    { password: "a1", confirm_password: "a1" },
    { confirm_password: "other123" },
  ]) {
    assert.equal(validateAdminSetup({ ...valid, ...patch }).ok, false);
  }
});

test("unsynced settings override the database until they are sent", () => {
  const row = { name: "قديم", setup_completed: false };
  const settings = { store_name: "جديد", tax_enabled: true, setup_completed: true };
  const record = parseLocalSettings({ settings, pending: settings, pending_db_sync: true, updated_at: "t" });
  assert.ok(record);
  assert.deepEqual(localSettingsOverlay(row, record), settings);
  assert.deepEqual(localSettingsOverlay(row, { ...record, pending: {}, pending_db_sync: false }), {
    tax_enabled: true,
  });
  assert.deepEqual(localSettingsOverlay(row, null), {});
  assert.equal(parseLocalSettings("broken"), null);
  assert.equal(parseLocalSettings({ pending_db_sync: true, updated_at: "t" })?.pending_db_sync, false);
  assert.deepEqual(toSettingsPayload({ store_name: "أ", business_activity: null }), {
    store_name: "أ",
    business_activity: null,
    name: "أ",
    business_category: "",
    activity_type: "general",
  });
});

test("reset needs the exact confirmation word", () => {
  assert.equal(isResetConfirmed(" تصفير "), true);
  assert.equal(isResetConfirmed("reset"), false);
  assert.equal(isResetConfirmed(undefined), false);
});

test("existing users or a finished setup keep devices out of setup", () => {
  const configured = (hasUsers: boolean | null, setupCompleted: boolean | null) =>
    resolveStoreConfigured({ hasUsers, setupCompleted });

  assert.equal(configured(true, false), true);
  assert.equal(configured(true, null), true);
  assert.equal(configured(false, true), true);
  assert.equal(configured(null, true), true);
  assert.equal(configured(false, false), false);
  assert.equal(configured(false, null), false);
  assert.equal(configured(null, false), null);
  assert.equal(configured(null, null), null);
});

test("has_pos_users answers are read defensively", () => {
  assert.equal(parseHasUsers(true), true);
  assert.equal(parseHasUsers(false), false);
  assert.equal(parseHasUsers(0), false);
  assert.equal(parseHasUsers(3), true);
  assert.equal(parseHasUsers([{ has_users: true }]), true);
  assert.equal(parseHasUsers({ ok: false, has_users: false }), null);
  assert.equal(parseHasUsers([]), null);
  assert.equal(parseHasUsers(null), null);
  assert.equal(parseHasUsers("yes"), null);
});

test("stale device settings give way to the database", () => {
  assert.deepEqual(mergeRemoteSettings({ store_name: "قديم", phone: "1", tax_enabled: true }, { name: "جديد", phone: null }), {
    store_name: "جديد",
    phone: null,
    tax_enabled: true,
  });
  const draft = parseLocalSettings({
    settings: { store_name: "مسودة" },
    pending: { store_name: "مسودة" },
    pending_db_sync: true,
    session: { id: null, username: "owner", full_name: null, role: "admin" },
    updated_at: "t",
  });
  assert.ok(draft);
  assert.equal(isAbandonedSetup(draft), true);
  assert.deepEqual(localSettingsOverlay({ store_name: "المتجر" }, draft), {});
});

test("realtime tables map to the data they affect", () => {
  assert.deepEqual(tableToDomains("pos_users"), ["profiles"]);
  assert.ok(tableToDomains("stock_movements").includes("products"));
  assert.ok(tableToDomains("sale_items").includes("sales"));
  assert.ok(tableToDomains("store_settings").includes("settings"));
});

test("username and password limits", () => {
  assert.equal(validateUsername("ab"), null);
  assert.equal(validateUsername("سالم_1"), null);
  assert.ok(validateUsername("a"));
  assert.ok(validateUsername("a".repeat(33)));
  assert.ok(validateUsername("two words"));
  assert.ok(validatePassword("123"));
  assert.equal(validatePassword("1234"), null);
  assert.ok(validatePassword("x".repeat(73)));
});

test("stored sessions are validated and permissions gate routes", () => {
  assert.equal(decodePosSession("%7Bbroken"), null);
  assert.equal(decodePosSession(JSON.stringify({ user: { id: 5 } })), null);

  const user = parsePosUser({ id: "u1", username: "sara", role: "owner", permissions: { pos: false } });
  assert.ok(user);
  assert.equal(user.role, "cashier");
  assert.deepEqual(user.permissions, { ...DEFAULT_CASHIER_PERMISSIONS, pos: false });

  const raw = encodeURIComponent(JSON.stringify({ user, token: "bad token\r\n", signed_in_at: "t" }));
  assert.deepEqual(decodePosSession(raw), { user, token: null, signed_in_at: "t" });

  assert.equal(canAccessPath(user, "/pos"), false);
  assert.equal(canAccessPath(user, "/sales/1"), true);
  assert.equal(canAccessPath(user, "/settings"), false);
  assert.equal(canAccessPath(user, "/reports"), false);
  assert.equal(canAccessPath({ role: "admin" }, "/reports"), true);
  assert.equal(homePathFor(user, DEFAULT_ENABLED_ROUTES), "/");
  assert.equal(homePathFor({ role: "cashier" }, DEFAULT_ENABLED_ROUTES), "/pos");
});

test("the database setup flag wins over the local fallback", () => {
  assert.equal(resolveSetupCompleted(false, true), false);
  assert.equal(resolveSetupCompleted(true, false), true);
  assert.equal(resolveSetupCompleted(undefined, false), false);
  assert.equal(resolveSetupCompleted(undefined, null), true);
});

test("settings columns stored under other names are understood", () => {
  const options = normalizeStoreOptions(
    withOptionAliases({ business_category: "ملابس", rounding_mode: "0.5", show_barcode_on_receipt: true }),
  );
  assert.equal(options.business_activity, "ملابس");
  assert.equal(options.rounding_rule, "nearest_0_5");
  assert.equal(options.show_sku_on_receipt, true);
  assert.equal(withOptionAliases({ rounding_rule: "none", rounding_mode: "1" }).rounding_rule, "none");
});

