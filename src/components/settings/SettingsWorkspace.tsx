"use client";

import { Printer, RefreshCw, Store, Users, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Toast } from "@/components/pos/Toast";
import { IdentityTab } from "@/components/settings/IdentityTab";
import { PrintersTab } from "@/components/settings/PrintersTab";
import { SyncTab } from "@/components/settings/SyncTab";
import { UsersTab } from "@/components/settings/UsersTab";
import { Icon } from "@/components/ui/Icon";
import { fetchSettings, readSettings, saveSettings, subscribeSettings, type CafeSettings } from "@/lib/settings";
import { syncFailureText } from "@/lib/sync-logic";

type SettingsTab = "identity" | "printers" | "sync" | "users";

const TABS: Array<{ id: SettingsTab; label: string; icon: LucideIcon }> = [
  { id: "identity", label: "الهوية والفاتورة", icon: Store },
  { id: "printers", label: "الطابعات والربط", icon: Printer },
  { id: "sync", label: "المزامنة والأوفلاين", icon: RefreshCw },
  { id: "users", label: "المستخدمون", icon: Users },
];

export function SettingsWorkspace({ username }: { username: string }) {
  const [tab, setTab] = useState<SettingsTab>("identity");
  const [settings, setSettings] = useState<CafeSettings>(() => readSettings());
  const [pending, setPending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void fetchSettings().then(setSettings);
    return subscribeSettings(() => setSettings(readSettings()));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.length > 30 ? 6000 : 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /** Applies a change on top of the stored settings, so unsaved edits elsewhere are never written by accident. */
  async function persist(change: (current: CafeSettings) => CafeSettings) {
    setPending(true);
    try {
      const result = await saveSettings(change(readSettings()));
      setSettings(result.settings);
      setToast(result.synced ? "تم حفظ الإعدادات." : syncFailureText(result.error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <nav
        aria-label="أقسام الإعدادات"
        className="flex shrink-0 gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TABS.map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? "page" : undefined}
            onClick={() => setTab(id)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 font-medium ${
              tab === id ? "bg-accent text-white" : "border border-line bg-card"
            }`}
          >
            <Icon icon={icon} />
            {label}
          </button>
        ))}
      </nav>
      {tab === "identity" ? (
        <IdentityTab settings={settings} username={username} pending={pending} onPersist={persist} />
      ) : null}
      {tab === "printers" ? (
        <PrintersTab settings={settings} username={username} pending={pending} onPersist={persist} onNotice={setToast} />
      ) : null}
      {tab === "sync" ? <SyncTab onNotice={setToast} /> : null}
      {tab === "users" ? <UsersTab username={username} onNotice={setToast} /> : null}
      <Toast message={toast} />
    </div>
  );
}
