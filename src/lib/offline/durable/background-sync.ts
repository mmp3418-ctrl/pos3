import { isCloudSyncEnabled } from "@/config/productionFlags";
import { POS_SESSION_HEADER } from "@/lib/auth/pos-user";
import { getSupabasePublicConfig } from "@/lib/env";
import { instanceScoped, isInstanceWorker } from "@/lib/instance";
import { kvSet } from "@/lib/offline-db";

// public/sw.js reads these names.
const SYNC_TAG = instanceScoped("manzuma-flush");
const PERIODIC_TAG = instanceScoped("manzuma-flush-periodic");
const PERIODIC_MS = 60 * 60_000;
const CONFIG_KEY = "durable.background";

type SyncRegistration = ServiceWorkerRegistration & {
  sync?: { register: (tag: string) => Promise<void> };
  periodicSync?: { register: (tag: string, options: { minInterval: number }) => Promise<void>; getTags: () => Promise<string[]> };
};

let configured = false;
let periodicTried = false;

async function registration(): Promise<SyncRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  const found = await navigator.serviceWorker.getRegistration();
  return found && isInstanceWorker(found.active) ? found : null;
}

/** Lets the service worker send queued operations while no page is open. Holds public values only. */
async function configure(): Promise<void> {
  const config = getSupabasePublicConfig();
  if (!configured && config) {
    configured = await kvSet(CONFIG_KEY, { url: config.url, key: config.anonKey, header: POS_SESSION_HEADER });
  }
}

/** Asks the browser to wake the service worker once the connection returns. */
export async function scheduleBackgroundSync(): Promise<void> {
  if (!isCloudSyncEnabled()) {
    return;
  }
  try {
    const found = await registration();
    if (!found?.sync) {
      return;
    }
    await configure();
    await found.sync.register(SYNC_TAG);
  } catch (error) {
    console.warn("background sync unavailable", error);
  }
}

/** Granted only to installed apps in some browsers. */
export async function schedulePeriodicSync(): Promise<void> {
  if (!isCloudSyncEnabled() || periodicTried) {
    return;
  }
  try {
    const found = await registration();
    if (!found?.periodicSync) {
      return;
    }
    periodicTried = true;
    const status = await navigator.permissions.query({ name: "periodic-background-sync" as PermissionName });
    if (status.state !== "granted") {
      return;
    }
    await configure();
    if (!(await found.periodicSync.getTags()).includes(PERIODIC_TAG)) {
      await found.periodicSync.register(PERIODIC_TAG, { minInterval: PERIODIC_MS });
    }
  } catch (error) {
    console.warn("periodic sync unavailable", error);
  }
}

/** Runs `flush` when the service worker asks; `flush` resolves true when nothing is left to retry. */
export function onBackgroundSync(flush: () => Promise<boolean>): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return () => undefined;
  }
  const listener = (event: MessageEvent) => {
    if (event.data?.type !== "FLUSH_QUEUE" || !isInstanceWorker(event.source as ServiceWorker | null)) {
      return;
    }
    const port = event.ports[0];
    port?.postMessage({ accepted: true });
    flush()
      .then((done) => port?.postMessage({ done }))
      .catch((error: unknown) => {
        console.warn("background flush failed", error);
        port?.postMessage({ done: false });
      });
  };
  navigator.serviceWorker.addEventListener("message", listener);
  navigator.serviceWorker.startMessages?.();
  return () => navigator.serviceWorker.removeEventListener("message", listener);
}
