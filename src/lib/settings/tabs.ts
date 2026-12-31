import { ALLOW_USER_MANAGEMENT } from "@/config/productionFlags";

export type SettingsTab = "entity" | "invoices" | "operations" | "hardware" | "users" | "system";

export function resolveSettingsTab(value?: string | null): SettingsTab {
  if (value === "devices" || value === "hardware") {
    return "hardware";
  }

  if (value === "users" && !ALLOW_USER_MANAGEMENT) {
    return "entity";
  }

  if (value === "invoices" || value === "users" || value === "operations" || value === "system") {
    return value;
  }

  return "entity";
}

export function settingsTabHref(tab: SettingsTab): string {
  if (tab === "hardware") {
    return "/settings?tab=devices";
  }

  return tab === "entity" ? "/settings" : `/settings?tab=${tab}`;
}
