import { NextResponse } from "next/server";

import { getAuthenticatedProfile } from "@/lib/auth/session";
import { getSupabasePublicConfig } from "@/lib/env";
import { fetchSettingsRow } from "@/lib/settings/canonical-row";
import { createClient } from "@/lib/supabase/server";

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

  if (publicConfig) {
    try {
      const supabase = await createClient();
      const started = Date.now();
      const [listed, settings, setup, snapshots] = await Promise.all([
        supabase.storage.from("store-assets").list("", { limit: 1 }),
        fetchSettingsRow(supabase, "id", { signal: AbortSignal.timeout(5000) }).then((result) => {
            latencyMs = Date.now() - started;
            return result;
          }),
        supabase.rpc("get_setup_status"),
        supabase.from("document_store_snapshots").select("document_key").limit(1),
      ]);
      databaseReachable = !settings.error;
      dataAccessReady = settings.data !== null;
      setupReady = !setup.error;
      snapshotsReady = !snapshots.error;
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
      environment: process.env.NODE_ENV === "production" ? "production" : "development",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
