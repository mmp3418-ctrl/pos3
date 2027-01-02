import assert from "node:assert/strict";
import test from "node:test";

import {
  ALLOW_PRODUCT_DELETE,
  ALLOW_REPORTS_EXPORT,
  ALLOW_USER_MANAGEMENT,
  ENABLE_AUTO_SYNC,
  ENABLE_DESTRUCTIVE_ADMIN,
  ENABLE_LOCAL_FIRST_DEMO,
  ENABLE_REAL_PRINTING,
  SCHEMA_DETACHED,
  isCloudSyncEnabled,
  productionFlags,
} from "./productionFlags";

test("this copy is attached to the live pos3 schema with automatic sync", () => {
  assert.equal(ENABLE_LOCAL_FIRST_DEMO, false);
  assert.equal(ENABLE_AUTO_SYNC, true);
  assert.equal(SCHEMA_DETACHED, false);
  assert.equal(ENABLE_REAL_PRINTING, true);
  assert.equal(ENABLE_DESTRUCTIVE_ADMIN, true);
  assert.equal(ALLOW_PRODUCT_DELETE, true);
  assert.equal(ALLOW_REPORTS_EXPORT, true);
  assert.equal(ALLOW_USER_MANAGEMENT, true);
  assert.equal(isCloudSyncEnabled(), true);
  assert.deepEqual(productionFlags, {
    ENABLE_LOCAL_FIRST_DEMO: false,
    ENABLE_AUTO_SYNC: true,
    SCHEMA_DETACHED: false,
    ENABLE_REAL_PRINTING: true,
    ENABLE_DESTRUCTIVE_ADMIN: true,
    ALLOW_PRODUCT_DELETE: true,
    ALLOW_REPORTS_EXPORT: true,
    ALLOW_USER_MANAGEMENT: true,
  });
});
