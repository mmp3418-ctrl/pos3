import { readPosSession, updatePosSessionUser } from "@/lib/auth/pos-session";
import { parsePosUser } from "@/lib/auth/pos-user";
import type { AppDb } from "@/lib/data/db";
import { listPosUsers, type StoreUserRow } from "@/lib/data/pos-users";
import { kvGet, persistOfflinePosUsers, readOfflinePosUsers } from "@/lib/offline-db";

// Where earlier versions kept the list.
const IDB_KEY = "module.pos_users";

type UsersResult = Awaited<ReturnType<typeof listPosUsers>>;

let issued = 0;
let mirrored = 0;
let latest: Promise<UsersResult> | null = null;

async function fetchAndMirror(db: AppDb, ticket: number): Promise<UsersResult> {
  const owner = readPosSession()?.user.id;
  const result = await listPosUsers(db);
  if (!result.ok || !owner || ticket < mirrored || readPosSession()?.user.id !== owner) {
    return result;
  }
  mirrored = ticket;
  const self = parsePosUser(result.users.find((user) => user.id === owner));
  if (self?.is_active) {
    await updatePosSessionUser(self);
    if (!(await persistOfflinePosUsers(result.users))) {
      console.warn("users could not be mirrored to IndexedDB");
    }
  }
  return result;
}

/** Fetches the users from the database. An overtaken request resolves with the newer answer. */
export async function syncPosUsers(db: AppDb): Promise<UsersResult> {
  issued += 1;
  const ticket = issued;
  latest = fetchAndMirror(db, ticket);
  const result = await latest;
  return ticket < mirrored ? latest : result;
}

/** The last mirrored list, for display while the database is unreachable. */
export async function readMirroredPosUsers(): Promise<StoreUserRow[]> {
  const mirroredUsers = await readOfflinePosUsers<StoreUserRow>();
  const stored = mirroredUsers.length > 0 ? mirroredUsers : await kvGet<unknown>(IDB_KEY);
  if (!Array.isArray(stored)) {
    return [];
  }
  return stored.flatMap((row: Partial<StoreUserRow>) => {
    const user = parsePosUser(row);
    return user ? [{ ...user, last_login_at: row.last_login_at ?? null }] : [];
  });
}
