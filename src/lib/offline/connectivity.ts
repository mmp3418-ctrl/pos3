import { getSupabasePublicConfig } from "@/lib/env";

export const CONNECTIVITY_EVENT = "manzuma.connectivity.changed";

export type ConnectivityState = {
  online: boolean;
  checkedAt: number;
};

const PING_TIMEOUT_MS = 4000;

let lastState: ConnectivityState = {
  online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
  checkedAt: 0,
};

function notify(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new Event(CONNECTIVITY_EVENT));
}

export function getConnectivityState(): ConnectivityState {
  return lastState;
}

export function isBrowserOffline(): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  return lastState.online === false;
}

/** Whether the database answered recently and the device has a network. */
export function isOnline(): boolean {
  return !isBrowserOffline();
}

/** Records what an ordinary request learned about the connection. */
export function reportConnectivity(online: boolean): void {
  const changed = lastState.online !== online;
  lastState = { online, checkedAt: Date.now() };
  if (changed) {
    notify();
  }
}

/** Calls `listener` whenever the connection is lost or comes back. */
export function subscribeConnectivity(listener: () => void): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  const events = [CONNECTIVITY_EVENT, "online", "offline"];
  events.forEach((name) => window.addEventListener(name, listener));
  return () => events.forEach((name) => window.removeEventListener(name, listener));
}

async function probe(): Promise<boolean> {
  const settle = (online: boolean) => {
    lastState = { online, checkedAt: Date.now() };
    notify();
    return online;
  };
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return settle(false);
  }

  const config = getSupabasePublicConfig();
  if (!config) {
    return settle(false);
  }

  const { isSchemaDetached } = await import("@/lib/supabase/disconnected");
  if (isSchemaDetached()) {
    return settle(false);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);

  try {
    const { liveTable } = await import("@/lib/pos3/schema");
    const response = await fetch(
      `${config.url}/rest/v1/${liveTable("store_settings")}?select=id&limit=1`,
      {
        method: "GET",
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${config.anonKey}`,
        },
        signal: controller.signal,
        cache: "no-store",
      },
    );
    return settle(response.status > 0 && response.status < 500);
  } catch {
    return settle(false);
  } finally {
    clearTimeout(timer);
  }
}

let probing: Promise<boolean> | null = null;

/** Asks the database directly. Checks made together share one request. */
export function pingSupabaseReachability(): Promise<boolean> {
  probing ??= probe().finally(() => {
    probing = null;
  });
  return probing;
}

/** Confirms a doubtful connection before an action the user started. */
export async function ensureOnline(): Promise<boolean> {
  return isOnline() || pingSupabaseReachability();
}
