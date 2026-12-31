import assert from "node:assert/strict";
import test from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import { fetchSettingsRow } from "./canonical-row";
import type { SettingsPatch } from "./columns";
import { parseLocalSettings } from "./local-store";
import { changedSettings, fullSettingsPayload, guardSettingsPatch, mergeSettingsForm, reconcileSettings, type SettingsCopy } from "./reconcile";
import { writeRemoteSettings, type SettingsRemote } from "./remote-write";

const T1 = "2026-12-30T10:00:00.123456+00:00";
const T2 = "2026-12-30T11:00:00.000Z";
const T3 = "2026-12-30T12:00:00.000Z";

const blank: SettingsPatch = {
  id: "default", store_name: "متجري", activity_type: "general", phone: "", address: "", currency: "د.ل",
  logo_url: "", setup_completed: false, receipt_copies: 1, updated_at: T1,
};
const saved: SettingsPatch = {
  ...blank, store_name: "متجر النور", activity_type: "ملابس", phone: "0910000000", address: "طرابلس",
  currency: "USD", setup_completed: true, receipt_copies: 2,
};
const local = { store_name: "متجر النور", business_activity: "ملابس", phone: "0910000000", address: "طرابلس", currency_code: "USD", receipt_copies: 2 };
const copy = (patch: Partial<SettingsCopy> = {}): SettingsCopy => ({
  settings: local, pending: {}, pending_db_sync: false, setup_completed: true, updated_at: T1, remote_updated_at: T1, ...patch,
});

test("empty and placeholder values never replace saved identity", () => {
  assert.deepEqual(
    guardSettingsPatch({ store_name: "متجري", business_activity: "general", phone: " ", address: null, currency_code: "", setup_completed: false, id: "x" }, local),
    {},
  );
  assert.deepEqual(guardSettingsPatch({ store_name: "متجر الأمل", currency_code: "LYD" }, local), { store_name: "متجر الأمل", currency_code: "LYD" });
  assert.deepEqual(guardSettingsPatch({ phone: null }, {}), { phone: null });
  assert.ok(changedSettings({ phone: "" }, local).error);
  assert.deepEqual(changedSettings({ phone: " 0910000000 ", receipt_copies: 3 }, local), { changes: { receipt_copies: 3 }, error: null });
});

test("the newer updated_at decides the merge", () => {
  const cloud = { ...saved, store_name: "من السحابة", updated_at: T3 };
  const older = reconcileSettings(cloud, copy());
  assert.equal(older.settings.store_name, "من السحابة");
  assert.equal(older.updated_at, T3);
  assert.deepEqual(older.overlay, {});

  const newer = reconcileSettings(saved, copy({ settings: { ...local, store_name: "من الجهاز" }, updated_at: T2 }));
  assert.equal(newer.overlay.store_name, "من الجهاز");
  assert.deepEqual(newer.pending, { store_name: "من الجهاز" });

  const queued = copy({ pending: { receipt_copies: 4 }, pending_db_sync: true, updated_at: T2 });
  assert.deepEqual(reconcileSettings(saved, queued).pending, { receipt_copies: 4 });
  assert.deepEqual(reconcileSettings(cloud, queued).pending, {});
});

test("default state never overwrites saved settings in either direction", () => {
  const restored = reconcileSettings({ ...blank, updated_at: T3 }, copy());
  assert.equal(restored.overlay.store_name, "متجر النور");
  assert.equal(restored.overlay.business_activity, "ملابس");
  assert.equal(restored.overlay.currency_code, "USD");
  assert.equal(restored.overlay.setup_completed, true);
  assert.equal(restored.pending.phone, "0910000000");
  assert.deepEqual(reconcileSettings({ ...blank, updated_at: T3 }, copy(), false).pending, {});

  const legacy = reconcileSettings({ ...blank, updated_at: T3 }, copy({ remote_updated_at: undefined }));
  assert.equal(legacy.overlay.store_name, "متجر النور");

  const empty = copy({ settings: { store_name: "متجر المنظومة", phone: null, receipt_copies: 1 }, updated_at: T3 });
  assert.deepEqual(reconcileSettings(saved, empty).overlay, {});
  assert.equal(reconcileSettings(saved, empty).settings.store_name, "متجر النور");
});

test("an intentional reset on a managed schema is respected", () => {
  const row = { id: "default", store_name: "متجر المنظومة", phone: null, setup_completed: false, setup_recreate_admin: false, updated_at: T3 };
  const merged = reconcileSettings(row, copy());
  assert.equal(merged.settings.store_name, "متجر المنظومة");
  assert.equal(merged.setup_completed, false);
  assert.deepEqual(merged.pending, {});
});

test("copies from another instance are ignored", () => {
  assert.equal(parseLocalSettings({ ...copy(), instance: "elsewhere" }), null);
});

function fakeRemote(start: SettingsPatch, sync: (row: SettingsPatch, payload: SettingsPatch) => SettingsPatch, writable = true) {
  const state = { row: { ...start }, calls: [] as SettingsPatch[] };
  const remote: SettingsRemote = {
    read: async () => ({ ...state.row }),
    sync: async (payload) => {
      state.calls.push(payload);
      state.row = sync(state.row, payload);
      return { ok: true };
    },
    update: async (row, columns) => {
      assert.equal(row.id, "default");
      if (!writable) return { ok: false, error: "denied" };
      state.row = { ...state.row, ...columns };
      return { ok: true };
    },
  };
  return { state, remote };
}

// Replaces every omitted field with its default and ignores activity_type.
const lossy = (_row: SettingsPatch, p: SettingsPatch) => ({
  ...blank, store_name: p.store_name ?? "متجري", phone: p.phone ?? "", address: p.address ?? "", currency: p.currency ?? "د.ل",
  setup_completed: p.setup_completed ?? false, receipt_copies: p.receipt_copies ?? 1, updated_at: T2,
});

test("partial saves send the whole row and repair what the function dropped", async () => {
  const { state, remote } = fakeRemote(saved, lossy);
  const result = await writeRemoteSettings(remote, { receipt_copies: 3, setup_completed: false });
  assert.equal(state.calls[0].id, "default");
  assert.equal(state.calls[0].activity_type, "ملابس");
  assert.equal(state.calls[0].setup_completed, true);
  assert.deepEqual(state.row, { ...saved, receipt_copies: 3, updated_at: T2 });
  assert.deepEqual(result.retained, {});
});

test("device-only settings do not call the sync function", async () => {
  const { state, remote } = fakeRemote(saved, lossy);
  await writeRemoteSettings(remote, { color_mode: "dark" }, { completed: true });
  assert.equal(state.calls.length, 0);
});

test("values the database cannot store stay on the device", async () => {
  const { remote } = fakeRemote(saved, lossy, false);
  const { row, retained } = await writeRemoteSettings(remote, { business_activity: "صيدلية" });
  assert.ok(row);
  assert.deepEqual(retained, { business_activity: { value: "صيدلية", remote: null } });
  const merged = reconcileSettings(row, copy({ retained, updated_at: T2, remote_updated_at: T2 }));
  assert.equal(merged.overlay.business_activity, "صيدلية");
  assert.deepEqual(merged.pending, {});
});

test("full payload keeps the stored currency symbol and marks setup done", async () => {
  assert.equal(fullSettingsPayload(blank, { currency_code: "LYD" }, false).currency, "د.ل");
  const { state, remote } = fakeRemote(blank, lossy);
  await writeRemoteSettings(remote, { store_name: "متجر النور" }, { completed: true });
  assert.equal(state.row.setup_completed, true);
});

test("reads address the canonical row", async () => {
  const filters: unknown[] = [];
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => (filters.push([column, value]), query),
    limit: () => query,
    maybeSingle: async () => ({ data: saved, error: null, status: 200 }),
  };
  const result = await fetchSettingsRow({ from: () => query } as unknown as SupabaseClient);
  assert.deepEqual(filters, [["id", "default"]]);
  assert.equal(result.data, saved);
});

test("a background refresh keeps unsaved form edits", () => {
  const next = { ...local, store_name: "من السحابة", address: "بنغازي", updated_at: T3 };
  const merged = mergeSettingsForm({ ...local, store_name: "قيد الكتابة", updated_at: T1 }, { ...local, updated_at: T2 }, next);
  assert.deepEqual(merged, { ...next, store_name: "قيد الكتابة" });
  assert.deepEqual(mergeSettingsForm({ ...local, updated_at: T1 }, { ...local, updated_at: T1 }, next), next);
});

test("a queued setup completion survives a newer row", () => {
  const queued = copy({ setup_completed: false, pending: { setup_completed: true }, pending_db_sync: true, updated_at: T2 });
  const merged = reconcileSettings({ ...saved, setup_completed: false, updated_at: T3 }, queued);
  assert.equal(merged.pending.setup_completed, true);
  assert.equal(merged.setup_completed, true);
});

test("saves to a hidden row carry the saved identity", async () => {
  const sent: SettingsPatch[] = [];
  const remote: SettingsRemote = {
    read: async () => null,
    sync: async (payload) => (sent.push(payload), { ok: true }),
    update: async () => ({ ok: true }),
  };
  await writeRemoteSettings(remote, { receipt_copies: 3, store_name: "" }, { saved: { ...local, phone: "" }, completed: true });
  assert.equal(sent[0].id, "default");
  assert.equal(sent[0].store_name, "متجر النور");
  assert.equal(sent[0].setup_completed, true);
  assert.equal(sent[0].receipt_copies, 3);
  assert.ok(!("phone" in sent[0]));
});
