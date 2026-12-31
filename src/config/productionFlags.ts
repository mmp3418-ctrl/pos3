/**
 * Full production mode for this POS copy.
 * Demo quotas, seed helpers, and upgrade lockouts are not part of this build.
 */
export const ENABLE_LOCAL_FIRST_DEMO = false;
export const ENABLE_AUTO_SYNC = true;
export const ENABLE_REAL_PRINTING = true;
export const ENABLE_DESTRUCTIVE_ADMIN = true;
export const ALLOW_PRODUCT_DELETE = true;
export const ALLOW_REPORTS_EXPORT = true;
export const ALLOW_USER_MANAGEMENT = true;

export const productionFlags = {
  ENABLE_LOCAL_FIRST_DEMO,
  ENABLE_AUTO_SYNC,
  ENABLE_REAL_PRINTING,
  ENABLE_DESTRUCTIVE_ADMIN,
  ALLOW_PRODUCT_DELETE,
  ALLOW_REPORTS_EXPORT,
  ALLOW_USER_MANAGEMENT,
} as const;

/** Local-first checkout stays on; demo-only isolation does not replace cloud sync. */
export function isCloudSyncEnabled(): boolean {
  return ENABLE_AUTO_SYNC && !ENABLE_LOCAL_FIRST_DEMO;
}
