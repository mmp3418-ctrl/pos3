"use client";

import { useEffect, useState } from "react";

import { DashboardShell } from "@/components/DashboardShell";
import { LoginScreen } from "@/components/LoginScreen";
import { ensureLocalAdmin, logout, readSession } from "@/lib/auth";
import { ensureLocalUsers } from "@/lib/users";

export function CafeApp() {
  const [username, setUsername] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void ensureLocalAdmin()
      .then(() => ensureLocalUsers())
      .then(() => {
        setUsername(readSession()?.username ?? null);
        setReady(true);
      });
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-frame text-sm text-zinc-300">
        جارٍ التجهيز...
      </div>
    );
  }

  if (!username) {
    return <LoginScreen onLoggedIn={setUsername} />;
  }

  return (
    <DashboardShell
      username={username}
      onLogout={() => {
        logout();
        setUsername(null);
      }}
    />
  );
}
