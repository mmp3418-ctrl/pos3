import assert from "node:assert/strict";
import test from "node:test";

import {
  activeReceiptPrinter,
  canAutoBind,
  createPrinter,
  healthEndpoint,
  installedPrintersEndpoint,
  legacyPrinters,
  mapPrinters,
  matchXprinter80,
  connectedStatus,
  parseConnectedPrinters,
  selectedOsPrinter,
  printEndpoint,
  printerStatus,
  upsertPrinter,
  validatePrinter,
} from "./printers.ts";

const none = { bluetooth: false, usb: false, serial: false };
const full = { bluetooth: true, usb: true, serial: true };

test("stored printers keep their connection fields and drop rows without an id", () => {
  const printers = mapPrinters([
    {
      id: "default-thermal",
      name: "طابعة فواتير حرارية",
      role: "receipt",
      technology: "thermal",
      connection_type: "usb",
      enabled: true,
      copies: 2,
      auto_cut: true,
      paper_mm: 58,
      open_drawer: false,
      usb: { port_name: "XP-80", vendor_id: "04b8", product_id: "" },
      network: { host: "", port: 9100 },
      bluetooth: { device_id: "", device_name: "", service_uuid: "" },
      bridge_url: "http://127.0.0.1:9100/print",
      health_url: "http://127.0.0.1:9100/health",
    },
    { name: "بلا معرّف" },
  ]);
  assert.equal(printers.length, 1);
  assert.equal(printers[0].connection_type, "usb");
  assert.equal(printers[0].usb.port_name, "XP-80");
  assert.equal(printers[0].copies, 2);
  assert.equal(printers[0].paper_mm, 58);
  assert.equal(printers[0].open_drawer, false);
  assert.equal(printers[0].health_url, "http://127.0.0.1:9100/health");
});

test("unknown values fall back to safe defaults", () => {
  const [printer] = mapPrinters([{ id: "a", connection_type: "serial", technology: "label_thermal", copies: 9, network: { port: 99999 } }]);
  assert.equal(printer.connection_type, "bridge_silent");
  assert.equal(printer.role, "label");
  assert.equal(printer.copies, 1);
  assert.equal(printer.network.port, 9100);
  assert.deepEqual(mapPrinters(undefined), []);
});

test("flat settings migrate into one printer", () => {
  const base = { name: "قديمة", bridge_url: "http://127.0.0.1:9100", host: "192.168.1.50", port: 9100, copies: 1, auto_cut: true, open_drawer: true, paper_mm: 80 } as const;
  const [network] = legacyPrinters({ ...base, print_mode: "network_escpos" });
  assert.equal(network.connection_type, "network");
  assert.equal(network.network.host, "192.168.1.50");
  const [browser] = legacyPrinters({ ...base, print_mode: "browser_silent_iframe" });
  assert.equal(browser.connection_type, "browser_iframe");
  assert.equal(browser.network.host, "");
});

test("the active printer is an enabled receipt printer", () => {
  const label = createPrinter({ id: "label", name: "ملصقات", role: "label", technology: "label_thermal" });
  const off = createPrinter({ id: "off", name: "موقوفة", enabled: false });
  const receipt = createPrinter({ id: "receipt", name: "إيصالات" });
  assert.equal(activeReceiptPrinter([label, off, receipt], "label")?.id, "receipt");
  assert.equal(activeReceiptPrinter([label, off, receipt], "off")?.id, "receipt");
  assert.equal(activeReceiptPrinter([label], "label"), null);
});

test("editing replaces a printer and adding appends", () => {
  const first = createPrinter({ id: "1", name: "أ" });
  const list = upsertPrinter([first], createPrinter({ id: "2", name: "ب" }));
  assert.equal(list.length, 2);
  assert.equal(upsertPrinter(list, { ...first, name: "ج" })[0].name, "ج");
});

test("validation only covers the chosen connection", () => {
  assert.deepEqual(validatePrinter(createPrinter({ id: "1", name: "أ" })), {});
  assert.ok(validatePrinter(createPrinter({ id: "1" })).name);
  const network = createPrinter({ id: "1", name: "أ", connection_type: "network" });
  assert.ok(validatePrinter(network).host);
  assert.ok(validatePrinter({ ...network, network: { host: "http://10.0.0.5", port: 9100 } }).host);
  assert.deepEqual(validatePrinter({ ...network, network: { host: "10.0.0.5", port: 9100 } }), {});
  assert.ok(validatePrinter(createPrinter({ id: "1", name: "أ", connection_type: "bluetooth" })).bluetooth);
  assert.ok(
    validatePrinter(createPrinter({ id: "1", name: "أ", connection_type: "usb", usb: { port_name: "", vendor_id: "zz", product_id: "" } })).vendor_id,
  );
  assert.ok(validatePrinter(createPrinter({ id: "1", name: "أ", bridge_url: "javascript:alert(1)" })).bridge_url);
});

test("status is honest about the agent and this device", () => {
  const usb = createPrinter({ id: "1", name: "أ", connection_type: "usb" });
  const bluetooth = createPrinter({ id: "2", name: "ب", connection_type: "bluetooth" });
  const browser = createPrinter({ id: "3", name: "ج", connection_type: "browser_iframe" });
  assert.equal(printerStatus(usb, null, full), "checking");
  assert.equal(printerStatus(usb, true, none), "agent");
  assert.equal(printerStatus(usb, false, full), "browser");
  assert.equal(printerStatus(usb, false, none), "unsupported");
  assert.equal(printerStatus(bluetooth, false, none), "unsupported");
  assert.equal(printerStatus(browser, null, none), "browser");
  assert.equal(printerStatus({ ...browser, enabled: false }, true, full), "disabled");
});

test("bridge endpoints accept a base url or a print url", () => {
  assert.equal(printEndpoint("http://127.0.0.1:9100"), "http://127.0.0.1:9100/print");
  assert.equal(printEndpoint("http://127.0.0.1:9100/print"), "http://127.0.0.1:9100/print");
  assert.equal(healthEndpoint("http://127.0.0.1:9100/print"), "http://127.0.0.1:9100/health");
});

test("an installed Xprinter 80 is matched whatever the case", () => {
  assert.equal(matchXprinter80(["Microsoft Print to PDF", "XPRINTER XP-80C"]), "XPRINTER XP-80C");
  assert.equal(matchXprinter80(["Fax", "POS-80 (copy 1)"]), "POS-80 (copy 1)");
  assert.equal(matchXprinter80(["xp80"]), "xp80");
  assert.equal(matchXprinter80(["80mm Series Printer"]), "80mm Series Printer");
  assert.equal(matchXprinter80(["Xprinter"]), "Xprinter");
  assert.equal(matchXprinter80(["Microsoft Print to PDF", "Fax"]), null);
});

test("other Xprinter models never take the receipts", () => {
  assert.equal(matchXprinter80(["Xprinter XP-246B"]), null);
  assert.equal(matchXprinter80(["Xprinter XP-58"]), null);
  assert.equal(matchXprinter80(["Xprinter XP-246B", "Xprinter", "XP-80"]), "XP-80");
});

test("the agent list is read in every supported shape", () => {
  const names = (body: unknown) => parseConnectedPrinters(body)?.map((printer) => printer.name);
  assert.deepEqual(names(["A", "A", " "]), ["A"]);
  assert.deepEqual(names({ printers: [{ name: "A" }, "C"] }), ["A", "C"]);
  assert.deepEqual(names([]), []);
  assert.equal(parseConnectedPrinters({ ok: true }), null);
  assert.equal(installedPrintersEndpoint("http://127.0.0.1:9100/print"), "http://127.0.0.1:9100/printers");
});

test("automatic binding respects a stored name and a deliberate connection", () => {
  const usb = createPrinter({ id: "1", name: "أ", connection_type: "usb" });
  assert.equal(canAutoBind(usb), true);
  assert.equal(canAutoBind({ ...usb, detected_os_name: "XP-80" }), false);
  assert.equal(canAutoBind({ ...usb, connection_type: "browser_iframe" }), false);
  assert.equal(canAutoBind({ ...usb, connection_type: "network" }), false);
});

test("an os_agent printer keeps its Windows name and requires one", () => {
  const [printer] = mapPrinters([{ id: "1", name: "أ", connection_type: "os_agent", detected_os_name: "XP-80C" }]);
  assert.equal(printer.connection_type, "os_agent");
  assert.equal(printer.detected_os_name, "XP-80C");
  assert.deepEqual(validatePrinter(printer), {});
  assert.ok(validatePrinter({ ...printer, detected_os_name: "" }).detected_os_name);
});

test("connected printers keep their transport and list physical ones first", () => {
  const list = parseConnectedPrinters([
    { name: "PDF", transport: "virtual", port: "PORTPROMPT:", isDefault: true, status: "Normal" },
    { name: "BT", transport: "bluetooth", port: "BTHENUM", isDefault: false, status: "Offline" },
    { name: "XP-80C", transport: "USB", port: "USB001", isDefault: false, status: "Ready" },
  ]);
  assert.deepEqual(list?.map((row) => [row.name, row.transport]), [["XP-80C", "usb"], ["BT", "bluetooth"], ["PDF", "virtual"]]);
  assert.equal(list?.[2].isDefault, true);
});

test("a missing transport is read from the Windows port", () => {
  const transport = (port: string) => parseConnectedPrinters([{ name: "A", transport: "unknown", port }])?.[0].transport;
  assert.equal(transport("USB001"), "usb");
  assert.equal(transport("BTHENUM"), "bluetooth");
  assert.equal(transport("192.168.1.50"), "network");
  assert.equal(transport("\\\\PC\\XP80"), "network");
  assert.equal(transport("SHRFAX:"), "virtual");
  assert.equal(transport("COM3"), "unknown");
});

test("printer states are translated and unknown ones are kept", () => {
  assert.equal(connectedStatus("Paper Out").label, "نفد الورق");
  assert.equal(connectedStatus("offline").tone, "warn");
  assert.equal(connectedStatus("").label, "الحالة غير معروفة");
  assert.equal(connectedStatus("Toner low").label, "Toner low");
});

test("the selected Windows printer follows the active receipt printer", () => {
  const os = createPrinter({ id: "1", name: "أ", connection_type: "os_agent", detected_os_name: "XP-80C", os_transport: "usb" });
  assert.deepEqual(selectedOsPrinter([os], "1"), { name: "XP-80C", transport: "usb" });
  assert.equal(selectedOsPrinter([{ ...os, connection_type: "browser_iframe" }], "1"), null);
});
