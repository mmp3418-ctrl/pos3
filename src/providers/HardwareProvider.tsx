"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";

import { detectHardwareCapabilities } from "@/lib/hardware/capabilities";
import { reconnectAuthorizedDevices } from "@/lib/hardware/pairing";
import {
  createDefaultRegistry,
  loadHardwareRegistry,
  subscribeHardwareStorage,
} from "@/lib/hardware/storage";
import type { HardwareCapabilities, HardwareRegistry } from "@/lib/hardware/types";

type HardwareContextValue = {
  registry: HardwareRegistry;
  capabilities: HardwareCapabilities;
  refresh: () => void;
};

const HardwareContext = createContext<HardwareContextValue | null>(null);

const DEFAULT_REGISTRY = createDefaultRegistry();
const DEFAULT_CAPABILITIES: HardwareCapabilities = {
  webUsb: false,
  webBluetooth: false,
  webSerial: false,
  camera: false,
  barcodeDetector: false,
  browserPrint: false,
};

function getRegistrySnapshot(): string {
  return JSON.stringify(loadHardwareRegistry());
}

function getRegistryServerSnapshot(): string {
  return JSON.stringify(DEFAULT_REGISTRY);
}

function getCapabilitiesSnapshot(): string {
  return JSON.stringify(detectHardwareCapabilities());
}

function getCapabilitiesServerSnapshot(): string {
  return JSON.stringify(DEFAULT_CAPABILITIES);
}

export function HardwareProvider({ children }: { children: React.ReactNode }) {
  const registryJson = useSyncExternalStore(
    subscribeHardwareStorage,
    getRegistrySnapshot,
    getRegistryServerSnapshot,
  );
  const capabilitiesJson = useSyncExternalStore(
    subscribeHardwareStorage,
    getCapabilitiesSnapshot,
    getCapabilitiesServerSnapshot,
  );

  const refresh = useCallback(() => {
    window.dispatchEvent(new Event("manzuma:hardware-change"));
  }, []);

  useEffect(() => {
    void reconnectAuthorizedDevices();
  }, []);

  const value = useMemo(
    () => ({
      registry: JSON.parse(registryJson) as HardwareRegistry,
      capabilities: JSON.parse(capabilitiesJson) as HardwareCapabilities,
      refresh,
    }),
    [capabilitiesJson, refresh, registryJson],
  );

  return <HardwareContext.Provider value={value}>{children}</HardwareContext.Provider>;
}

export function useHardware(): HardwareContextValue {
  const value = useContext(HardwareContext);
  if (!value) {
    throw new Error("useHardware must be used within HardwareProvider.");
  }
  return value;
}
