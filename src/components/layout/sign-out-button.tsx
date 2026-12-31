"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { signOutAndLeave } from "@/lib/auth/pos-auth";

export function SignOutButton() {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignOut() {
    if (isPending) {
      return;
    }

    setError(null);
    setIsPending(true);

    try {
      await signOutAndLeave();
    } catch (cause) {
      console.warn("sign out failed", cause);
      setError("تعذر تسجيل الخروج. حاول مرة أخرى.");
      setIsPending(false);
    }
  }

  return (
    <div className="relative flex flex-col items-stretch">
      <button
        type="button"
        onClick={handleSignOut}
        disabled={isPending}
        aria-label={isPending ? "جارٍ الخروج..." : "تسجيل الخروج"}
        title="تسجيل الخروج"
        className="btn-ghost"
      >
        <Icon icon={LogOut} className="rtl:-scale-x-100" />
        <span className="hidden xl:inline">{isPending ? "جارٍ الخروج..." : "خروج"}</span>
      </button>
      {error ? (
        <p
          role="alert"
          className="app-overlay absolute end-0 top-full mt-2 w-60 rounded-xl border border-zinc-200/80 bg-white p-3 text-sm text-zinc-900"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
