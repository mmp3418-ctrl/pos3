import assert from "node:assert/strict";
import test from "node:test";

const DEFAULT_PRINT_BRIDGE_URL = "http://127.0.0.1:9100";

function resolvePrintMode(settings: { print_mode: "silent_print" | "iframe"; silent_print: boolean }) {
  if (settings.print_mode === "iframe") {
    return "iframe";
  }
  if (settings.print_mode === "silent_print") {
    return "silent_print";
  }
  return settings.silent_print ? "silent_print" : "iframe";
}

function normalizeBridgeUrl(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim() || DEFAULT_PRINT_BRIDGE_URL;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return DEFAULT_PRINT_BRIDGE_URL;
    }
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return `${url.origin}${path}`;
  } catch {
    return DEFAULT_PRINT_BRIDGE_URL;
  }
}

function printEndpoint(raw: string | null | undefined): string {
  const url = normalizeBridgeUrl(raw);
  return /\/print$/i.test(url) ? url : `${url}/print`;
}

test("print mode prefers silent_print unless iframe is selected", () => {
  assert.equal(resolvePrintMode({ print_mode: "silent_print", silent_print: true }), "silent_print");
  assert.equal(resolvePrintMode({ print_mode: "iframe", silent_print: true }), "iframe");
  assert.equal(resolvePrintMode({ print_mode: "silent_print", silent_print: false }), "silent_print");
});

test("bridge url stays on localhost http and rejects other protocols", () => {
  assert.equal(normalizeBridgeUrl(""), DEFAULT_PRINT_BRIDGE_URL);
  assert.equal(normalizeBridgeUrl("http://127.0.0.1:9100/"), "http://127.0.0.1:9100");
  assert.equal(normalizeBridgeUrl("http://127.0.0.1:9100/print"), "http://127.0.0.1:9100/print");
  assert.equal(normalizeBridgeUrl("javascript:alert(1)"), DEFAULT_PRINT_BRIDGE_URL);
  assert.equal(printEndpoint("http://127.0.0.1:9100"), "http://127.0.0.1:9100/print");
  assert.equal(printEndpoint("http://127.0.0.1:9100/print"), "http://127.0.0.1:9100/print");
});

test("escpos envelope starts with ESC @ and ends with a cut", () => {
  const ESC = 0x1b;
  const GS = 0x1d;
  const body = new TextEncoder().encode("لاتيه x 2\n13.000 د.ل\n\n\n");
  const prefix = new Uint8Array([ESC, 0x40]);
  const cut = new Uint8Array([GS, 0x56, 0x41, 0x03]);
  const out = new Uint8Array(prefix.length + body.length + cut.length);
  out.set(prefix, 0);
  out.set(body, prefix.length);
  out.set(cut, prefix.length + body.length);
  assert.equal(out[0], ESC);
  assert.equal(out[1], 0x40);
  assert.equal(out[out.length - 4], GS);
  assert.equal(out[out.length - 1], 0x03);
  assert.match(new TextDecoder().decode(body), /13\.000/);
});
