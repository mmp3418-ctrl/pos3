"use client";

import { useState } from "react";
import { RefreshCw, WifiOff, X } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { useOfflineSync } from "@/providers/OfflineSyncProvider";

/** Tells the user the app is working from this device without blocking any screen. */
export function OfflineBanner() {
  const { online, pending, syncing, syncNow } = useOfflineSync();
  const [dismissed, setDismissed] = useState(false);
  const [checking, setChecking] = useState(false);

  if (online && dismissed) {
    setDismissed(false);
  }
  if (online || dismissed) {
    return null;
  }

  async function retry() {
    setChecking(true);
    try {
      await syncNow();
    } finally {
      setChecking(false);
    }
  }

  const busy = checking || syncing;

  return (
    <div
      role="status"
      className="no-print flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface-raised px-3 py-1.5 text-foreground sm:px-6 lg:px-8"
    >
      <Icon icon={WifiOff} size="sm" className="text-warning" />
      <p className="min-w-48 flex-1 py-1">
        <span className="font-semibold">تعمل دون إنترنت.</span> العمليات تُحفظ على هذا الجهاز وتُرسل تلقائيًا عند عودة الاتصال.
        {pending > 0 ? <span className="ms-2 font-medium tabular-nums">بالانتظار: {pending}</span> : null}
      </p>
      <div className="flex items-center gap-1">
        <button type="button" disabled={busy} onClick={() => void retry()} className="btn-ghost btn-row">
          <Icon icon={RefreshCw} size="sm" className={busy ? "animate-spin motion-reduce:animate-none" : undefined} />
          {busy ? "جارٍ التحقق..." : "إعادة الاتصال"}
        </button>
        <button type="button" aria-label="إخفاء تنبيه انقطاع الاتصال" className="btn-icon" onClick={() => setDismissed(true)}>
          <Icon icon={X} size="sm" />
        </button>
      </div>
    </div>
  );
}
