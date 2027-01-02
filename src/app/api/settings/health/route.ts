import { NextResponse } from "next/server";

import {
  LOGIN_RPC_NAMES,
  formatLoginDiagnostic,
  isMissingLoginFunction,
  isSchemaCacheReloading,
} from "@/lib/auth/login-rpc";
import { getAuthenticatedProfile } from "@/lib/auth/session";
import { getSupabasePublicConfig } from "@/lib/env";
import { fetchSettingsRow } from "@/lib/settings/canonical-row";
import { isSchemaDetached } from "@/lib/supabase/disconnected";
import { createClient } from "@/lib/supabase/server";
import { callPosRpc } from "@/lib/supabasePosClient";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function GET() {
  const profile = await getAuthenticatedProfile();
  if (!profile) {
    return NextResponse.json({ error: "يجب تسجيل الدخول." }, { status: 401 });
  }

  if (!profile.is_active) {
    return NextResponse.json({ error: "الحساب غير مصرح له." }, { status: 403 });
  }

  const publicConfig = getSupabasePublicConfig();
  let bucketReady = false;
  let bucketMessage = "تعذر التحقق من تخزين الشعار.";
  let databaseReachable = false;
  let latencyMs: number | null = null;
  let dataAccessReady = false;
  let setupReady = false;
  let snapshotsReady = false;
  let loginReady = false;
  let loginRpc: string | null = null;
  let loginDiagnostic: string | null = null;

  if (publicConfig && !isSchemaDetached()) {
    try {
      const supabase = await createClient();
      const started = Date.now();
      const [listed, settings, setup, snapshots, users] = await Promise.all([
        supabase.storage.from("store-assets").list("", { limit: 1 }),
        fetchSettingsRow(supabase, "id", { signal: AbortSignal.timeout(5000) }).then((result) => {
            latencyMs = Date.now() - started;
            return result;
          }),
        callPosRpc(supabase as unknown as SupabaseClient, "get_setup_status"),
        supabase.from("document_store_snapshots").select("document_key").limit(1),
        supabase.from("pos_users" as never).select("id").limit(1),
      ]);
      databaseReachable = !settings.error;
      dataAccessReady = settings.data !== null;
      setupReady = !setup.error || !(users.error && users.error.code === "PGRST205");
      snapshotsReady = !snapshots.error;

      for (const name of LOGIN_RPC_NAMES) {
        const probe = await callPosRpc(supabase as unknown as SupabaseClient, name, { p_username: "health_probe", p_password: "health_probe" });
        if (!probe.error || (!isMissingLoginFunction(probe.error) && !isSchemaCacheReloading(probe.error))) {
          loginReady = true;
          loginRpc = name;
          loginDiagnostic =
            probe.error && process.env.NODE_ENV !== "production" ? formatLoginDiagnostic(probe.error) : null;
          break;
        }
        loginDiagnostic = process.env.NODE_ENV !== "production" ? formatLoginDiagnostic(probe.error) : null;
      }
      if (listed.error) {
        bucketMessage = "تخزين الشعار غير جاهز.";
      } else {
        bucketReady = true;
        bucketMessage = "تخزين الشعار جاهز.";
      }
    } catch (error) {
      console.warn("health check failed", error instanceof Error ? error.name : "unknown");
      bucketMessage = "تعذر الاتصال بتخزين الشعار.";
    }
  }

  return NextResponse.json(
    {
      supabaseReady: Boolean(publicConfig),
      dataAccessReady,
      bucketReady,
      bucketMessage,
      databaseReachable,
      latencyMs,
      setupReady,
      snapshotsReady,
      loginReady,
      loginRpc,
      loginDiagnostic,
      environment: process.env.NODE_ENV === "production" ? "production" : "development",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
