import type { DeviceSupport } from "@/lib/printers";

type BluetoothApi = {
  requestDevice: (options: { acceptAllDevices: boolean }) => Promise<{ id: string; name?: string }>;
};
type UsbApi = {
  requestDevice: (options: { filters: Array<{ classCode: number }> }) => Promise<{
    vendorId: number;
    productId: number;
    productName?: string;
  }>;
};
type DeviceNavigator = Navigator & { bluetooth?: BluetoothApi; usb?: UsbApi; serial?: unknown };

const USB_PRINTER_CLASS = 7;

function deviceNavigator(): DeviceNavigator | null {
  return typeof navigator === "undefined" ? null : (navigator as DeviceNavigator);
}

export function readDeviceSupport(): DeviceSupport {
  const nav = deviceNavigator();
  return { bluetooth: Boolean(nav?.bluetooth), usb: Boolean(nav?.usb), serial: Boolean(nav?.serial) };
}

function pickFailure(caught: unknown): string {
  const name = caught instanceof Error ? caught.name : "";
  if (name === "NotFoundError") {
    return "لم يُختر أي جهاز.";
  }
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "المتصفح منع الوصول إلى الجهاز.";
  }
  return "تعذر البحث عن الأجهزة. أدخل البيانات يدوياً.";
}

export async function pickBluetoothDevice(): Promise<
  { ok: true; id: string; name: string } | { ok: false; error: string }
> {
  const api = deviceNavigator()?.bluetooth;
  if (!api) {
    return { ok: false, error: "هذا المتصفح لا يدعم البحث عبر البلوتوث." };
  }
  try {
    const device = await api.requestDevice({ acceptAllDevices: true });
    return { ok: true, id: device.id, name: device.name ?? "" };
  } catch (caught) {
    return { ok: false, error: pickFailure(caught) };
  }
}

export async function pickUsbPrinter(): Promise<
  { ok: true; vendor_id: string; product_id: string; name: string } | { ok: false; error: string }
> {
  const api = deviceNavigator()?.usb;
  if (!api) {
    return { ok: false, error: "هذا المتصفح لا يدعم WebUSB." };
  }
  const hex = (value: number) => value.toString(16).padStart(4, "0");
  try {
    const device = await api.requestDevice({ filters: [{ classCode: USB_PRINTER_CLASS }] });
    return { ok: true, vendor_id: hex(device.vendorId), product_id: hex(device.productId), name: device.productName ?? "" };
  } catch (caught) {
    return { ok: false, error: pickFailure(caught) };
  }
}
