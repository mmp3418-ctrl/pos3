"use client";

import { FormEvent, useEffect, useId, useRef, useState } from "react";

import { updatePassword } from "@/lib/auth";

type ChangePasswordDialogProps = {
  username: string;
  onClose: () => void;
};

export function ChangePasswordDialog({ username, onClose }: ChangePasswordDialogProps) {
  const titleId = useId();
  const firstField = useRef<HTMLInputElement>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    firstField.current?.focus();
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pending]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }
    setPending(true);
    setError(null);
    const result = await updatePassword(username, currentPassword, nextPassword, confirmPassword);
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSuccess(true);
    window.setTimeout(onClose, 700);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-4 sm:items-center">
      <button type="button" className="absolute inset-0 cursor-default" aria-label="إغلاق" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative w-full max-w-md rounded-2xl border border-line bg-card p-6 shadow-sm"
      >
        <h2 id={titleId} className="text-lg font-semibold text-ink">
          تغيير كلمة المرور
        </h2>
        <form className="mt-5 grid gap-4" onSubmit={handleSubmit} noValidate>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">كلمة المرور الحالية</span>
            <input
              ref={firstField}
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              className="min-h-11 rounded-xl border border-line bg-white px-3 text-ink"
            />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">كلمة المرور الجديدة</span>
            <input
              type="password"
              autoComplete="new-password"
              value={nextPassword}
              onChange={(event) => setNextPassword(event.target.value)}
              className="min-h-11 rounded-xl border border-line bg-white px-3 text-ink"
            />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">تأكيد كلمة المرور الجديدة</span>
            <input
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              className="min-h-11 rounded-xl border border-line bg-white px-3 text-ink"
            />
          </label>
          {error ? (
            <p role="alert" className="text-sm font-medium text-ink">
              {error}
            </p>
          ) : null}
          {success ? (
            <p role="status" className="text-sm font-medium text-ink">
              تم تحديث كلمة المرور.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={pending}
              className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {pending ? "جارٍ الحفظ..." : "حفظ كلمة المرور"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={onClose}
              className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium text-ink disabled:opacity-60"
            >
              إلغاء
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
