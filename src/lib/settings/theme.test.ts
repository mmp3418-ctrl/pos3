import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_STORE_THEME,
  PALETTE_ACCENTS,
  THEME_PALETTES,
  contrastRatio,
  contrastWithWhite,
  isColorMode,
  parseStoreTheme,
  readableAccent,
  resolveColorMode,
  themeVariables,
} from "./theme";

test("all eight palettes and custom accents stay legible in dark mode", () => {
  assert.equal(THEME_PALETTES.length, 8);
  for (const accent of [...Object.values(PALETTE_ACCENTS), "#000000", "#ffffff", "#0000ff"]) {
    const vars = themeVariables({ theme_palette: "custom", theme_accent: accent });
    assert.ok(contrastRatio(vars["--accent-dark"], vars["--accent-dark-soft"]) >= 4.5);
    assert.ok(contrastRatio(vars["--accent-dark"], "#0d1015") >= 4.5);
  }
});

test("color mode resolves the system preference", () => {
  assert.equal(resolveColorMode("system", true), "dark");
  assert.equal(resolveColorMode("system", false), "light");
  assert.equal(resolveColorMode("light", true), "light");
  assert.equal(isColorMode("sepia"), false);
});

test("readableAccent keeps every accent legible against white", () => {
  for (const accent of Object.values(PALETTE_ACCENTS)) {
    assert.equal(readableAccent(accent), accent);
  }
  for (const accent of ["#ffffff", "#ffff00", "#00ffcc", "#000000"]) {
    assert.ok(contrastWithWhite(readableAccent(accent)) >= 4.5);
  }
});

test("parseStoreTheme keeps curated palettes and their accents", () => {
  assert.deepEqual(parseStoreTheme("emerald", "#ffffff"), {
    theme_palette: "emerald",
    theme_accent: PALETTE_ACCENTS.emerald,
  });
});

test("parseStoreTheme accepts a custom six-digit hex accent", () => {
  assert.deepEqual(parseStoreTheme("custom", "#1B3A4B"), {
    theme_palette: "custom",
    theme_accent: "#1b3a4b",
  });
});

test("parseStoreTheme falls back when palette or hex is invalid", () => {
  assert.deepEqual(parseStoreTheme("neon", "red"), DEFAULT_STORE_THEME);
  assert.deepEqual(parseStoreTheme("custom", "not-a-color"), {
    theme_palette: "custom",
    theme_accent: DEFAULT_STORE_THEME.theme_accent,
  });
});
