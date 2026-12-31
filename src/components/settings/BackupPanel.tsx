"use client";

import { useState } from "react";
import { Download } from "lucide-react";

import { ALLOW_REPORTS_EXPORT } from "@/config/productionFlags";
import { SettingsFeedback, SettingsField, SettingsSection } from "@/components/settings/SettingsSection";
import { Icon } from "@/components/ui/Icon";
import { BACKUP_TABLES, buildCsvBackup, buildJsonBackup, type BackupTable } from "@/lib/data/backup";
import { downloadFile } from "@/lib/download";
import { createClient } from "@/lib/supabase/client";
import { useAppSync } from "@/providers/AppSyncProvider";

export function BackupPanel() {
  const { storeSettings, profile } = useAppSync();
  const isAdmin = profile.role === "admin";
  const [table, setTable] = useState<BackupTable>("products");
  const [pending, setPending] = useState<"json" | "csv" | null>(null);
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});

  async function run(kind: "json" | "csv") {
    if (pending || !ALLOW_REPORTS_EXPORT) {
      return;
    }
    setPending(kind);
    setFeedback({});
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      if (kind === "json") {
        const { content, skipped } = await buildJsonBackup(createClient(), storeSettings, profile.role);
        downloadFile(`manzuma-backup-${stamp}.json`, content, "application/json");
        setFeedback({
          success: skipped.length
            ? `تم تنزيل النسخة. جداول غير متاحة: ${skipped.join("، ")}.`
            : "تم تنزيل النسخة الاحتياطية.",
        });
      } else {
        const content = await buildCsvBackup(createClient(), table, storeSettings, profile.role);
        downloadFile(`manzuma-${table}-${stamp}.csv`, content, "text/csv;charset=utf-8");
        setFeedback({ success: "تم تنزيل ملف CSV." });
      }
    } catch (cause) {
      console.warn("backup failed", cause);
      setFeedback({
        error: cause instanceof Error && /[\u0600-\u06FF]/.test(cause.message)
          ? cause.message
          : "تعذر إنشاء النسخة الاحتياطية.",
      });
    } finally {
      setPending(null);
    }
  }

  return (
    <SettingsSection
      title="النسخ الاحتياطي"
      description={
        isAdmin
          ? "نزّل نسخة من بيانات المحل واحفظها في مكان آمن."
          : "يمكنك تنزيل الإعدادات وقائمة المنتجات. النسخة الكاملة متاحة للمدير."
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-medium">نسخة JSON</p>
            <p className="text-muted">ملف واحد يضم كل البيانات المتاحة.</p>
          </div>
          <button type="button" disabled={pending !== null || !ALLOW_REPORTS_EXPORT} onClick={() => void run("json")} className="btn-secondary">
            <Icon icon={Download} />
            {pending === "json" ? "جارٍ التصدير..." : "تنزيل JSON"}
          </button>
        </div>
        <div className="flex flex-wrap items-end gap-3 border-t border-border pt-5">
          <SettingsField label="جدول ملف CSV" className="min-w-48 flex-1 sm:max-w-xs">
            <select
              value={table}
              onChange={(event) => setTable(event.target.value as BackupTable)}
              className="app-field"
            >
              {BACKUP_TABLES.filter((entry) => isAdmin || entry.id === "products").map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </SettingsField>
          <button type="button" disabled={pending !== null || !ALLOW_REPORTS_EXPORT} onClick={() => void run("csv")} className="btn-secondary">
            <Icon icon={Download} />
            {pending === "csv" ? "جارٍ التصدير..." : "تنزيل CSV"}
          </button>
        </div>
        <SettingsFeedback error={feedback.error} success={feedback.success} />
      </div>
    </SettingsSection>
  );
}
