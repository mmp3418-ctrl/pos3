/**
 * done: users exist and store settings are initialized.
 * create: no users yet, so the first admin account is created.
 * store: users exist, but store settings still need first-time initialization.
 */
export type SetupAccess = "done" | "create" | "store";

/** Each value is null when the database gave no answer for it. */
export type RemoteSetupState = {
  hasUsers: boolean | null;
  setupCompleted: boolean | null;
};

/**
 * Whether the store is ready for login. Uninitialized settings keep the device
 * on first-time setup. A settings row without `setup_completed` is treated as
 * ready so RLS-hidden `pos3_users` rows do not reopen setup. A local completion
 * flag covers compact schemas that have no setup_completed column.
 */
export function resolveStoreConfigured(
  { hasUsers, setupCompleted }: RemoteSetupState,
  localCompleted: boolean | null = null,
): boolean | null {
  const setupReady =
    setupCompleted === true || localCompleted === true
      ? true
      : setupCompleted === false
        ? false
        : localCompleted;

  if (setupReady === true) {
    return true;
  }
  if (hasUsers === false || setupReady === false) {
    return false;
  }
  if (hasUsers === true) {
    return true;
  }
  return null;
}

/**
 * Whether the database positively says the store is empty. A signed-in device
 * gives up its session only on this answer.
 */
export function isConfirmedEmpty({ hasUsers, setupCompleted }: RemoteSetupState): boolean {
  return hasUsers === false && setupCompleted === false;
}

/** Reads the answer of has_pos_users, which may be a flag, a count, or an object. */
export function parseHasUsers(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0 ? parseHasUsers(value[0]) : null;
  }
  if (value && typeof value === "object") {
    const body = value as Record<string, unknown>;
    if (body.ok === false) {
      return null;
    }
    for (const key of ["has_pos_users", "has_users", "exists", "has_admin", "count"]) {
      if (key in body) {
        return parseHasUsers(body[key]);
      }
    }
  }
  return null;
}
