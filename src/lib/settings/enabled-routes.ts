import { instanceScoped } from "@/lib/instance";
import { canonicalPath } from "@/lib/navigation/routes";

export const TOGGLEABLE_ROUTES = [
  "/",
  "/pos",
  "/products",
  "/sales",
  "/customers",
  "/expenses",
  "/purchases",
  "/reports",
] as const;

export type ToggleableRoute = (typeof TOGGLEABLE_ROUTES)[number];

export type EnabledRoutes = Record<ToggleableRoute, boolean>;

export const ENABLED_ROUTES_STORAGE_KEY = instanceScoped("manzuma.enabled-routes.v1");
export const ENABLED_ROUTES_OVERRIDE_KEY = instanceScoped("manzuma.enabled-routes.override.v1");
export const ENABLED_ROUTES_EVENT = "manzuma.enabled-routes.changed";

export const ROUTE_LABELS: Record<ToggleableRoute, string> = {
  "/": "لوحة التحكم",
  "/pos": "نقطة البيع",
  "/products": "المنتجات والمخزون",
  "/sales": "المبيعات والمرتجعات",
  "/customers": "العملاء والديون",
  "/expenses": "المصروفات والورديات",
  "/purchases": "المشتريات",
  "/reports": "التقارير",
};

export const DEFAULT_ENABLED_ROUTES: EnabledRoutes = {
  "/": true,
  "/pos": true,
  "/products": true,
  "/sales": true,
  "/customers": true,
  "/expenses": true,
  "/purchases": true,
  "/reports": true,
};

export function parseEnabledRoutes(value: unknown): EnabledRoutes | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const source = value as Record<string, unknown>;
  const next = { ...DEFAULT_ENABLED_ROUTES };

  for (const route of TOGGLEABLE_ROUTES) {
    if (typeof source[route] === "boolean") {
      next[route] = source[route];
    }
  }

  return next;
}

export function loadLocalEnabledRoutes(): EnabledRoutes | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(ENABLED_ROUTES_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    return parseEnabledRoutes(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveLocalEnabledRoutes(
  routes: EnabledRoutes,
  pendingServerSync = false,
): void {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(ENABLED_ROUTES_STORAGE_KEY, JSON.stringify(routes));
  if (pendingServerSync) {
    window.localStorage.setItem(ENABLED_ROUTES_OVERRIDE_KEY, "1");
  } else {
    window.localStorage.removeItem(ENABLED_ROUTES_OVERRIDE_KEY);
  }
  window.dispatchEvent(new Event(ENABLED_ROUTES_EVENT));
}

export function resolveEnabledRoutes(dbValue: unknown): EnabledRoutes {
  const fromDb = parseEnabledRoutes(dbValue);
  if (fromDb) {
    return fromDb;
  }

  return loadLocalEnabledRoutes() ?? DEFAULT_ENABLED_ROUTES;
}

export function enabledRoutesOf(
  routes: EnabledRoutes | undefined,
): EnabledRoutes {
  return routes ?? DEFAULT_ENABLED_ROUTES;
}

export function matchToggleableRoute(requested: string): ToggleableRoute | null {
  const pathname = canonicalPath(requested);
  if (pathname === "/") {
    return "/";
  }

  for (const route of TOGGLEABLE_ROUTES) {
    if (route === "/") {
      continue;
    }
    if (pathname === route || pathname.startsWith(`${route}/`)) {
      return route;
    }
  }

  return null;
}

export function isPathEnabled(pathname: string, routes: EnabledRoutes): boolean {
  if (
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/hardware" ||
    pathname === "/devices"
  ) {
    return true;
  }

  const matched = matchToggleableRoute(pathname);
  if (!matched) {
    return true;
  }

  return routes[matched] !== false;
}

export function firstEnabledHomePath(
  role: "admin" | "cashier",
  routes: EnabledRoutes,
): string {
  const preferred = role === "cashier" ? "/pos" : "/";
  if (routes[preferred] !== false) {
    return preferred;
  }

  for (const route of TOGGLEABLE_ROUTES) {
    if (routes[route] !== false) {
      return route;
    }
  }

  return "/settings";
}
