"use client";

import { useState } from "react";

import { NAV_ITEMS } from "@/components/layout/nav-items";
import {
  SettingsFeedback,
  SettingsSection,
  SettingsToggle,
} from "@/components/settings/SettingsSection";
import { Icon } from "@/components/ui/Icon";
import { describeDualWrite, saveStoreAndAdminDualWrite } from "@/lib/dual-write-settings";
import {
  ROUTE_LABELS,
  TOGGLEABLE_ROUTES,
  saveLocalEnabledRoutes,
  type EnabledRoutes,
} from "@/lib/settings/enabled-routes";
import { useAppSync } from "@/providers/AppSyncProvider";

export function ModulesSettingsPanel() {
  const { storeSettings } = useAppSync();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const routes = storeSettings.enabled_routes;

  async function toggleRoute(route: (typeof TOGGLEABLE_ROUTES)[number], enabled: boolean) {
    if (pending) {
      return;
    }

    const next: EnabledRoutes = { ...routes, [route]: enabled };
    setPending(true);
    setError(null);
    setSuccess(null);
    saveLocalEnabledRoutes(next, false);

    const feedback = describeDualWrite(
      await saveStoreAndAdminDualWrite({ settings: { enabled_routes: next } }),
    );
    setPending(false);
    setError(feedback.error ?? null);
    setSuccess(feedback.success ?? null);
  }

  return (
    <SettingsSection
      title="إدارة الوظائف"
      description="القسم المعطّل يختفي من القائمة ولا يمكن فتحه. الإعدادات تبقى متاحة دائمًا."
    >
      <div className="grid gap-x-12 sm:grid-cols-2">
        {TOGGLEABLE_ROUTES.map((route) => {
          const icon = NAV_ITEMS.find((item) => item.href === route)?.icon;
          return (
            <div key={route} className="border-b border-zinc-100">
              <SettingsToggle
                label={ROUTE_LABELS[route]}
                icon={icon ? <Icon icon={icon} size="sm" className="text-zinc-500" /> : null}
                checked={routes[route] !== false}
                disabled={pending}
                onChange={(checked) => {
                  void toggleRoute(route, checked);
                }}
              />
            </div>
          );
        })}
      </div>
      {error || success ? (
        <div className="mt-4">
          <SettingsFeedback error={error} success={success} />
        </div>
      ) : null}
    </SettingsSection>
  );
}
