/**
 * POS 3 is bound to the live `pos3_*` tables and RPCs with automatic outbox flush.
 */
export const ENABLE_LOCAL_FIRST_DEMO = false;
export const ENABLE_AUTO_SYNC = true;
export const SCHEMA_DETACHED = false;
export const ENABLE_REAL_PRINTING = true;
export const ENABLE_DESTRUCTIVE_ADMIN = true;
export const ALLOW_PRODUCT_DELETE = true;
export const ALLOW_REPORTS_EXPORT = true;
export const ALLOW_USER_MANAGEMENT = true;

export const productionFlags = {
  ENABLE_LOCAL_FIRST_DEMO,
  ENABLE_AUTO_SYNC,
  SCHEMA_DETACHED,
  ENABLE_REAL_PRINTING,
  ENABLE_DESTRUCTIVE_ADMIN,
  ALLOW_PRODUCT_DELETE,
  ALLOW_REPORTS_EXPORT,
  ALLOW_USER_MANAGEMENT,
} as const;

/** Cloud sync runs when auto-sync is on and the live schema is attached. */
export function isCloudSyncEnabled(): boolean {
  return ENABLE_AUTO_SYNC && !ENABLE_LOCAL_FIRST_DEMO && !SCHEMA_DETACHED;
}
