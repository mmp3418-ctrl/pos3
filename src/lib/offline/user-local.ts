import type { AppDb } from "@/lib/data/db";
import { createPosUser, updatePosUser, type StoreUserRow } from "@/lib/data/pos-users";
import { persistOfflinePosUsers, readOfflinePosUsers } from "@/lib/offline-db";
import { isOnline } from "@/lib/offline/connectivity";
import { newId } from "@/lib/offline/durable/id";
import { kickOutboxFlush } from "@/lib/offline/kick-flush";
import { markExtraOutbox, putExtraOutbox, readOutbox } from "@/lib/offline/outbox-extra";
import { normalizePermissions, type PosPermissions } from "@/lib/auth/pos-user";
import type { UserRole } from "@/types/database";

type CreateInput = {
  username: string;
  password: string;
  fullName: string;
  role: UserRole;
  permissions: PosPermissions | null;
};

type UpdateInput = Parameters<typeof updatePosUser>[1];

async function rememberUsers(mutator: (users: StoreUserRow[]) => StoreUserRow[]): Promise<void> {
  const current = await readOfflinePosUsers<StoreUserRow>();
  await persistOfflinePosUsers(mutator(current));
}

/** Saves the user on this device first, then tries the database without blocking the form when offline. */
export async function createPosUserLocalFirst(
  db: AppDb,
  input: CreateInput,
): Promise<{ ok: true; id: string; pending?: boolean } | { ok: false; error: string }> {
  const id = newId();
  const key = `user-create:${input.username}`;
  await rememberUsers((users) => [
    ...users.filter((user) => user.username !== input.username),
    {
      id,
      username: input.username,
      full_name: input.fullName,
      role: input.role,
      permissions: normalizePermissions(input.permissions, input.role),
      is_active: true,
      last_login_at: null,
    },
  ]);
  await putExtraOutbox({
    id: key,
    entity: "pos_users",
    op: "user_create",
    payload: { ...input, id },
    idempotency_key: key,
  });
  kickOutboxFlush();
  if (!isOnline()) {
    return { ok: true, id, pending: true };
  }
  const result = await createPosUser(db, input);
  if (!result.ok) {
    const pending = result.unreachable === true || /تعذر الاتصال|الشبكة/.test(result.error);
    await markExtraOutbox(key, pending ? "pending" : "failed", result.error);
    return pending ? { ok: true, id, pending: true } : result;
  }
  await markExtraOutbox(key, "synced");
  return result;
}

export async function updatePosUserLocalFirst(
  db: AppDb,
  input: UpdateInput,
): Promise<{ ok: true; pending?: boolean } | { ok: false; error: string }> {
  const key = `user-update:${input.userId}:${Date.now()}`;
  await rememberUsers((users) =>
    users.map((user) =>
      user.id === input.userId
        ? {
            ...user,
            full_name: input.fullName ?? user.full_name,
            role: input.role ?? user.role,
            is_active: input.isActive ?? user.is_active,
            permissions: input.permissions ?? user.permissions,
          }
        : user,
    ),
  );
  await putExtraOutbox({
    id: key,
    entity: "pos_users",
    op: "user_update",
    payload: { ...input },
    idempotency_key: key,
  });
  kickOutboxFlush();
  if (!isOnline()) {
    return { ok: true, pending: true };
  }
  const result = await updatePosUser(db, input);
  if (!result.ok) {
    const pending = result.unreachable === true || /تعذر الاتصال|الشبكة/.test(result.error);
    await markExtraOutbox(key, pending ? "pending" : "failed", result.error);
    return pending ? { ok: true, pending: true } : result;
  }
  await markExtraOutbox(key, "synced");
  return result;
}

/** Sends user mutations that were stored while the device was offline. */
export async function flushUserOutbox(db: AppDb): Promise<void> {
  if (!isOnline()) {
    return;
  }
  const rows = (await readOutbox()).filter((row) => row.entity === "pos_users" && (row.status === "pending" || row.status === "failed"));
  for (const row of rows) {
    await markExtraOutbox(row.id, "syncing");
    if (row.op === "user_create") {
      const payload = row.payload as CreateInput & { id?: string };
      const result = await createPosUser(db, payload);
      const pending = !result.ok && (result.unreachable === true || /تعذر الاتصال|الشبكة/.test(result.error));
      await markExtraOutbox(row.id, result.ok ? "synced" : pending ? "pending" : "failed", result.ok ? null : result.error);
      continue;
    }
    if (row.op === "user_update") {
      const result = await updatePosUser(db, row.payload as UpdateInput);
      const pending = !result.ok && (result.unreachable === true || /تعذر الاتصال|الشبكة/.test(result.error));
      await markExtraOutbox(row.id, result.ok ? "synced" : pending ? "pending" : "failed", result.ok ? null : result.error);
    }
  }
}
