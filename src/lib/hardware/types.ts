export const HARDWARE_TRANSPORTS = ["usb", "bluetooth", "serial", "browser"] as const;
export type HardwareTransport = (typeof HARDWARE_TRANSPORTS)[number];

export const HARDWARE_ROLES = [
  "thermal_80mm",
  "label_printer",
  "large_a4",
  "cash_drawer",
  "barcode_scanner",
] as const;
export type HardwareRole = (typeof HARDWARE_ROLES)[number];

export type PrintProfile = Extract<
  HardwareRole,
  "thermal_80mm" | "label_printer" | "large_a4"
>;

export type HardwareDeviceMeta = {
  id: string;
  name: string;
  transport: HardwareTransport;
  vendorId?: number;
  productId?: number;
  lastSeenAt: string;
};

export type HardwareRoleConfig = {
  transport: HardwareTransport;
  device: HardwareDeviceMeta | null;
};

export type HardwareRegistry = Record<HardwareRole, HardwareRoleConfig>;

export type HardwareCapabilities = {
  webUsb: boolean;
  webBluetooth: boolean;
  webSerial: boolean;
  camera: boolean;
  barcodeDetector: boolean;
  browserPrint: boolean;
};

export type HardwareActionResult = {
  ok: boolean;
  message: string;
  usedFallback?: boolean;
};

export type UsbDeviceLike = {
  vendorId: number;
  productId: number;
  productName?: string;
  opened: boolean;
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (value: number) => Promise<void>;
  claimInterface: (value: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: Uint8Array) => Promise<unknown>;
  configuration?: {
    interfaces: Array<{
      interfaceNumber: number;
      alternates: Array<{
        endpoints: Array<{
          direction: string;
          endpointNumber: number;
        }>;
      }>;
    }>;
  } | null;
};

export type BluetoothCharacteristicLike = {
  properties: { write?: boolean; writeWithoutResponse?: boolean };
  writeValue: (value: Uint8Array) => Promise<void>;
};

export type BluetoothDeviceLike = {
  id: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      getPrimaryServices: () => Promise<
        Array<{
          getCharacteristics: () => Promise<BluetoothCharacteristicLike[]>;
        }>
      >;
    }>;
  };
};

export type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
};
