"use client";

import { FormEvent, useState } from "react";

import { CAFE_ADDRESS, CAFE_NAME, DEFAULT_USERNAME } from "@/lib/cafe";
import { login } from "@/lib/auth";

export function LoginScreen({ onLoggedIn }: { onLoggedIn: (username: string) => void }) {
  const [username, setUsername] = useState(DEFAULT_USERNAME);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }
    setPending(true);
    setError(null);
    const result = await login(username, password);
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onLoggedIn(result.username);
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-frame px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-zinc-200/70 bg-card p-8 shadow-sm">
        <p className="text-sm font-medium text-muted">{CAFE_ADDRESS}</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">{CAFE_NAME}</h1>
        <p className="mt-2 text-sm text-muted">أدخل اسم المستخدم وكلمة المرور للمتابعة.</p>
        <form className="mt-8 grid gap-4" onSubmit={handleSubmit} noValidate>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">اسم المستخدم</span>
            <input
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="min-h-11 rounded-xl border border-line bg-white px-3 text-ink"
            />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">كلمة المرور</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="min-h-11 rounded-xl border border-line bg-white px-3 text-ink"
            />
          </label>
          {error ? (
            <p role="alert" className="text-sm font-medium text-ink">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={pending}
            className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60"
          >
            {pending ? "جارٍ الدخول..." : "دخول"}
          </button>
        </form>
      </section>
    </main>
  );
}
