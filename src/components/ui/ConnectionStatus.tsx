"use client";

import { CloudUpload, Wifi, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { readSyncStatus, subscribeSyncStatus } from "@/lib/syncEngine";

export function ConnectionStatus() {
  const [status, setStatus] = useState(() => readSyncStatus());

  useEffect(() => {
    const refresh = () => setStatus(readSyncStatus());
    refresh();
    return subscribeSyncStatus(refresh);
  }, []);

  return (
    <p className="inline-flex items-center gap-2 text-sm tabular-nums text-zinc-300" aria-live="polite">
      <Icon icon={!status.online ? WifiOff : status.pending > 0 ? CloudUpload : Wifi} />
      {status.online ? "متصل" : "غير متصل"}
      {status.pending > 0 ? ` · ${status.pending}` : ""}
    </p>
  );
}
