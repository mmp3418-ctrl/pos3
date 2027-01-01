"use client";

import { useEffect, useState } from "react";
import { HardDrive, ShieldCheck } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import {
  persistenceHint,
  persistenceLabel,
  readPersistence,
  requestPersistentStorage,
  subscribePersistence,
  type PersistenceState,
} from "@/lib/offline/durable/persistence";
import { cn } from "@/lib/utils";

/** Whether the browser promised to keep this device's data. */
export function StoragePersistence({ detailed = false }: { detailed?: boolean }) {
  const [state, setState] = useState<PersistenceState | null>(null);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () => {
      readPersistence()
        .then((next) => active && setState(next))
        .catch((error: unknown) => console.warn("storage state unavailable", error));
    };
    load();
    const stop = subscribePersistence(load);
    return () => {
      active = false;
      stop();
    };
  }, []);

  async function ask() {
    if (busy) return;
    setBusy(true);
    setDenied(false);
    try {
      const next = await requestPersistentStorage(true);
      setState(next);
      setDenied(!next.persisted);
    } finally {
      setBusy(false);
    }
  }

  if (!state) {
    return <p className="min-h-10 text-sm text-zinc-600">جارٍ فحص حماية التخزين...</p>;
  }

  return (
    <div className="flex min-h-10 flex-wrap items-start justify-between gap-3 text-sm">
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
        <Icon icon={state.persisted ? ShieldCheck : HardDrive} className={cn("mt-0.5", state.persisted ? "text-success" : "text-warning")} />
        <div className="min-w-0 space-y-1">
          <p className="font-medium text-zinc-900">{persistenceLabel(state)}</p>
          <p className="tabular-nums text-zinc-600">الحالة: {state.status}</p>
          {detailed || !state.persisted ? <p className="leading-6 text-zinc-600">{persistenceHint(state)}</p> : null}
          {denied && !state.persisted ? <p role="status" className="font-medium text-zinc-900">لم يمنح المتصفح الحماية الآن.</p> : null}
        </div>
      </div>
      {detailed && state.supported && !state.persisted ? (
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void ask()}>
          {busy ? "جارٍ الطلب..." : "طلب الحماية"}
        </button>
      ) : null}
    </div>
  );
}
