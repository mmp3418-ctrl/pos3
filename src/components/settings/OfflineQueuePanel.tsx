"use client";

import { useCallback, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";

import { StoragePersistence } from "@/components/offline/StoragePersistence";
import { SettingsFeedback, SettingsSection } from "@/components/settings/SettingsSection";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { downloadFile } from "@/lib/download";
import { formatDateTime } from "@/lib/format";
import type { QueueTransfer } from "@/lib/offline/durable/transfer";
import { exportQueue, importQueue, readTransferFile, type ImportResult } from "@/lib/offline/durable/transfer-client";
import { useAppSync } from "@/providers/AppSyncProvider";
import { useOfflineSync } from "@/providers/OfflineSyncProvider";

function message(cause: unknown, fallback: string): string {
  return cause instanceof Error && /[\u0600-\u06FF]/.test(cause.message) ? cause.message : fallback;
}

function describeImport(result: ImportResult): string {
  const added = result.added + result.sales;
  const parts = [`عمليات أُضيفت: ${added}`];
  if (result.settings > 0) parts.push(`إعدادات أُضيفت: ${result.settings}`);
  if (result.carts > 0) parts.push(`سلال أُضيفت: ${result.carts}`);
  if (result.duplicates > 0) parts.push(`موجودة مسبقًا: ${result.duplicates}`);
  if (result.forbidden > 0) parts.push(`تخص مستخدمًا آخر: ${result.forbidden}`);
  if (result.review > 0) parts.push(`تحتاج مراجعة في حالة المزامنة: ${result.review}`);
  return `${parts.join(" · ")}.`;
}

export function OfflineQueuePanel() {
  const { storeSettings, profile } = useAppSync();
  const { pending, failed, syncNow } = useOfflineSync();
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState<"export" | "read" | "import" | null>(null);
  const [preview, setPreview] = useState<QueueTransfer | null>(null);
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [importError, setImportError] = useState<string | null>(null);

  async function run(kind: "export" | "read" | "import", work: () => Promise<void>, onError: (text: string) => void) {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    try {
      await work();
    } catch (cause) {
      console.warn("offline queue transfer failed", cause);
      onError(message(cause, kind === "export" ? "تعذر تصدير العمليات." : "تعذر استيراد الملف."));
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  const close = useCallback(() => {
    if (!running.current) setPreview(null);
  }, []);

  function startExport() {
    setFeedback({});
    void run("export", async () => {
      const file = await exportQueue();
      downloadFile(file.filename, file.content, "application/json");
      setFeedback({ success: file.count > 0 ? `تم تنزيل النسخة. العمليات المعلّقة: ${file.count}.` : "تم تنزيل النسخة. لا توجد عمليات معلّقة حاليًا." });
    }, (error) => setFeedback({ error }));
  }

  function pick(file: File | undefined) {
    if (!file) return;
    setFeedback({});
    setImportError(null);
    void run("read", async () => setPreview(await readTransferFile(file)), (error) => setFeedback({ error }));
  }

  function confirm() {
    if (!preview) return;
    setImportError(null);
    void run("import", async () => {
      const result = await importQueue(preview);
      setPreview(null);
      setFeedback({ success: describeImport(result) });
      if (result.sales > 0) void syncNow();
    }, setImportError);
  }

  const rows: Array<[string, number]> = preview
    ? [
        ["العمليات", preview.sync_queue.length + preview.offline_sales.length],
        ["تعديلات الإعدادات", preview.store_settings ? Object.keys(preview.store_settings.pending).length : 0],
        ["السلال المعلّقة", preview.local_state.held_carts.length],
      ]
    : [];
  const nothing = rows.every(([, value]) => value === 0);

  return (
    <SettingsSection
      title="نسخة JSON والسجلات المحلية"
      description="صدّر نسخة JSON من السجلات والعمليات المعلّقة، أو استعدها بعد مسح بيانات المتصفح أو تغيير الجهاز."
    >
      <div className="space-y-5">
        <StoragePersistence detailed />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <div className="min-w-0">
            <p className="font-medium tabular-nums">بالانتظار: {pending} · فشلت: {failed}</p>
            <p className="text-muted">
              {profile.role === "admin" ? "يشمل الملف عمليات كل المستخدمين على هذا الجهاز." : "يشمل الملف عملياتك فقط."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" disabled={busy !== null} onClick={startExport}>
              <Icon icon={Download} />
              {busy === "export" ? "جارٍ التصدير..." : "تصدير نسخة JSON"}
            </button>
            <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => input.current?.click()}>
              <Icon icon={Upload} />
              {busy === "read" ? "جارٍ القراءة..." : "استعادة نسخة JSON"}
            </button>
            <input
              ref={input}
              type="file"
              accept=".json,application/json"
              className="hidden"
              aria-label="ملف العمليات المعلّقة"
              onChange={(event) => {
                pick(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </div>
        </div>
        <SettingsFeedback error={feedback.error} success={feedback.success} />
      </div>

      <Dialog title="استيراد العمليات" open={preview !== null} onClose={close}>
        {preview ? (
          <div className="space-y-5">
            <p className="break-words text-zinc-600">
              {preview.exported_at ? `صُدّرت في ${formatDateTime(preview.exported_at, { locale: storeSettings.locale, timeZone: storeSettings.timezone })}` : "تاريخ التصدير غير معروف"}
              {preview.exported_by.username ? <> بواسطة <bdi>{preview.exported_by.username}</bdi></> : null}
            </p>
            <dl className="divide-y divide-border">
              {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-2">
                  <dt>{label}</dt>
                  <dd className="font-medium tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="leading-6">
              {nothing
                ? "لا يحتوي هذا الملف على عمليات أو سلال لاستيرادها."
                : "ستُضاف إلى قائمة الانتظار على هذا الجهاز وتُرسل عند توفر الاتصال. العمليات الموجودة مسبقًا لن تتكرر."}
            </p>
            <SettingsFeedback error={importError} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary" disabled={busy !== null} onClick={close}>إلغاء</button>
              <button type="button" className="btn-primary" disabled={busy !== null || nothing} onClick={confirm}>
                {busy === "import" ? "جارٍ الاستيراد..." : "استيراد"}
              </button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </SettingsSection>
  );
}
