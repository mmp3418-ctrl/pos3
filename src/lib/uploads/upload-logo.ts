import { readPosSession } from "@/lib/auth/pos-session";
import type { AppDb } from "@/lib/data/db";
import { validateLogoFile } from "@/lib/uploads/logo";
import { callPosRpc } from "@/lib/supabasePosClient";
import type { SupabaseClient } from "@supabase/supabase-js";

const LOGO_BUCKET = "store-assets";

async function resolveLogoPath(db: AppDb, extension: string): Promise<string> {
  // Storage cannot see the session header, so migration 019 issues a one-time path.
  if (readPosSession()?.token) {
    const { data, error } = await callPosRpc(db as unknown as SupabaseClient, "create_pos_logo_ticket", { p_extension: extension });
    if (!error && typeof data === "string" && data) {
      return data;
    }
    console.warn("logo upload ticket unavailable", error?.code ?? "empty");
  }
  return `logo/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${extension}`;
}

/** Uploads the logo to the store-assets bucket and returns its public URL. */
export async function uploadStoreLogo(
  db: AppDb,
  file: File,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const check = await validateLogoFile(file);
  if (!check.ok) {
    return check;
  }

  const bucket = db.storage.from(LOGO_BUCKET);
  const path = await resolveLogoPath(db, check.extension);
  const { error } = await bucket.upload(path, file, {
    cacheControl: "3600",
    contentType: check.mime,
    upsert: false,
  });
  if (error) {
    console.warn("logo upload failed", error.message);
    return {
      ok: false,
      error: /bucket not found/i.test(error.message)
        ? "مساحة تخزين الشعار غير مهيأة في قاعدة البيانات."
        : "تعذر رفع الشعار. تحقق من الاتصال ثم أعد المحاولة.",
    };
  }
  return { ok: true, url: bucket.getPublicUrl(path).data.publicUrl };
}
