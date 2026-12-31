import { signOut } from "@/lib/auth/pos-auth";
import { readPosSession } from "@/lib/auth/pos-session";
import { clearSessionCache } from "@/lib/cache/session-cache";
import { saveStoreAndAdminDualWrite } from "@/lib/dual-write-settings";
import { clearCachedShells } from "@/lib/offline-db";
import { ensureOnline } from "@/lib/offline/connectivity";
import type { SetupAccess } from "@/lib/setup/access";
import type { SetupResult } from "@/lib/setup/contract";
import { checkStoreConfigured } from "@/lib/setup/guard";
import { readRemoteConfigured } from "@/lib/setup/remote";
import type { AdminSetupValues, StoreSetupValues } from "@/lib/setup/validation";
import { createClient } from "@/lib/supabase/client";
import { validateLogoFile } from "@/lib/uploads/logo";

export async function fetchSetupStatus(): Promise<SetupAccess> {
  await ensureOnline();
  const { configured, remote, hasUsers } = await checkStoreConfigured();
  if (configured === true) {
    return "done";
  }
  if (!remote && configured !== false) {
    throw new Error("تعذر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.");
  }
  // First-time setup owns this device until the store is initialized.
  if (readPosSession()) {
    await signOut();
  }
  return hasUsers === true ? "store" : "create";
}

export async function submitSetup(
  values: StoreSetupValues,
  admin: AdminSetupValues | null,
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
      settings: {
        ...values,
        tax_enabled: values.tax_rate > 0,
        ...(logo ? {} : { logo_url: null }),
        setup_completed: true,
      },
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
