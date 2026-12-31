"use client";

import { FormEvent, useEffect, useState, useSyncExternalStore } from "react";
import { Lock } from "lucide-react";

import { Icon } from "@/components/ui/Icon";

import { hasUnlock, unlockOffline } from "@/lib/auth/offline-unlock";
import { signIn } from "@/lib/auth/pos-auth";
import { isOnline } from "@/lib/offline/connectivity";
import {
  loadSessionLockMinutes,
  SESSION_LOCK_EVENT,
} from "@/lib/settings/session-lock";
import { emitSyncEvent } from "@/lib/sync/bus";
import { hydrateWithin } from "@/lib/sync/hydrate";

function subscribeLockMinutes(onStoreChange: () => void) {
  window.addEventListener(SESSION_LOCK_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(SESSION_LOCK_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

const UNLOCK_ERRORS = {
  wrong: "كلمة المرور غير صحيحة.",
  blocked: "محاولات كثيرة. انتظر دقيقة ثم أعد المحاولة.",
  unavailable: "فتح القفل دون إنترنت غير مهيأ بعد. اتصل بالإنترنت وأدخل كلمة المرور.",
};

export function SessionLockOverlay({ userId, username }: { userId: string; username: string }) {
  const minutes = useSyncExternalStore(
    subscribeLockMinutes,
    loadSessionLockMinutes,
    () => 0,
  );
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (locked && minutes <= 0) {
    setLocked(false);
  }

  useEffect(() => {
    if (minutes <= 0) {
      return;
    }

    let active = true;
    async function lock() {
      // A lock nobody can open offline would stop the store.
      if (isOnline() || (await hasUnlock(userId))) {
        if (active) {
          setLocked(true);
        }
      } else if (active) {
        bump();
      }
    }
    let timer = window.setTimeout(() => void lock(), minutes * 60_000);

    function bump() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void lock(), minutes * 60_000);
    }

    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, [minutes, userId]);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    if (!password) {
      setError("أدخل كلمة المرور.");
      return;
    }

    setPending(true);
    setError(null);
    try {
      const result = isOnline() ? await signIn(username, password) : null;
      if (result?.ok) {
        void hydrateWithin(result.user).then(() => emitSyncEvent("all"));
      } else if (result && !result.unreachable) {
        setError(result.error);
        return;
      } else {
        const outcome = await unlockOffline(userId, password);
        if (outcome !== "ok") {
          setError(UNLOCK_ERRORS[outcome]);
          return;
        }
      }
      setPassword("");
      setLocked(false);
    } catch (cause) {
      console.warn("unlock failed", cause instanceof Error ? cause.name : "unknown");
      setError("تعذر التحقق من كلمة المرور. أعد المحاولة.");
    } finally {
      setPending(false);
    }
  }

  if (!locked) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-background/95 p-4 backdrop-blur-md">
      <form className="app-card app-overlay w-full max-w-sm space-y-5 p-8" onSubmit={unlock} noValidate>
        <div>
          <h2 className="flex items-center gap-2.5 text-base font-semibold">
            <Icon icon={Lock} />
            الشاشة مقفلة
          </h2>
          <p className="mt-1.5 text-sm text-zinc-500">أدخل كلمة المرور للمتابعة.</p>
        </div>
        <label className="block space-y-2 text-sm">
          <span className="font-medium">كلمة المرور</span>
          <input
            type="password"
            value={password}
            autoComplete="current-password"
            onChange={(event) => setPassword(event.target.value)}
            className="app-field"
          />
        </label>
        {error ? (
          <p role="alert" className="text-sm font-medium text-foreground">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={pending}
          className="btn-primary w-full"
        >
          {pending ? "جارٍ التحقق..." : "فتح القفل"}
        </button>
      </form>
    </div>
  );
}
