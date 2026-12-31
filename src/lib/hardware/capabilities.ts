import type { HardwareCapabilities, HardwareTransport } from "@/lib/hardware/types";

type HardwareNavigator = Navigator & {
  usb?: unknown;
  bluetooth?: unknown;
  serial?: unknown;
};

export function detectHardwareCapabilities(): HardwareCapabilities {
  if (typeof navigator === "undefined") {
    return {
      webUsb: false,
      webBluetooth: false,
      webSerial: false,
      camera: false,
      barcodeDetector: false,
      browserPrint: false,
    };
  }

  const hardwareNavigator = navigator as HardwareNavigator;

  return {
    webUsb: Boolean(hardwareNavigator.usb),
    webBluetooth: Boolean(hardwareNavigator.bluetooth),
    webSerial: Boolean(hardwareNavigator.serial),
    camera: Boolean(navigator.mediaDevices?.getUserMedia),
    barcodeDetector: typeof window !== "undefined" && "BarcodeDetector" in window,
    browserPrint: typeof window !== "undefined" && typeof window.print === "function",
  };
}

export function isTransportAvailable(
  transport: HardwareTransport,
  capabilities = detectHardwareCapabilities(),
): boolean {
  switch (transport) {
    case "usb":
      return capabilities.webUsb;
    case "bluetooth":
      return capabilities.webBluetooth;
    case "serial":
      return capabilities.webSerial;
    case "browser":
      return capabilities.browserPrint;
    default:
      return false;
  }
}

export function capabilityBadges(capabilities = detectHardwareCapabilities()) {
  return [
    { id: "webusb", label: "منفذ مباشر", available: capabilities.webUsb },
    { id: "webbluetooth", label: "بلوتوث", available: capabilities.webBluetooth },
    { id: "webserial", label: "منفذ تسلسلي", available: capabilities.webSerial },
    { id: "camera", label: "الكاميرا", available: capabilities.camera },
    { id: "print", label: "طباعة المتصفح", available: capabilities.browserPrint },
  ];
}
