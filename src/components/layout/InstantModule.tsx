"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RotateCw } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { idbGet } from "@/lib/cache/idb";
import {
  readModuleCache,
  subscribeSessionCache,
  writeModuleCache,
} from "@/lib/cache/session-cache";
import type { AppDb } from "@/lib/data/db";
import { ensureOnline, isOnline, subscribeConnectivity } from "@/lib/offline/connectivity";
import { savedReader } from "@/lib/offline/reader";
import { createClient } from "@/lib/supabase/client";

type InstantModuleProps<T> = {
  cacheKey: string;
  title: string;
  load: (db: AppDb) => Promise<T>;
  children: (data: T) => React.ReactNode;
  hideHeader?: boolean;
};

function describe(cause: unknown): string {
  if (!isOnline()) {
    return "بيانات هذه الصفحة غير محفوظة على الجهاز بعد. ستُحمَّل تلقائيًا عند عودة الاتصال.";
  }
  const message = cause instanceof Error ? cause.message : "";
  return /[\u0600-\u06FF]/.test(message) ? message : "تعذر تحميل الصفحة. أعد المحاولة.";
}

export function InstantModule<T>({
  cacheKey,
  title,
  load,
  children,
  hideHeader = false,
}: InstantModuleProps<T>) {
  const loadRef = useRef(load);
  const getCached = useCallback(() => readModuleCache<T>(cacheKey), [cacheKey]);
  const cached = useSyncExternalStore(subscribeSessionCache, getCached, () => null);
  const [fresh, setFresh] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const data = fresh ?? cached;

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    let loaded = false;

    const show = (next: T) => {
      writeModuleCache(cacheKey, next);
      setFresh(next);
      setError(null);
    };

    // The copy on this device is drawn first, whatever the network is doing.
    const local = (async (): Promise<T | null> => {
      try {
        const reader = await savedReader();
        if (reader) {
          return await loadRef.current(reader);
        }
      } catch (cause) {
        console.warn("local page data unavailable", cause instanceof Error ? cause.message : "unknown");
      }
      return readModuleCache<T>(cacheKey) ?? (await idbGet<T>(`module.${cacheKey}`));
    })();

    void local.then((saved) => {
      if (!cancelled && !loaded && saved != null) {
        show(saved);
      }
    });

    void (async () => {
      try {
        if (attempt > 0) {
          await ensureOnline();
        }
        const next = await loadRef.current(createClient());
        if (!cancelled) {
          loaded = true;
          show(next);
        }
      } catch (cause) {
        const saved = await local;
        if (cancelled) {
          return;
        }
        console.warn("loading page data failed", cause instanceof Error ? cause.message : "unknown");
        if (saved != null) {
          show(saved);
        } else {
          setError(describe(cause));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [attempt, cacheKey]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((count) => count + 1);
  }, []);

  useEffect(() => {
    if (!error) {
      return;
    }
    return subscribeConnectivity(() => {
      if (isOnline()) {
        retry();
      }
    });
  }, [error, retry]);

  if (data) {
    return children(data);
  }

  return (
    <section className="space-y-4">
      {hideHeader ? null : <PageHeader title={title} />}
      {error ? (
        <div role="alert" className="app-empty flex flex-col items-center gap-4">
          <p className="text-sm font-medium text-foreground">{error}</p>
          <button type="button" className="btn-secondary" onClick={retry}>
            <Icon icon={RotateCw} />
            إعادة المحاولة
          </button>
        </div>
      ) : (
        <p role="status" className="app-empty text-muted">
          جارٍ تحميل البيانات...
        </p>
      )}
    </section>
  );
}
