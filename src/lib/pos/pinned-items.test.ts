import assert from "node:assert/strict";
import test from "node:test";

import { instanceKey, instanceScoped } from "../instance";
import {
  PINNED_FULL_NOTICE,
  PINNED_LIMIT,
  PINNED_STORAGE_KEY,
  mergePinnedState,
  movePinned,
  normalizePinnedItems,
  parsePinnedState,
  pinProduct,
  unpinProduct,
  type PinnedState,
} from "./pinned-items";

const empty: PinnedState = { items: [], updated_at: "1970-01-01T00:00:00.000Z", pending: false };

test("pinned storage is scoped to this instance", () => {
  assert.equal(PINNED_STORAGE_KEY, instanceScoped("manzuma.pos.pinned-items.v1"));
  assert.ok(PINNED_STORAGE_KEY.startsWith(`${instanceKey}:`));
  assert.equal(PINNED_STORAGE_KEY.includes("jwhehoomjecqjkmoskbt") && !instanceKey.includes("jwhehoomjecqjkmoskbt"), false);
});

test("normalize keeps ids and order, drops snapshots and duplicates", () => {
  const items = normalizePinnedItems([
    { product_id: "b", sort_order: 2, sale_price: 9, stock_qty: 4 },
    { product_id: "a", sort_order: 1 },
    { product_id: "a", sort_order: 0 },
    { product_id: "", sort_order: 3 },
    { name: "no-id" },
  ]);
  assert.deepEqual(items, [
    { product_id: "a", sort_order: 0 },
    { product_id: "b", sort_order: 1 },
  ]);
  assert.equal("sale_price" in items[0], false);
});

test("pin, cap, unpin and reorder", () => {
  let state = empty;
  for (let index = 0; index < PINNED_LIMIT; index += 1) {
    const result = pinProduct(state, `p${index}`);
    assert.equal(result.notice, null);
    state = result.state;
  }
  assert.equal(state.items.length, PINNED_LIMIT);
  assert.equal(pinProduct(state, "extra").notice, PINNED_FULL_NOTICE);
  assert.equal(pinProduct(state, "p0").notice, null);

  state = movePinned(state, "p0", 1);
  assert.equal(state.items[0].product_id, "p1");
  assert.equal(state.items[1].product_id, "p0");
  assert.deepEqual(
    state.items.map((item) => item.sort_order),
    state.items.map((_, index) => index),
  );

  state = unpinProduct(state, "p1");
  assert.equal(state.items.some((item) => item.product_id === "p1"), false);
  assert.equal(state.pending, true);
});

test("merge keeps a pending local copy and otherwise takes the newer remote list", () => {
  const local: PinnedState = {
    items: [{ product_id: "local", sort_order: 0 }],
    updated_at: "2026-01-01T00:00:00.000Z",
    pending: true,
  };
  const remote: PinnedState = {
    items: [{ product_id: "remote", sort_order: 0 }],
    updated_at: "2026-06-01T00:00:00.000Z",
    pending: false,
  };
  assert.equal(mergePinnedState(local, remote).items[0].product_id, "local");
  assert.equal(mergePinnedState({ ...local, pending: false }, remote).items[0].product_id, "remote");
  assert.equal(
    mergePinnedState({ ...local, pending: false, updated_at: "2026-07-01T00:00:00.000Z" }, remote).items[0].product_id,
    "local",
  );
});

test("parse ignores a corrupt payload", () => {
  assert.deepEqual(parsePinnedState(null).items, []);
  assert.deepEqual(parsePinnedState({ items: "nope" }).items, []);
});
