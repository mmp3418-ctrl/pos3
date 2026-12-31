import { ENABLE_DESTRUCTIVE_ADMIN } from "@/config/productionFlags";
import { signOut } from "@/lib/auth/pos-auth";
import { readPosSession } from "@/lib/auth/pos-session";
import { clearSessionCache, wipeSessionCache } from "@/lib/cache/session-cache";
import { isMissingFunction } from "@/lib/data/pos-users";
import { saveStoreAndAdminDualWrite } from "@/lib/dual-write-settings";
import { clearInstanceStorage, isInstanceScoped } from "@/lib/instance";
import { clearCachedShells, clearOfflineDb } from "@/lib/offline-db";
import { ensureOnline } from "@/lib/offline/connectivity";
import type { SetupAccess } from "@/lib/setup/access";
import type { ResetResponse, SetupResult } from "@/lib/setup/contract";
import { checkStoreConfigured } from "@/lib/setup/guard";
import { readRemoteConfigured } from "@/lib/setup/remote";
import { SETUP_PATH, markLocalSetupFlag } from "@/lib/setup/state";
import {
  RESET_CONFIRMATION,
  isResetConfirmed,
  type AdminSetupValues,
  type StoreSetupValues,
} from "@/lib/setup/validation";
import { createClient } from "@/lib/supabase/client";
import { validateLogoFile } from "@/lib/uploads/logo";

export async function fetchSetupStatus(): Promise<SetupAccess> {
  await ensureOnline();
  const { configured, remote } = await checkStoreConfigured();
  if (configured === true) {
    return "done";
  }
  if (!remote) {
    throw new Error("تعذر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.");
  }
  // The store has no users, so any session left on this device is void.
  if (readPosSession()) {
    await signOut();
  }
  return "create";
}

export async function submitSetup(
  values: StoreSetupValues,
  admin: AdminSetupValues,
  logo: File | null,
): Promise<SetupResult> {
  try {
    // Another device may have finished setup while this form was open.
    if ((await ensureOnline()) && (await readRemoteConfigured(createClient())) === true) {
      return { ok: false, error: "تم إعداد المنظومة من جهاز آخر.", step: "done" };
    }

    if (logo) {
      const check = await validateLogoFile(logo);
      if (!check.ok) {
        return { ok: false, error: check.error, step: "logo" };
      }
    }

    clearSessionCache();
    await clearCachedShells();
    const saved = await saveStoreAndAdminDualWrite({
      settings: { ...values, ...(logo ? {} : { logo_url: null }), setup_completed: true },
      adminUser: admin,
      logoFile: logo,
    });
    return saved.status === "failed" ? { ok: false, error: saved.error, step: null } : { ok: true, saved };
  } catch (cause) {
    console.warn("setup submit failed", cause);
    return {
      ok: false,
      error: cause instanceof Error && /[\u0600-\u06FF]/.test(cause.message) ? cause.message : "تعذر إكمال الإعداد. أعد المحاولة.",
      step: null,
    };
  }
}

export async function requestSystemReset(
  confirmation: string,
  keepProfiles: boolean,
): Promise<ResetResponse> {
  if (!isResetConfirmed(confirmation)) {
    return { ok: false, error: `اكتب «${RESET_CONFIRMATION}» للتأكيد.` };
  }
  if (!ENABLE_DESTRUCTIVE_ADMIN) {
    return { ok: false, error: "تصفير المنظومة غير متاح في هذا النشر." };
  }
  if (readPosSession()?.user.role !== "admin") {
    return { ok: false, error: "هذه العملية متاحة للمدير فقط." };
  }

  if (!(await ensureOnline())) {
    return { ok: false, error: "تصفير المنظومة يحتاج اتصالًا بالإنترنت." };
  }
  const { error } = await createClient()
    .rpc("reset_system", { p_confirmation: RESET_CONFIRMATION, p_keep_profiles: keepProfiles })
    .abortSignal(AbortSignal.timeout(60_000));
  if (!error) {
    return { ok: true };
  }
  if (isMissingFunction(error)) {
    return {
      ok: false,
      error: "دالة التصفير غير مثبتة في قاعدة البيانات. نفّذ الترحيل 018.",
      code: "migration_missing",
    };
  }
  if (!error.code) {
    throw new Error("reset request interrupted");
  }
  console.warn("reset_system failed", error.code);
  return { ok: false, error: "تعذر تصفير قاعدة البيانات ولم يُحذف أي شيء." };
}

export async function clearDeviceDataAndRestart(needsSetup: boolean): Promise<void> {
  await signOut();
  wipeSessionCache();
  await clearOfflineDb();
  clearInstanceStorage(window.localStorage);
  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(keys.filter(isInstanceScoped).map((key) => caches.delete(key)));
  }
  markLocalSetupFlag(!needsSetup);
  window.location.replace(needsSetup ? SETUP_PATH : "/login");
}
