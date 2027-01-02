"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { CircleAlert, Lock, LogIn, User } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { signIn, signOut } from "@/lib/auth/pos-auth";
import { restorePosSession } from "@/lib/auth/pos-session";
import { homePathFor, normalizeUsername, type PosUser } from "@/lib/auth/pos-user";
import { loadLiveProfile } from "@/lib/data/session";
import { loadSavedSettings, loadStoreSettings } from "@/lib/data/settings";
import { isOnline } from "@/lib/offline/connectivity";
import { enabledRoutesOf } from "@/lib/settings/enabled-routes";
import { checkStoreConfigured } from "@/lib/setup/guard";
import { SETUP_PATH } from "@/lib/setup/state";
import { createClient } from "@/lib/supabase/client";
import { isSchemaDetached } from "@/lib/supabase/disconnected";
import { hydrateWithin } from "@/lib/sync/hydrate";

async function enterApp(user: PosUser) {
  const settings = (isOnline() ? await hydrateWithin(user) : null) ?? (await loadStoreSettings(createClient()));
  window.location.replace(homePathFor(user, settings.enabled_routes));
}

export function LoginForm({ isConfigured }: { isConfigured: boolean }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    if (!isConfigured) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const enterSaved = async (user: PosUser) => {
        const cached = await loadSavedSettings();
        window.location.replace(homePathFor(user, enabledRoutesOf(cached?.enabled_routes)));
      };
      const stored = await restorePosSession();
      if (cancelled || submitting.current) {
        return;
      }
      if (stored?.user.is_active && !isOnline()) {
        await enterSaved(stored.user);
        return;
      }
      if (isSchemaDetached()) {
        return;
      }
      const { configured, remote } = await checkStoreConfigured();
      if (cancelled || submitting.current) {
        return;
      }
      if (configured === false) {
        window.location.replace(SETUP_PATH);
        return;
      }
      if (!stored) {
        return;
      }
      const user = (remote ? await loadLiveProfile(createClient(), stored.user.id) : null) ?? stored.user;
      if (cancelled || submitting.current) {
        return;
      }
      if (!user.is_active) {
        await signOut();
      } else if (remote && isOnline()) {
        await enterApp(user);
      } else {
        await enterSaved(user);
      }
    })().catch((cause) => console.warn("restoring session failed", cause));
    return () => {
      cancelled = true;
    };
  }, [isConfigured]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting.current) {
      return;
    }

    setError(null);

    if (isSchemaDetached()) {
      setError("طبقة البيانات مفصولة عن القاعدة. الواجهة تعمل بهيكل فارغ حتى يُربط مخطط جديد.");
      return;
    }

    if (!isConfigured) {
      setError("الاتصال بقاعدة البيانات غير مُعدّ بعد. تواصل مع مسؤول النظام.");
      return;
    }

    if (!normalizeUsername(username) || !password) {
      setError("أدخل اسم المستخدم وكلمة المرور.");
      return;
    }

    submitting.current = true;
    setIsPending(true);

    try {
      const result = await signIn(username, password);
      if (result.ok) {
        setIsLoadingData(true);
        await enterApp(result.user);
        return;
      }
      setError(result.error);
    } catch (cause) {
      console.warn("sign in failed", cause);
      setError("تعذر الاتصال بالخادم. حاول مرة أخرى.");
    }
    submitting.current = false;
    setIsPending(false);
    setIsLoadingData(false);
  }

  return (
    <form className="space-y-5" onSubmit={handleSubmit} noValidate>
      {!isConfigured ? (
        <p
          role="status"
          className="rounded-xl bg-zinc-100 px-4 py-3 text-sm font-medium text-zinc-900"
        >
          الاتصال بقاعدة البيانات غير مُعدّ بعد. تواصل مع مسؤول النظام.
        </p>
      ) : null}

      <div className="space-y-2">
        <label
          htmlFor="username"
          className="block text-sm font-medium text-foreground"
        >
          اسم المستخدم
        </label>
        <div className="relative">
          <Icon icon={User} size="sm" className="field-icon" />
          <input
            id="username"
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            className="app-field pe-10 text-end"
            placeholder="admin"
            required
          />
        </div>
      </div>

      <div className="space-y-2">
        <label
          htmlFor="password"
          className="block text-sm font-medium text-foreground"
        >
          كلمة المرور
        </label>
        <div className="relative">
          <Icon icon={Lock} size="sm" className="field-icon" />
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            dir="ltr"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="app-field pe-10 text-end"
            required
          />
        </div>
      </div>

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm font-medium text-zinc-900">
          <Icon icon={CircleAlert} size="sm" className="mt-0.5" />
          {error}
        </p>
      ) : null}

      <button type="submit" disabled={isPending} className="btn-primary w-full active:scale-[0.98]">
        <Icon icon={LogIn} className="rtl:-scale-x-100" />
        {isLoadingData ? "جارٍ تحميل بيانات المتجر..." : isPending ? "جارٍ التحقق..." : "دخول"}
      </button>
    </form>
  );
}
