import { isTransportAvailable } from "@/lib/hardware/capabilities";
import { appendHardwareLog, loadHardwareRegistry, updateHardwareRole } from "@/lib/hardware/storage";
import type {
  BluetoothDeviceLike,
  HardwareActionResult,
  HardwareDeviceMeta,
  HardwareRole,
  HardwareTransport,
  SerialPortLike,
  UsbDeviceLike,
} from "@/lib/hardware/types";

type HardwareNavigator = Navigator & {
  usb?: {
    requestDevice: (options: {
      filters: Array<{ vendorId?: number; productId?: number; classCode?: number }>;
    }) => Promise<UsbDeviceLike>;
    getDevices?: () => Promise<UsbDeviceLike[]>;
  };
  bluetooth?: {
    requestDevice: (options: {
      acceptAllDevices: boolean;
      optionalServices?: string[];
    }) => Promise<BluetoothDeviceLike>;
  };
  serial?: {
    requestPort: () => Promise<SerialPortLike>;
    getPorts?: () => Promise<SerialPortLike[]>;
  };
};

const connectedUsb = new Map<HardwareRole, UsbDeviceLike>();
const connectedBluetooth = new Map<HardwareRole, BluetoothDeviceLike>();
const connectedSerial = new Map<HardwareRole, SerialPortLike>();

function nowIso() {
  return new Date().toISOString();
}

function usbMeta(device: UsbDeviceLike, transport: HardwareTransport): HardwareDeviceMeta {
  return {
    id: `${device.vendorId}:${device.productId}`,
    name: device.productName || "جهاز USB",
    transport,
    vendorId: device.vendorId,
    productId: device.productId,
    lastSeenAt: nowIso(),
  };
}

export function getConnectedUsb(role: HardwareRole): UsbDeviceLike | undefined {
  return connectedUsb.get(role);
}

export function getConnectedBluetooth(role: HardwareRole): BluetoothDeviceLike | undefined {
  return connectedBluetooth.get(role);
}

export function getConnectedSerial(role: HardwareRole): SerialPortLike | undefined {
  return connectedSerial.get(role);
}

export async function pairHardwareRole(
  role: HardwareRole,
  transport: HardwareTransport,
): Promise<HardwareActionResult> {
  if (transport === "browser") {
    updateHardwareRole(role, { transport, device: null });
    return { ok: true, message: "تم اعتماد المسار الاحتياطي عبر المتصفح." };
  }

  if (!isTransportAvailable(transport)) {
    return {
      ok: false,
      message: "هذا النقل غير مدعوم في المتصفح الحالي. استخدم المسار الاحتياطي.",
      usedFallback: true,
    };
  }

  const hardwareNavigator = navigator as HardwareNavigator;

  try {
    if (transport === "usb" && hardwareNavigator.usb) {
      const device = await hardwareNavigator.usb.requestDevice({ filters: [{}] });
      connectedUsb.set(role, device);
      const meta = usbMeta(device, transport);
      updateHardwareRole(role, { transport, device: meta });
      return { ok: true, message: `تم ربط ${meta.name}.` };
    }

    if (transport === "bluetooth" && hardwareNavigator.bluetooth) {
      const device = await hardwareNavigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ["000018f0-0000-1000-8000-00805f9b34fb"],
      });
      connectedBluetooth.set(role, device);
      const meta: HardwareDeviceMeta = {
        id: device.id,
        name: device.name || "جهاز بلوتوث",
        transport,
        lastSeenAt: nowIso(),
      };
      updateHardwareRole(role, { transport, device: meta });
      return { ok: true, message: `تم ربط ${meta.name}.` };
    }

    if (transport === "serial" && hardwareNavigator.serial) {
      const port = await hardwareNavigator.serial.requestPort();
      connectedSerial.set(role, port);
      const info = port.getInfo?.();
      const meta: HardwareDeviceMeta = {
        id: `${info?.usbVendorId ?? "serial"}:${info?.usbProductId ?? "port"}`,
        name: "منفذ تسلسلي",
        transport,
        vendorId: info?.usbVendorId,
        productId: info?.usbProductId,
        lastSeenAt: nowIso(),
      };
      updateHardwareRole(role, { transport, device: meta });
      return { ok: true, message: "تم ربط المنفذ التسلسلي." };
    }
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error ? error.message : "تعذر إكمال الاقتران. تحقق من الإذن ثم أعد المحاولة.",
    };
  }

  return { ok: false, message: "تعذر بدء الاقتران لهذا النقل." };
}

export async function reconnectAuthorizedDevices(): Promise<void> {
  const hardwareNavigator = navigator as HardwareNavigator;
  const registry = loadHardwareRegistry();

  if (hardwareNavigator.usb?.getDevices) {
    const devices = await hardwareNavigator.usb.getDevices();
    for (const role of Object.keys(registry) as HardwareRole[]) {
      const meta = registry[role].device;
      if (registry[role].transport !== "usb" || !meta) {
        continue;
      }
      const match = devices.find(
        (device) =>
          device.vendorId === meta.vendorId && device.productId === meta.productId,
      );
      if (match) {
        connectedUsb.set(role, match);
      }
    }
  }

  if (hardwareNavigator.serial?.getPorts) {
    const ports = await hardwareNavigator.serial.getPorts();
    for (const role of Object.keys(registry) as HardwareRole[]) {
      if (registry[role].transport !== "serial" || ports.length === 0) {
        continue;
      }
      connectedSerial.set(role, ports[0]);
    }
  }
}

async function writeUsb(device: UsbDeviceLike, payload: Uint8Array): Promise<void> {
  if (!device.opened) {
    await device.open();
  }
  if (device.configuration === null || device.configuration === undefined) {
    await device.selectConfiguration(1);
  }
  const iface = device.configuration?.interfaces[0];
  if (!iface) {
    throw new Error("واجهة USB غير متاحة.");
  }
  await device.claimInterface(iface.interfaceNumber);
  const endpoint = iface.alternates[0]?.endpoints.find((entry) => entry.direction === "out");
  if (!endpoint) {
    throw new Error("منفذ إخراج USB غير متاح.");
  }
  await device.transferOut(endpoint.endpointNumber, payload);
}

async function writeBluetooth(device: BluetoothDeviceLike, payload: Uint8Array): Promise<void> {
  const server = await device.gatt?.connect();
  if (!server) {
    throw new Error("تعذر الاتصال عبر البلوتوث.");
  }
  const services = await server.getPrimaryServices();
  for (const service of services) {
    const characteristics = await service.getCharacteristics();
    const writable = characteristics.find(
      (entry) => entry.properties.write || entry.properties.writeWithoutResponse,
    );
    if (writable) {
      await writable.writeValue(payload);
      return;
    }
  }
  throw new Error("لا توجد خاصية كتابة على جهاز البلوتوث.");
}

async function writeSerial(port: SerialPortLike, payload: Uint8Array): Promise<void> {
  await port.open({ baudRate: 9600 });
  const writer = port.writable?.getWriter();
  if (!writer) {
    throw new Error("المنفذ التسلسلي غير قابل للكتابة.");
  }
  await writer.write(payload);
  writer.releaseLock();
}

export async function sendBytesToRole(
  role: HardwareRole,
  payload: Uint8Array,
): Promise<boolean> {
  const config = loadHardwareRegistry()[role];
  try {
    if (config.transport === "usb") {
      const device = connectedUsb.get(role);
      if (!device) {
        return false;
      }
      await writeUsb(device, payload);
      return true;
    }
    if (config.transport === "bluetooth") {
      const device = connectedBluetooth.get(role);
      if (!device) {
        return false;
      }
      await writeBluetooth(device, payload);
      return true;
    }
    if (config.transport === "serial") {
      const port = connectedSerial.get(role);
      if (!port) {
        return false;
      }
      await writeSerial(port, payload);
      return true;
    }
  } catch (error) {
    appendHardwareLog(
      error instanceof Error ? error.message : "تعذر الإرسال إلى الجهاز المتصل.",
    );
  }
  return false;
}

export function forgetConnectedRole(role: HardwareRole): void {
  connectedUsb.delete(role);
  connectedBluetooth.delete(role);
  connectedSerial.delete(role);
}
