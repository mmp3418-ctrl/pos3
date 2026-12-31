"use client";

import { useEffect } from "react";

import {
  COLOR_MODE_EVENT,
  DEFAULT_COLOR_MODE,
  DEFAULT_STORE_THEME,
  THEME_EVENT,
  applyColorMode,
  applyStoreTheme,
  loadLocalColorMode,
  loadLocalTheme,
} from "@/lib/settings/theme";

export function ThemeHydrator() {
  useEffect(() => {
    const systemQuery = window.matchMedia("(prefers-color-scheme: dark)");

    function syncTheme() {
      applyStoreTheme(loadLocalTheme() ?? DEFAULT_STORE_THEME);
      applyColorMode(loadLocalColorMode() ?? DEFAULT_COLOR_MODE);
    }

    syncTheme();
    window.addEventListener(THEME_EVENT, syncTheme);
    window.addEventListener(COLOR_MODE_EVENT, syncTheme);
    window.addEventListener("storage", syncTheme);
    systemQuery.addEventListener("change", syncTheme);

    return () => {
      window.removeEventListener(THEME_EVENT, syncTheme);
      window.removeEventListener(COLOR_MODE_EVENT, syncTheme);
      window.removeEventListener("storage", syncTheme);
      systemQuery.removeEventListener("change", syncTheme);
    };
  }, []);

  return null;
}
