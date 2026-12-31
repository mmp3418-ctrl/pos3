import { Suspense } from "react";
import { connection } from "next/server";
import { Store } from "lucide-react";

import { FirstRunReset } from "@/components/setup/FirstRunReset";
import { Icon } from "@/components/ui/Icon";
import { LoginForm } from "@/app/(auth)/login/login-form";
import {
  loadPublicStoreBranding,
  type PublicStoreBranding,
} from "@/lib/data/branding";
import { getSupabasePublicConfig } from "@/lib/env";
import { createPublicClient } from "@/lib/supabase/public";

const FALLBACK_BRANDING: PublicStoreBranding = {
  store_name: "منظومة المتجر",
  logo_url: null,
};

function LoginBrandMark({ branding }: { branding: PublicStoreBranding }) {
  return (
    <div className="flex items-center gap-3">
      {branding.logo_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={branding.logo_url}
          alt={branding.store_name}
          width={40}
          height={40}
          className="size-10 rounded-xl object-contain"
        />
      ) : (
        <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Icon icon={Store} />
        </span>
      )}
      <p className="text-sm font-semibold text-zinc-900">{branding.store_name}</p>
    </div>
  );
}

async function LoginBrand() {
  if (!getSupabasePublicConfig()) {
    return <LoginBrandMark branding={FALLBACK_BRANDING} />;
  }

  // The store name is read per request, so a rename shows up without a rebuild.
  await connection();
  const branding = await loadPublicStoreBranding(createPublicClient());
  return <LoginBrandMark branding={branding} />;
}

export default function LoginPage() {
  const isConfigured = Boolean(getSupabasePublicConfig());

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <section className="app-card w-full max-w-md p-6 sm:p-10">
        <Suspense fallback={<LoginBrandMark branding={FALLBACK_BRANDING} />}>
          <LoginBrand />
        </Suspense>
        <h1 className="mt-8 text-2xl font-semibold tracking-tight text-zinc-900">تسجيل الدخول</h1>
        <p className="mt-1.5 text-sm text-zinc-500">أدخل اسم المستخدم وكلمة المرور للمتابعة.</p>
        <div className="mt-8">
          <LoginForm isConfigured={isConfigured} />
          <FirstRunReset />
        </div>
      </section>
    </main>
  );
}
