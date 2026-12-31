"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";

import { SettingsFeedback, SettingsSection } from "@/components/settings/SettingsSection";
import { ColorModeSwitcher } from "@/components/theme/ColorModeSwitcher";
import { Icon } from "@/components/ui/Icon";
import { describeDualWrite, saveStoreAndAdminDualWrite } from "@/lib/dual-write-settings";
import {
  DEFAULT_STORE_THEME,
  PALETTE_ACCENTS,
  THEME_EVENT,
  THEME_LABELS,
  THEME_PALETTES,
  applyStoreTheme,
  isAccentHex,
  loadLocalTheme,
  parseStoreTheme,
  readableAccent,
  saveLocalTheme,
  setLocalThemeOverride,
  type ThemePalette,
} from "@/lib/settings/theme";
import { useAppSync } from "@/providers/AppSyncProvider";

export function ThemeSwitcher() {
  const { storeSettings, setColorMode } = useAppSync();
  const [activePalette, setActivePalette] = useState<ThemePalette>(
    storeSettings.theme_palette ?? DEFAULT_STORE_THEME.theme_palette,
  );
  const [activeAccent, setActiveAccent] = useState(
    storeSettings.theme_accent ?? DEFAULT_STORE_THEME.theme_accent,
  );
  const [customHex, setCustomHex] = useState(activeAccent);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});

  useEffect(() => {
    function syncFromStore() {
      const local = loadLocalTheme();
      const accent =
        local?.theme_accent ?? storeSettings.theme_accent ?? DEFAULT_STORE_THEME.theme_accent;
      setActivePalette(
        local?.theme_palette ?? storeSettings.theme_palette ?? DEFAULT_STORE_THEME.theme_palette,
      );
      setActiveAccent(accent);
      setCustomHex(accent);
    }

    syncFromStore();
    window.addEventListener(THEME_EVENT, syncFromStore);
    return () => window.removeEventListener(THEME_EVENT, syncFromStore);
  }, [storeSettings.theme_accent, storeSettings.theme_palette]);

  async function persist(palette: ThemePalette, accent: string) {
    if (pending) {
      return;
    }
    if (palette === "custom" && !isAccentHex(accent)) {
      setFeedback({ error: "أدخل لونًا مخصصًا بصيغة #RRGGBB." });
      return;
    }

    const theme = parseStoreTheme(palette, accent);
    setLocalThemeOverride(false);
    applyStoreTheme(theme);
    saveLocalTheme(theme);
    setPending(true);
    setFeedback({});

    const result = await saveStoreAndAdminDualWrite({ settings: theme });
    setPending(false);
    setFeedback(describeDualWrite(result));
  }

  const validHex = isAccentHex(customHex);
  const adjusted = validHex && readableAccent(customHex) !== customHex.trim().toLowerCase();

  return (
    <SettingsSection
      title="المظهر ولون الواجهة"
      description="يُطبَّق اللون على الأزرار والقائمة وإطارات التركيز والفواتير المطبوعة."
    >
      <div className="space-y-6">
        <div className="space-y-2">
          <p className="font-medium">وضع العرض</p>
          <ColorModeSwitcher
            onChange={(mode) => {
              setFeedback({});
              void setColorMode(mode, true).then((result) => {
                if (result) {
                  setFeedback(describeDualWrite(result));
                }
              });
            }}
          />
        </div>

        <div className="space-y-2">
          <p className="font-medium">لون الواجهة</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" role="group" aria-label="لون الواجهة">
            {THEME_PALETTES.map((palette) => {
              const selected = activePalette === palette;
              return (
                <button
                  key={palette}
                  type="button"
                  disabled={pending}
                  aria-pressed={selected}
                  onClick={() => {
                    void persist(palette, PALETTE_ACCENTS[palette]);
                  }}
                  className="choice-tile"
                >
                  <span
                    aria-hidden="true"
                    className="size-5 shrink-0 rounded-[5px] ring-1 ring-border dark:ring-white/30"
                    style={{ backgroundColor: PALETTE_ACCENTS[palette] }}
                  />
                  <span className="flex-1 text-start">{THEME_LABELS[palette]}</span>
                  {selected ? <Icon icon={Check} size="sm" className="text-primary" /> : null}
                </button>
              );
            })}
          </div>
        </div>

        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void persist("custom", customHex);
          }}
        >
          <label htmlFor="custom-accent" className="block font-medium">
            لون مخصص
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="color"
              aria-label="منتقي اللون المخصص"
              value={validHex ? customHex.trim().toLowerCase() : activeAccent}
              onChange={(event) => setCustomHex(event.target.value)}
              className="h-11 w-14 cursor-pointer rounded-xl border border-border bg-surface p-1"
            />
            <input
              id="custom-accent"
              dir="ltr"
              maxLength={7}
              value={customHex}
              aria-invalid={validHex ? undefined : true}
              aria-describedby="custom-accent-hint"
              onChange={(event) => setCustomHex(event.target.value)}
              className="app-field w-36 tabular-nums"
              placeholder="#334155"
            />
            <button type="submit" disabled={pending} className="btn-secondary">
              {activePalette === "custom" ? <Icon icon={Check} /> : null}
              تطبيق
            </button>
          </div>
          <p id="custom-accent-hint" className={validHex ? "text-muted" : "field-error"}>
            {!validHex
              ? "أدخل لونًا بصيغة #RRGGBB."
              : adjusted
                ? "سيُعدَّل هذا اللون تلقائيًا ليبقى النص واضحًا."
                : "اختر لونًا من المنتقي أو اكتب رمزه."}
          </p>
        </form>
        <SettingsFeedback error={feedback.error} success={feedback.success} />
      </div>
    </SettingsSection>
  );
}
