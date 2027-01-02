"use client";

import { useEffect, useState } from "react";

import { readSyncStatus, subscribeSyncStatus } from "@/lib/syncEngine";

export function ConnectionStatus() {
  const [status, setStatus] = useState(() => readSyncStatus());

  useEffect(() => {
    const refresh = () => setStatus(readSyncStatus());
    refresh();
    return subscribeSyncStatus(refresh);
  }, []);

  return (
    <p className="text-sm text-zinc-300" aria-live="polite">
      {status.online ? "متصل" : "غير متصل"}
      {status.pending > 0 ? ` · ${status.pending}` : ""}
    </p>
  );
}
