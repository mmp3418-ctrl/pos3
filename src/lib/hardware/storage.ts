import {
  HARDWARE_ROLES,
  type HardwareRegistry,
  type HardwareRole,
  type HardwareRoleConfig,
} from "@/lib/hardware/types";
import { instanceScoped } from "@/lib/instance";

export const HARDWARE_STORAGE_KEY = instanceScoped("manzuma.hardware.v1");
export const HARDWARE_LOG_KEY = instanceScoped("manzuma.hardware.log.v1");
export const HARDWARE_CHANGE_EVENT = "manzuma:hardware-change";

export const DEFAULT_ROLE_CONFIG: HardwareRoleConfig = {
  transport: "browser",
  device: null,
};

export function createDefaultRegistry(): HardwareRegistry {
  return {
    thermal_80mm: { ...DEFAULT_ROLE_CONFIG },
    label_printer: { ...DEFAULT_ROLE_CONFIG },
    large_a4: { ...DEFAULT_ROLE_CONFIG },
    cash_drawer: { ...DEFAULT_ROLE_CONFIG, transport: "usb" },
    barcode_scanner: { ...DEFAULT_ROLE_CONFIG, transport: "usb" },
  };
}

function canUseStorage(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function notifyHardwareChange(): void {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new Event(HARDWARE_CHANGE_EVENT));
}

export function loadHardwareRegistry(): HardwareRegistry {
  const fallback = createDefaultRegistry();
  if (!canUseStorage()) {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(HARDWARE_STORAGE_KEY);
    if (!raw) {
      return fallback;
    }

    const parsed = JSON.parse(raw) as Partial<HardwareRegistry>;
    const next = createDefaultRegistry();
    for (const role of HARDWARE_ROLES) {
      const entry = parsed[role];
      if (entry?.transport) {
        next[role] = {
          transport: entry.transport,
          device: entry.device ?? null,
        };
      }
    }
    return next;
  } catch {
    return fallback;
  }
}

export function saveHardwareRegistry(registry: HardwareRegistry): void {
  if (!canUseStorage()) {
    return;
  }

  window.localStorage.setItem(HARDWARE_STORAGE_KEY, JSON.stringify(registry));
  notifyHardwareChange();
}

export function updateHardwareRole(
  role: HardwareRole,
  config: HardwareRoleConfig,
): HardwareRegistry {
  const registry = loadHardwareRegistry();
  registry[role] = config;
  saveHardwareRegistry(registry);
  return registry;
}

export function forgetHardwareRole(role: HardwareRole): HardwareRegistry {
  return updateHardwareRole(role, {
    transport: createDefaultRegistry()[role].transport,
    device: null,
  });
}

export function appendHardwareLog(message: string): void {
  if (!canUseStorage()) {
    return;
  }

  try {
    const current = JSON.parse(window.localStorage.getItem(HARDWARE_LOG_KEY) ?? "[]") as Array<{
      at: string;
      message: string;
    }>;
    current.unshift({ at: new Date().toISOString(), message });
    window.localStorage.setItem(HARDWARE_LOG_KEY, JSON.stringify(current.slice(0, 40)));
  } catch {
    window.localStorage.setItem(
      HARDWARE_LOG_KEY,
      JSON.stringify([{ at: new Date().toISOString(), message }]),
    );
  }

  notifyHardwareChange();
}

export function loadHardwareLog(): Array<{ at: string; message: string }> {
  if (!canUseStorage()) {
    return [];
  }

  try {
    return JSON.parse(window.localStorage.getItem(HARDWARE_LOG_KEY) ?? "[]") as Array<{
      at: string;
      message: string;
    }>;
  } catch {
    return [];
  }
}

export function subscribeHardwareStorage(onStoreChange: () => void): () => void {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(HARDWARE_CHANGE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(HARDWARE_CHANGE_EVENT, onStoreChange);
  };
}
