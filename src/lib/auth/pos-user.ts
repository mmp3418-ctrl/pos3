import { instanceCookie } from "@/lib/instance";
import { canonicalPath } from "@/lib/navigation/routes";
import {
  TOGGLEABLE_ROUTES,
  firstEnabledHomePath,
  isPathEnabled,
  type EnabledRoutes,
} from "@/lib/settings/enabled-routes";
import type { UserRole } from "@/types/database";

export const PERMISSION_KEYS = [
  "pos",
  "products",
  "sales",
  "customers",
  "expenses",
  "settings",
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];
export type PosPermissions = Record<PermissionKey, boolean>;

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  pos: "نقطة البيع",
  products: "المنتجات",
  sales: "المبيعات",
  customers: "العملاء",
  expenses: "المصروفات",
  settings: "الإعدادات",
};

/** Matches the defaults create_pos_user applies when no permissions are sent. */
export const DEFAULT_CASHIER_PERMISSIONS: PosPermissions = {
  pos: true,
  products: true,
  sales: true,
  customers: true,
  expenses: true,
  settings: false,
};

export const ADMIN_PERMISSIONS: PosPermissions = {
  pos: true,
  products: true,
  sales: true,
  customers: true,
  expenses: true,
  settings: true,
};

export type PosUser = {
  id: string;
  username: string;
  full_name: string | null;
  role: UserRole;
  is_active: boolean;
  permissions: PosPermissions;
};

export type PosSession = {
  user: PosUser;
  /** Issued only when migration 019 is installed. */
  token: string | null;
  signed_in_at: string;
};

export const POS_SESSION_COOKIE = instanceCookie("manzuma_pos");
export const POS_SESSION_HEADER = "x-pos-session";

export const MIN_USERNAME_LENGTH = 2;
export const MAX_USERNAME_LENGTH = 32;
export const MIN_PASSWORD_LENGTH = 4;
export const MAX_PASSWORD_LENGTH = 72;
export const MAX_FULL_NAME_LENGTH = 80;

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export type SessionVerdict = { status: "active"; user: PosUser } | { status: "revoked" } | { status: "unknown" };

/**
 * What a successful user list says about the signed-in account. Databases
 * answer an expired or revoked token with a placeholder or an empty list.
 */
export function judgeSession(users: readonly PosUser[], userId: string): SessionVerdict {
  const found = parsePosUser(users.find((user) => user.id === userId && user.username));
  if (found) {
    return found.is_active ? { status: "active", user: found } : { status: "revoked" };
  }
  return users.length > 0 ? { status: "revoked" } : { status: "unknown" };
}

/** Accepts a map of flags, a list of granted keys, or either as JSON text. */
function permissionFlags(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      return permissionFlags(JSON.parse(value) as unknown);
    } catch {
      return {};
    }
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? {} : Object.fromEntries(PERMISSION_KEYS.map((key) => [key, value.includes(key)]));
  }
  return asRecord(value) ?? {};
}

export function normalizePermissions(value: unknown, role: UserRole): PosPermissions {
  if (role === "admin") {
    return { ...ADMIN_PERMISSIONS };
  }
  const source = permissionFlags(value);
  return Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      typeof source[key] === "boolean" ? source[key] : DEFAULT_CASHIER_PERMISSIONS[key],
    ]),
  ) as PosPermissions;
}

export function parsePosUser(value: unknown): PosUser | null {
  const row = asRecord(value);
  if (!row || typeof row.id !== "string" || !row.id || typeof row.username !== "string") {
    return null;
  }
  const role: UserRole = row.role === "admin" ? "admin" : "cashier";
  return {
    id: row.id,
    username: row.username,
    full_name: typeof row.full_name === "string" && row.full_name.trim() ? row.full_name : null,
    role,
    is_active: row.is_active !== false,
    permissions: normalizePermissions(row.permissions, role),
  };
}

export function parsePosSession(value: unknown): PosSession | null {
  const record = asRecord(value);
  const user = parsePosUser(record?.user);
  if (!record || !user) {
    return null;
  }
  return {
    user,
    token: typeof record.token === "string" && /^[A-Za-z0-9_-]{16,256}$/.test(record.token)
      ? record.token
      : null,
    signed_in_at: typeof record.signed_in_at === "string" ? record.signed_in_at : "",
  };
}

export function decodePosSession(raw: string | undefined | null): PosSession | null {
  if (!raw) {
    return null;
  }
  try {
    return parsePosSession(JSON.parse(raw.startsWith("{") ? raw : decodeURIComponent(raw)));
  } catch {
    return null;
  }
}

export function normalizeUsername(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function cleanFullName(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/[\u0000-\u001F\u007F]/g, " ").trim() : "";
}

export function validateUsername(raw: unknown): string | null {
  const username = normalizeUsername(raw);
  if (!username) {
    return "أدخل اسم المستخدم.";
  }
  if (username.includes("@")) {
    return "أدخل اسم مستخدم فقط، دون بريد إلكتروني.";
  }
  if (username.length < MIN_USERNAME_LENGTH || username.length > MAX_USERNAME_LENGTH) {
    return `اسم المستخدم يجب أن يكون بين ${MIN_USERNAME_LENGTH} و${MAX_USERNAME_LENGTH} حرفًا.`;
  }
  if (!/^[\p{L}\p{M}\p{N}._-]+$/u.test(username)) {
    return "استخدم حروفًا وأرقامًا دون مسافات. يُسمح بالنقطة والشرطة.";
  }
  return null;
}

export function validatePassword(password: unknown): string | null {
  const value = typeof password === "string" ? password : "";
  if (value.length < MIN_PASSWORD_LENGTH) {
    return `كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} خانات.`;
  }
  if (value.length > MAX_PASSWORD_LENGTH) {
    return `كلمة المرور يجب ألا تتجاوز ${MAX_PASSWORD_LENGTH} خانة.`;
  }
  return null;
}

export function validateFullName(raw: unknown): string | null {
  const name = cleanFullName(raw);
  if (name.length < 2) {
    return "أدخل الاسم الكامل (حرفان على الأقل).";
  }
  if (name.length > MAX_FULL_NAME_LENGTH) {
    return `الاسم يجب ألا يتجاوز ${MAX_FULL_NAME_LENGTH} حرفًا.`;
  }
  return null;
}

export const PASSWORD_HINT = `${MIN_PASSWORD_LENGTH} خانات على الأقل.`;

type AccessSubject = { role: UserRole; permissions?: PosPermissions };

const ADMIN_ONLY_ROUTES = ["/purchases", "/reports"];

function isWithin(pathname: string, route: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`);
}

export function canAccessPath(subject: AccessSubject, requested: string): boolean {
  if (subject.role === "admin") {
    return true;
  }
  const pathname = canonicalPath(requested);
  if (ADMIN_ONLY_ROUTES.some((route) => isWithin(pathname, route))) {
    return false;
  }
  const key = PERMISSION_KEYS.find((candidate) => isWithin(pathname, `/${candidate}`));
  return key ? normalizePermissions(subject.permissions, subject.role)[key] : true;
}

export function homePathFor(subject: AccessSubject, routes: EnabledRoutes): string {
  const preferred = firstEnabledHomePath(subject.role, routes);
  if (canAccessPath(subject, preferred)) {
    return preferred;
  }
  return (
    [...TOGGLEABLE_ROUTES, "/settings"].find(
      (route) => isPathEnabled(route, routes) && canAccessPath(subject, route),
    ) ?? "/"
  );
}
