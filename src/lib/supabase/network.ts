import { isOnline, pingSupabaseReachability, reportConnectivity, subscribeConnectivity } from "@/lib/offline/connectivity";

export const READ_TIMEOUT_MS = 6000;
// Cutting a write short leaves its outcome unknown, so writes get longer.
export const WRITE_TIMEOUT_MS = 12_000;
const SYNC_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 30_000;
const LONG_WRITE_TIMEOUT_MS = 65_000;
const SERVER_TIMEOUT_MS = 5000;

const READ_FUNCTIONS = /\/rpc\/(list_pos_users|has_pos_users|get_setup_status|get_public_store_branding)(\?|$)/;
const LONG_FUNCTIONS = /\/rpc\/reset_system(\?|$)/;
const NO_BODY = [101, 204, 205, 304];

export type FetchPolicy = "app" | "sync" | "server";

export function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

export function isReadRequest(url: string, method: string): boolean {
  const verb = method.toUpperCase();
  return verb === "GET" || verb === "HEAD" || READ_FUNCTIONS.test(url);
}

export function timeoutFor(policy: FetchPolicy, url: string, method: string): number {
  if (policy === "server") {
    return SERVER_TIMEOUT_MS;
  }
  if (LONG_FUNCTIONS.test(url)) {
    return LONG_WRITE_TIMEOUT_MS;
  }
  if (url.includes("/storage/v1/")) {
    return UPLOAD_TIMEOUT_MS;
  }
  if (policy === "sync") {
    return SYNC_TIMEOUT_MS;
  }
  return isReadRequest(url, method) ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS;
}

// Named like the browser's own failures, which callers already recognize.
function failure(name: "AbortError" | "TimeoutError", message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

const offlineFailure = () => failure("AbortError", "offline: request not sent");

/** Reads in flight, released as soon as the connection is known to be down. */
const pendingReads = new Set<() => void>();
let watching = false;

function watchConnection(): void {
  if (watching) {
    return;
  }
  watching = true;
  subscribeConnectivity(() => {
    if (!isOnline()) {
      [...pendingReads].forEach((release) => release());
    }
  });
}

/** Buffers the body so the deadline also covers a response that stalls midway. */
async function buffered(response: Response, method: string): Promise<Response> {
  if (method.toUpperCase() === "HEAD" || NO_BODY.includes(response.status) || response.status < 200 || response.status > 599 || !response.body) {
    return response;
  }
  const body = await response.arrayBuffer();
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/**
 * Wraps fetch with a deadline. In the browser, requests fail at once while
 * offline and what they learn updates the connection state. Sync writes are
 * left to the queue, which decides itself whether sending is safe.
 */
export function createGuardedFetch(policy: FetchPolicy, send: typeof fetch = (input, init) => fetch(input, init)): typeof fetch {
  return async (input, init) => {
    const url = requestUrl(input);
    const method = init?.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET");
    const read = isReadRequest(url, method);
    const tracked = policy !== "server" && typeof window !== "undefined";
    const gated = tracked && (policy === "app" || read);

    if (gated) {
      watchConnection();
      if (!isOnline()) {
        throw offlineFailure();
      }
    }

    const controller = new AbortController();
    const outer = init?.signal ?? null;
    let reason: unknown = null;
    let stop: (cause: unknown) => void = () => undefined;
    const stopped = new Promise<never>((_, reject) => {
      stop = (cause) => {
        if (reason === null) {
          reason = cause;
          reject(cause);
          controller.abort(cause);
        }
      };
    });
    stopped.catch(() => undefined);

    const onOuterAbort = () => stop(outer?.reason ?? failure("AbortError", "request aborted"));
    const release = () => stop(failure("AbortError", "offline: request cancelled"));
    const timer = setTimeout(() => stop(failure("TimeoutError", "request timeout")), timeoutFor(policy, url, method));
    if (outer?.aborted) {
      onOuterAbort();
    } else {
      outer?.addEventListener("abort", onOuterAbort, { once: true });
    }
    if (gated && read) {
      pendingReads.add(release);
    }

    try {
      if (reason !== null) {
        throw reason;
      }
      const response = await Promise.race([
        send(input, { ...init, signal: controller.signal }).then((answer) => buffered(answer, method)),
        stopped,
      ]);
      if (tracked && response.status > 0 && response.status < 500) {
        reportConnectivity(true);
      } else if (tracked && response.status >= 502 && response.status <= 504) {
        void pingSupabaseReachability();
      }
      return response;
    } catch (cause) {
      if (tracked && reason === null) {
        reportConnectivity(false);
      } else if (tracked && (cause as { name?: string } | null)?.name === "TimeoutError") {
        // One slow query does not mean the connection is gone.
        void pingSupabaseReachability();
      }
      throw cause;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onOuterAbort);
      pendingReads.delete(release);
    }
  };
}

/** Resolves with `fallback` when `work` fails or takes longer than `ms`. */
export async function withinTime<T, F>(work: PromiseLike<T>, ms: number, fallback: F): Promise<T | F> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(work).catch((cause: unknown) => {
        console.warn("request failed", cause instanceof Error ? cause.message : "unknown");
        return fallback;
      }),
      new Promise<F>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
