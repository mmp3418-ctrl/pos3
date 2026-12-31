import type { SyncDomain } from "@/lib/sync/domains";

type SyncListener = (domains: SyncDomain[]) => void;

const listeners = new Set<SyncListener>();

function normalizeDomains(domain: SyncDomain | SyncDomain[]): SyncDomain[] {
  const list = Array.isArray(domain) ? domain : [domain];
  return [...new Set(list)];
}

export function emitSyncEvent(domain: SyncDomain | SyncDomain[]): void {
  const domains = normalizeDomains(domain);
  for (const listener of listeners) {
    listener(domains);
  }
}

export function subscribeSync(listener: SyncListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const lateListeners = new Set<() => void>();

/** Tells open screens that fresher data arrived after they were drawn. */
export function emitLateRefresh(): void {
  for (const listener of lateListeners) {
    listener();
  }
}

export function subscribeLateRefresh(listener: () => void): () => void {
  lateListeners.add(listener);
  return () => {
    lateListeners.delete(listener);
  };
}

export function domainsOverlap(
  watched: readonly SyncDomain[],
  incoming: readonly SyncDomain[],
): boolean {
  if (watched.includes("all") || incoming.includes("all")) {
    return true;
  }

  return watched.some((domain) => incoming.includes(domain));
}
