import { resolveAppHref } from "@/lib/navigation/routes";

const NAVIGATE_EVENT = "manzuma.navigate";

/**
 * Moves between dashboard pages inside the loaded app. Nothing is requested
 * from the server, so navigation works the same with or without a connection.
 */
export function navigate(href: string, options?: { replace?: boolean }): void {
  const target = resolveAppHref(href);
  if (!target) {
    window.location.assign(href);
    return;
  }
  const next = `${target.pathname}${target.search}`;
  const moved = target.pathname !== window.location.pathname;
  if (next !== `${window.location.pathname}${window.location.search}`) {
    if (options?.replace) {
      window.history.replaceState(null, "", next);
    } else {
      window.history.pushState(null, "", next);
    }
  }
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  if (moved) {
    window.scrollTo(0, 0);
  }
}

export function subscribeLocation(listener: () => void): () => void {
  window.addEventListener(NAVIGATE_EVENT, listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener(NAVIGATE_EVENT, listener);
    window.removeEventListener("popstate", listener);
  };
}

export function readLocation(): string {
  return `${window.location.pathname}${window.location.search}`;
}
