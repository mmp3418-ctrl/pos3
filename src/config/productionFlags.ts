/**
 * POS 3 runs as a disconnected UI shell until a matching schema is bound.
 * Table/RPC/Realtime/cache adapters stay detached so stale names are unused.
 */
export const ENABLE_LOCAL_FIRST_DEMO = false;
export const ENABLE_AUTO_SYNC = false;
export const SCHEMA_DETACHED = true;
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

/** Cloud sync stays off while the schema is detached. */
export function isCloudSyncEnabled(): boolean {
  return ENABLE_AUTO_SYNC && !ENABLE_LOCAL_FIRST_DEMO && !SCHEMA_DETACHED;
}
