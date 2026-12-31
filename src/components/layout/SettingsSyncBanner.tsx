"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { RotateCw } from "lucide-react";

import { SettingsFeedback } from "@/components/settings/SettingsSection";
import { Icon } from "@/components/ui/Icon";
import { DUAL_WRITE_SUCCESS, flushPendingSettings, localOnlyMessage } from "@/lib/dual-write-settings";
import {
  parseLocalSettingsRaw,
  readLocalSettingsRaw,
  subscribeLocalSettings,
} from "@/lib/settings/local-store";

export function SettingsSyncBanner() {
  const raw = useSyncExternalStore(subscribeLocalSettings, readLocalSettingsRaw, () => null);
  const record = useMemo(() => parseLocalSettingsRaw(raw), [raw]);
  const [retrying, setRetrying] = useState(false);
  const [synced, setSynced] = useState(false);

  async function retry() {
    setRetrying(true);
    const result = await flushPendingSettings();
    setRetrying(false);
    if (result?.status === "both") {
      setSynced(true);
      window.setTimeout(() => setSynced(false), 4000);
    }
  }

  if (!record?.pending_db_sync || !record.db_error) {
    return synced ? (
      <div className="no-print mb-4">
        <SettingsFeedback success={DUAL_WRITE_SUCCESS} />
      </div>
    ) : null;
  }

  return (
    <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <SettingsFeedback error={localOnlyMessage(record.db_error)} />
      </div>
      <button type="button" disabled={retrying} onClick={() => void retry()} className="btn-secondary">
        <Icon icon={RotateCw} />
        {retrying ? "جارٍ إعادة المحاولة..." : "إعادة المحاولة"}
      </button>
    </div>
  );
}
