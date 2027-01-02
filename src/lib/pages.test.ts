import assert from "node:assert/strict";
import test from "node:test";

const PAGE_KEYS = [
  "dashboard",
  "pos",
  "products",
  "sales_returns",
  "purchases",
  "expenses",
  "reports",
  "settings",
] as const;

function defaultPermissions(role: "admin" | "cashier" | "staff") {
  const all = Object.fromEntries(PAGE_KEYS.map((key) => [key, false]));
  if (role === "admin") {
    return Object.fromEntries(PAGE_KEYS.map((key) => [key, true]));
  }
  if (role === "cashier") {
    return { ...all, pos: true, sales_returns: true };
  }
  return { ...all, pos: true, products: true, purchases: true, expenses: true };
}

test("admin can open every workspace tab", () => {
  const permissions = defaultPermissions("admin");
  for (const key of PAGE_KEYS) {
    assert.equal(permissions[key], true);
  }
});

test("cashier cannot open settings, reports, or dashboard by default", () => {
  const permissions = defaultPermissions("cashier");
  assert.equal(permissions.pos, true);
  assert.equal(permissions.settings, false);
  assert.equal(permissions.reports, false);
  assert.equal(permissions.dashboard, false);
});
