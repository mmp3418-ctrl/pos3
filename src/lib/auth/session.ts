import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { POS_SESSION_COOKIE, decodePosSession, homePathFor, judgeSession, type PosUser } from "@/lib/auth/pos-user";
import { listPosUsers } from "@/lib/data/pos-users";
import { loadStoreSettings } from "@/lib/data/settings";
import { createClient } from "@/lib/supabase/server";
import type { Shift, StoreSettings, UserRole } from "@/types/database";

export type SessionProfile = Pick<PosUser, "id" | "full_name" | "role" | "is_active">;

export type StoreBranding = Pick<
  StoreSettings,
  "store_name" | "logo_url" | "currency_code"
>;

export type DashboardSession = {
  profile: SessionProfile;
  store: StoreBranding;
  activeShift: Pick<Shift, "id" | "opened_at" | "status"> | null;
};

/** Confirms the session against the database, falling back to it when unreachable. */
export async function getAuthenticatedProfile(): Promise<PosUser | null> {
  const cookieStore = await cookies();
  const session = decodePosSession(cookieStore.get(POS_SESSION_COOKIE)?.value);
  if (!session) {
    return null;
  }

  try {
    const result = await listPosUsers(await createClient());
    if (!result.ok) {
      return session.user;
    }
    const verdict = judgeSession(result.users, session.user.id);
    return verdict.status === "active" ? verdict.user : verdict.status === "revoked" ? null : session.user;
  } catch (cause) {
    console.warn("session check unavailable", cause instanceof Error ? cause.name : "unknown");
    return session.user;
  }
}

export async function requireRole(allowed: UserRole[]): Promise<PosUser> {
  const profile = await getAuthenticatedProfile();

  if (!profile?.is_active) {
    redirect("/login");
  }

  if (!allowed.includes(profile.role)) {
    const settings = await loadStoreSettings(await createClient());
    redirect(homePathFor(profile, settings.enabled_routes));
  }

  return profile;
}
