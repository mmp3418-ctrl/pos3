export { capabilityBadges, detectHardwareCapabilities, isTransportAvailable } from "./capabilities";
export { openCashDrawer } from "./cashDrawer";
export {
  startCameraScanner,
  startHidScannerListener,
  startSerialScanner,
  simulateBarcodeScan,
  stripScannerAffixes,
} from "./barcodeScanner";
export {
  applyRemoteHardwareRegistry,
  loadHardwareConfigFromStore,
  persistHardwareConfig,
} from "./persist";
export {
  forgetConnectedRole,
  pairHardwareRole,
  reconnectAuthorizedDevices,
} from "./pairing";
export {
  forgetPrinter,
  pairPrinter,
  printBarcodeLabel,
  printLargeDocument,
  printThermalReceipt,
  printThermalReceiptSilent,
  setPrintProfile,
} from "./printerManager";
export {
  appendHardwareLog,
  createDefaultRegistry,
  forgetHardwareRole,
  loadHardwareLog,
  loadHardwareRegistry,
  saveHardwareRegistry,
  subscribeHardwareStorage,
  updateHardwareRole,
} from "./storage";
export type {
  HardwareActionResult,
  HardwareCapabilities,
  HardwareRegistry,
  HardwareRole,
  HardwareTransport,
  PrintProfile,
} from "./types";
