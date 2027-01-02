"use client";

import { useState } from "react";

import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { CAFE_ADDRESS, CAFE_NAME } from "@/lib/cafe";

export function DashboardShell({
  username,
  onLogout,
}: {
  username: string;
  onLogout: () => void;
}) {
  const [passwordOpen, setPasswordOpen] = useState(false);

  return (
    <div className="flex min-h-dvh bg-frame text-sm text-zinc-100">
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 bg-frame-raised px-5 py-4">
          <div>
            <p className="text-base font-semibold text-white">{CAFE_NAME}</p>
            <p className="mt-0.5 text-zinc-300">{CAFE_ADDRESS}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="px-2 text-zinc-200">
              المستخدم: <span className="font-medium text-white">{username}</span>
            </p>
            <button
              type="button"
              onClick={() => setPasswordOpen(true)}
              className="min-h-11 rounded-xl border border-white/15 px-3 font-medium text-white hover:bg-white/5"
            >
              تغيير كلمة المرور
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-11 rounded-xl bg-white px-3 font-semibold text-ink"
            >
              تسجيل الخروج
            </button>
          </div>
        </header>
        <main className="min-h-0 flex-1 rounded-t-3xl bg-canvas p-5 text-ink sm:p-8">
          <article className="mx-auto max-w-3xl rounded-2xl border border-line bg-card p-8">
            <h1 className="text-xl font-semibold">النظام جاهز للبناء</h1>
            <p className="mt-2 max-w-prose text-muted">
              مساحة العمل فارغة الآن. يمكن إضافة الوحدات التشغيلية لاحقًا دون تغيير هيكل الدخول أو الإطار العام.
            </p>
          </article>
        </main>
      </div>
      {passwordOpen ? (
        <ChangePasswordDialog username={username} onClose={() => setPasswordOpen(false)} />
      ) : null}
    </div>
  );
}
