import { isSchemaDetached } from "@/lib/supabase/disconnected";

let timer: ReturnType<typeof setTimeout> | null = null;

/** Flushes the local outbox in the background without blocking the calling mutation. */
export function kickOutboxFlush(): void {
  if (typeof window === "undefined" || isSchemaDetached()) {
    return;
  }
  if (timer) {
    clearTimeout(timer);
  }
  timer = setTimeout(() => {
    timer = null;
    void import("@/lib/offline/reconnect-sync")
      .then(({ flushEverything }) => flushEverything({ force: true }))
      .catch((error: unknown) => console.warn("outbox flush failed", error));
  }, 100);
}
