import { upsertLocalCredential } from "@/lib/auth";
import { normalizeUsername } from "@/lib/auth-rules";
import { DEFAULT_USERNAME } from "@/lib/cafe";
import { readList, writeJson } from "@/lib/json-store";
import {
  allPermissions,
  defaultPermissions,
  normalizePermissions,
  type CafeRole,
  type PagePermissions,
} from "@/lib/pages";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { mergeByKey, pickRemoteOrCache } from "@/lib/sync-logic";
import { enqueueOp, pendingOf } from "@/lib/syncEngine";

export const USERS_KEY = "cafe7070.users";
export const USERS_CHANGED_EVENT = "cafe7070-users-changed";

export type CafeUser = {
  id: string;
  username: string;
  full_name: string;
  role: CafeRole;
  active: boolean;
  permissions: PagePermissions;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function mapRole(value: unknown): CafeRole {
  return value === "cashier" || value === "staff" ? value : "admin";
}

export function mapUser(row: unknown): CafeUser | null {
  const data = asRecord(row);
  if (!data) {
    return null;
  }
  const username = normalizeUsername(String(data.username ?? ""));
  if (!username) {
    return null;
  }
  const role = mapRole(data.role);
  return {
    id: String(data.id ?? username),
    username,
    full_name: String(data.full_name ?? data.name ?? username).trim() || username,
    role,
    active: data.active !== false,
    permissions: normalizePermissions(data.permissions, defaultPermissions(role)),
  };
}

export function readUsers(): CafeUser[] {
  return readList(USERS_KEY).map(mapUser).filter((user): user is CafeUser => Boolean(user));
}

function writeUsers(users: CafeUser[]): CafeUser[] {
  writeJson(USERS_KEY, users);
  emitEvent(USERS_CHANGED_EVENT);
  return users;
}

export function permissionsFor(username: string): PagePermissions {
  const user = readUsers().find((entry) => entry.username === normalizeUsername(username));
  if (user) {
    return user.active ? user.permissions : allPermissions(false);
  }
  return normalizeUsername(username) === DEFAULT_USERNAME ? allPermissions(true) : defaultPermissions("cashier");
}

export async function ensureLocalUsers(): Promise<void> {
  const users = readUsers();
  if (users.some((user) => user.username === DEFAULT_USERNAME)) {
    return;
  }
  writeUsers([
    {
      id: DEFAULT_USERNAME,
      username: DEFAULT_USERNAME,
      full_name: "مدير النظام",
      role: "admin",
      active: true,
      permissions: allPermissions(true),
    },
    ...users,
  ]);
}

export async function sendUser(
  payload: { user: CafeUser; password?: string },
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  const { user, password } = payload;
  return callRpc("cafe_upsert_user", [
    {
      p_id: user.id,
      p_username: user.username,
      p_full_name: user.full_name,
      p_role: user.role,
      p_active: user.active,
      p_permissions: user.permissions,
      p_password: password || "",
      p_op_key: meta?.op_key,
      p_device_id: meta?.device_id,
    },
    { p_payload: { ...user, password: password || undefined, op_key: meta?.op_key, device_id: meta?.device_id } },
  ]);
}

export async function fetchUsers(): Promise<CafeUser[]> {
  const cached = readUsers();
  const result = await fetchTable("cafe_users");
  const remote = pickRemoteOrCache(result, cached, mapUser);
  const pending = pendingOf("user_upsert")
    .map((item) => mapUser(asRecord(item.payload)?.user ?? item.payload))
    .filter((user): user is CafeUser => Boolean(user));
  const merged = mergeByKey(remote, pending, (user) => user.id);
  return writeUsers(merged.length ? merged : cached);
}

export async function saveUser(
  input: {
    id?: string;
    username: string;
    full_name: string;
    role: CafeRole;
    active: boolean;
    permissions: PagePermissions;
    password?: string;
  },
): Promise<{ ok: true; users: CafeUser[] } | { ok: false; error: string }> {
  const username = normalizeUsername(input.username);
  if (!username) {
    return { ok: false, error: "اسم المستخدم مطلوب." };
  }
  const current = readUsers();
  const existing = input.id ? current.find((user) => user.id === input.id) : current.find((user) => user.username === username);
  if (!input.id && existing) {
    return { ok: false, error: "اسم المستخدم مستخدم مسبقاً." };
  }
  if (existing && existing.username !== username && current.some((user) => user.username === username)) {
    return { ok: false, error: "اسم المستخدم مستخدم مسبقاً." };
  }
  const user: CafeUser = {
    id: input.id?.trim() || crypto.randomUUID(),
    username,
    full_name: input.full_name.trim() || username,
    role: input.role,
    active: input.active,
    permissions: normalizePermissions(input.permissions, defaultPermissions(input.role)),
  };
  const next = writeUsers(
    current.some((row) => row.id === user.id)
      ? current.map((row) => (row.id === user.id ? user : row))
      : [...current, user],
  );
  if (input.password) {
    await upsertLocalCredential(username, input.password);
  }
  enqueueOp({
    type: "user_upsert",
    payload: { user, password: input.password || undefined },
    op_key: crypto.randomUUID(),
    entity_id: user.id,
  });
  return { ok: true, users: next };
}

export function subscribeUsers(onChange: () => void): () => void {
  return subscribeEvent(USERS_CHANGED_EVENT, onChange);
}
