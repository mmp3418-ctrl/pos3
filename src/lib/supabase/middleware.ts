import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { POS_SESSION_COOKIE, decodePosSession } from "@/lib/auth/pos-user";
import { getSupabasePublicConfig } from "@/lib/env";
import { resolveStoreConfigured } from "@/lib/setup/access";
import { readRemoteSetupState } from "@/lib/setup/remote";
import { SETUP_COOKIE, SETUP_PATH, parseSetupFlag } from "@/lib/setup/state";
import { withLiveTables } from "@/lib/pos3/client";
import { isSchemaDetached } from "@/lib/supabase/disconnected";
import { createGuardedFetch } from "@/lib/supabase/network";
import type { Database } from "@/types/database";

const LOGIN_PATH = "/login";
const SETUP_CACHE_MS = 15_000;
const UNREACHABLE_CACHE_MS = 10_000;
let configuredUntil = 0;
let unreachableUntil = 0;

/** Only a configured store is remembered, so finishing setup takes effect at once. */
async function readConfigured(
  db: SupabaseClient<Database>,
  fresh: boolean,
  localFlag: boolean | null,
): Promise<boolean | null> {
  if (!fresh && configuredUntil > Date.now()) {
    return true;
  }
  // An outage should not delay every page by the full timeout.
  if (!fresh && unreachableUntil > Date.now()) {
    return localFlag;
  }
  const configured = resolveStoreConfigured(await readRemoteSetupState(db, 3000), localFlag);
  configuredUntil = configured === true ? Date.now() + SETUP_CACHE_MS : 0;
  unreachableUntil = configured === null ? Date.now() + UNREACHABLE_CACHE_MS : 0;
  return configured;
}

function isPublicPath(pathname: string): boolean {
  return (
    pathname === LOGIN_PATH ||
    pathname.startsWith(`${LOGIN_PATH}/`) ||
    pathname === "/sw.js" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/manifest.json" ||
    pathname.startsWith("/icons/")
  );
}

function redirectTo(request: NextRequest, pathname: string): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = "";
  return NextResponse.redirect(url);
}

export async function updateSession(request: NextRequest) {
  const config = getSupabasePublicConfig();
  const pathname = request.nextUrl.pathname;

  if (isSchemaDetached()) {
    if (pathname === SETUP_PATH) {
      return redirectTo(request, LOGIN_PATH);
    }
    return NextResponse.next();
  }

  if (!config) {
    return isPublicPath(pathname) ? NextResponse.next() : redirectTo(request, LOGIN_PATH);
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  const signedIn = decodePosSession(request.cookies.get(POS_SESSION_COOKIE)?.value)?.user.is_active === true;
  const localFlag = parseSetupFlag(request.cookies.get(SETUP_COOKIE)?.value);
  const supabase = withLiveTables(
    createClient<Database>(config.url, config.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      db: { retry: false },
      global: { fetch: createGuardedFetch("server") },
    }),
  );
  const onSetup = pathname === SETUP_PATH;
  const configured = await readConfigured(supabase, onSetup || !signedIn || localFlag !== true, localFlag);

  if (onSetup) {
    // /login validates a stored session before letting it through.
    return configured === true ? redirectTo(request, LOGIN_PATH) : NextResponse.next();
  }

  // First launch stays on setup until users exist and store settings are initialized.
  if (configured !== true) {
    return redirectTo(request, SETUP_PATH);
  }

  // /login stays reachable with a session so the page can drop a stale one.
  if (!signedIn && !isPublicPath(pathname)) {
    return redirectTo(request, LOGIN_PATH);
  }

  return NextResponse.next();
}
