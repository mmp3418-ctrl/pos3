import { instanceScoped } from "@/lib/instance";

export const THEME_PALETTES = [
  "slate",
  "emerald",
  "navy",
  "sand",
  "crimson",
  "teal",
  "indigo",
  "charcoal",
] as const;

type CuratedPalette = (typeof THEME_PALETTES)[number];

export type ThemePalette = CuratedPalette | "custom";

export type StoreTheme = {
  theme_palette: ThemePalette;
  theme_accent: string;
};

export const COLOR_MODES = ["light", "dark", "system"] as const;
export type ColorMode = (typeof COLOR_MODES)[number];
export type ResolvedColorMode = "light" | "dark";

export const THEME_STORAGE_KEY = instanceScoped("manzuma.theme.v1");
export const THEME_OVERRIDE_KEY = instanceScoped("manzuma.theme.override.v1");
export const THEME_EVENT = "manzuma.theme.changed";
export const COLOR_MODE_STORAGE_KEY = instanceScoped("manzuma.color-mode.v1");
export const COLOR_MODE_EVENT = "manzuma.color-mode.changed";
export const DEFAULT_COLOR_MODE: ColorMode = "light";

export const COLOR_MODE_LABELS: Record<ColorMode, string> = {
  light: "فاتح",
  dark: "داكن",
  system: "حسب النظام",
};

export const THEME_LABELS: Record<CuratedPalette, string> = {
  slate: "الأردوازي",
  emerald: "الزمردي",
  navy: "الكحلي",
  sand: "الرملي",
  crimson: "القرمزي",
  teal: "الفيروزي",
  indigo: "النيلي",
  charcoal: "الفحمي",
};

export const PALETTE_ACCENTS: Record<CuratedPalette, string> = {
  slate: "#334155",
  emerald: "#0f6b4c",
  navy: "#1e3a5f",
  sand: "#6b542e",
  crimson: "#9f1d35",
  teal: "#0f6b70",
  indigo: "#4338a8",
  charcoal: "#27272a",
};

export const DEFAULT_STORE_THEME: StoreTheme = {
  theme_palette: "slate",
  theme_accent: PALETTE_ACCENTS.slate,
};

const HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const DARK_SURFACE = "#1b212c";

export function isThemePalette(value: unknown): value is ThemePalette {
  return value === "custom" || (THEME_PALETTES as readonly unknown[]).includes(value);
}

export function isColorMode(value: unknown): value is ColorMode {
  return (COLOR_MODES as readonly unknown[]).includes(value);
}

export function isAccentHex(value: unknown): value is string {
  return typeof value === "string" && HEX_PATTERN.test(value.trim());
}

export function normalizeAccent(
  value: unknown,
  fallback = DEFAULT_STORE_THEME.theme_accent,
): string {
  if (isAccentHex(value)) {
    return value.trim().toLowerCase();
  }
  return fallback;
}

export function parseStoreTheme(palette: unknown, accent: unknown): StoreTheme {
  const theme_palette = isThemePalette(palette)
    ? palette
    : DEFAULT_STORE_THEME.theme_palette;
  const theme_accent =
    theme_palette === "custom"
      ? normalizeAccent(accent)
      : PALETTE_ACCENTS[theme_palette];

  return { theme_palette, theme_accent };
}

function readStorage(key: string): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function loadLocalTheme(): StoreTheme | null {
  const raw = readStorage(THEME_STORAGE_KEY);
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoreTheme>;
    return parseStoreTheme(parsed.theme_palette, parsed.theme_accent);
  } catch {
    return null;
  }
}

export function saveLocalTheme(theme: StoreTheme): void {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(
    THEME_STORAGE_KEY,
    JSON.stringify({ ...theme, vars: themeVariables(theme) }),
  );
  window.dispatchEvent(new Event(THEME_EVENT));
}

export function setLocalThemeOverride(active: boolean): void {
  if (active) {
    window.localStorage.setItem(THEME_OVERRIDE_KEY, "1");
  } else {
    window.localStorage.removeItem(THEME_OVERRIDE_KEY);
  }
}

export function resolveStoreTheme(palette: unknown, accent: unknown): StoreTheme {
  if (isThemePalette(palette)) {
    return parseStoreTheme(palette, accent);
  }

  return loadLocalTheme() ?? DEFAULT_STORE_THEME;
}

export function loadLocalColorMode(): ColorMode | null {
  const stored = readStorage(COLOR_MODE_STORAGE_KEY);
  return isColorMode(stored) ? stored : null;
}

export function saveLocalColorMode(mode: ColorMode): void {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(COLOR_MODE_STORAGE_KEY, mode);
  window.dispatchEvent(new Event(COLOR_MODE_EVENT));
}

const STORE_COLOR_MODE_KEY = instanceScoped("manzuma.store-color-mode.v1");

/** Applies each change of the store-wide mode once, keeping a personal choice made since. */
export function adoptStoreColorMode(mode: ColorMode): void {
  if (readStorage(STORE_COLOR_MODE_KEY) === mode && loadLocalColorMode()) {
    return;
  }
  try {
    window.localStorage.setItem(STORE_COLOR_MODE_KEY, mode);
    saveLocalColorMode(mode);
  } catch (error) {
    console.warn("color mode not saved on this device", error);
  }
}

export function subscribeColorMode(onChange: () => void): () => void {
  window.addEventListener(COLOR_MODE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(COLOR_MODE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function resolveColorMode(mode: ColorMode, systemDark: boolean): ResolvedColorMode {
  if (mode === "system") {
    return systemDark ? "dark" : "light";
  }
  return mode;
}

export function applyColorMode(mode: ColorMode): ResolvedColorMode {
  const resolved = resolveColorMode(
    mode,
    window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  document.documentElement.dataset.mode = resolved;
  return resolved;
}

function toChannels(hex: string): number[] {
  return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));
}

function mixWith(hex: string, target: string, ratio: number): string {
  const targetChannels = toChannels(target);
  const channels = toChannels(hex).map((channel, index) =>
    Math.round(channel * (1 - ratio) + targetChannels[index] * ratio)
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${channels.join("")}`;
}

function luminance(hex: string): number {
  const [red, green, blue] = toChannels(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

export function contrastWithWhite(hex: string): number {
  return contrastRatio(hex, "#ffffff");
}

// Darkens light custom accents until white button labels stay readable.
export function readableAccent(hex: string): string {
  const accent = normalizeAccent(hex);
  for (let step = 0; step < 20; step += 1) {
    const candidate = mixWith(accent, "#000000", step * 0.05);
    if (contrastWithWhite(candidate) >= 4.5) {
      return candidate;
    }
  }
  return DEFAULT_STORE_THEME.theme_accent;
}

// Lightens accents for dark surfaces so they read as text and carry dark labels.
export function readableDarkAccent(hex: string): string {
  const accent = normalizeAccent(hex);
  for (let step = 0; step <= 20; step += 1) {
    const candidate = mixWith(accent, "#ffffff", step * 0.05);
    if (contrastRatio(candidate, darkAccentSoft(candidate)) >= 5) {
      return candidate;
    }
  }
  return "#f3f4f6";
}

function darkAccentSoft(accent: string): string {
  return mixWith(accent, DARK_SURFACE, 0.84);
}

export function themeVariables(theme: StoreTheme): Record<string, string> {
  const accent = readableAccent(theme.theme_accent);
  const darkAccent = readableDarkAccent(theme.theme_accent);
  return {
    "--accent-light": accent,
    "--accent-light-soft": mixWith(accent, "#ffffff", 0.9),
    "--accent-light-sidebar": mixWith(accent, "#ffffff", 0.98),
    "--accent-dark": darkAccent,
    "--accent-dark-soft": darkAccentSoft(darkAccent),
  };
}

export function applyStoreTheme(theme: StoreTheme): void {
  if (typeof document === "undefined") {
    return;
  }

  const root = document.documentElement;
  root.dataset.theme = theme.theme_palette;
  for (const [name, value] of Object.entries(themeVariables(theme))) {
    root.style.setProperty(name, value);
  }
}

// Runs before first paint so the stored mode and accent apply without a flash.
export const THEME_BOOT_SCRIPT = `(function(){var r=document.documentElement;try{var m=localStorage.getItem("${COLOR_MODE_STORAGE_KEY}")||"${DEFAULT_COLOR_MODE}";r.dataset.mode=m==="dark"||(m==="system"&&matchMedia("(prefers-color-scheme: dark)").matches)?"dark":"light";var t=JSON.parse(localStorage.getItem("${THEME_STORAGE_KEY}")||"null");if(t&&/^(${THEME_PALETTES.join("|")}|custom)$/.test(t.theme_palette)){r.dataset.theme=t.theme_palette;var v=t.vars||{};for(var k in v){if(/^--accent-[a-z-]+$/.test(k)&&/^#[0-9a-f]{6}$/.test(v[k]))r.style.setProperty(k,v[k]);}}}catch(e){r.dataset.theme="slate";r.dataset.mode="light";}})();`;
