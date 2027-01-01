"use client";

import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { CloudAlert, CloudCheck, CloudUpload, RefreshCw, WifiOff } from "lucide-react";

import { StoragePersistence } from "@/components/offline/StoragePersistence";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { formatDateTime } from "@/lib/format";
import type { OfflineFirstReport } from "@/lib/offline/verify-contract";
import type { SyncItem } from "@/lib/offline/operations";
import { isFailed, withDependents } from "@/lib/offline/queue";
import { parseSyncFailure } from "@/lib/supabasePosClient";
import { cn } from "@/lib/utils";
import { useAppSync } from "@/providers/AppSyncProvider";
import { useOfflineSync } from "@/providers/OfflineSyncProvider";

const STATUS_LABELS: Record<SyncItem["status"], string> = {
  pending: "بالانتظار",
  syncing: "جارٍ الإرسال",
  synced: "تمت المزامنة",
  failed: "فشلت",
  conflict: "تحتاج مراجعة",
};

function QueueRow({ item, dependents }: { item: SyncItem; dependents: number }) {
  const { storeSettings } = useAppSync();
  const { online, retry, skip, discard } = useOfflineSync();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<"skip" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failed = isFailed(item);
  const failure = parseSyncFailure(item.error);

  async function run(action: (id: string) => Promise<void>) {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await action(item.id);
    } catch (cause) {
      console.warn("queue action failed", cause);
      setError("تعذر تنفيذ الإجراء. أعد المحاولة.");
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  return (
    <li className="space-y-2 py-4 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 break-words font-medium text-zinc-900">{item.label}</p>
        <p className={cn("text-sm font-medium", failed ? "text-danger" : "text-zinc-600")}>{STATUS_LABELS[item.status]}</p>
      </div>
      <p className="text-sm tabular-nums text-zinc-600">
        {formatDateTime(item.created_at, { locale: storeSettings.locale, timeZone: storeSettings.timezone })}
        {item.attempts > 0 ? ` · المحاولات: ${item.attempts}` : ""}
      </p>
      {item.status === "pending" && item.retry_count && item.next_retry_at ? (
        <p className="text-sm tabular-nums text-zinc-600">
          إعادة المحاولة رقم {item.retry_count} بعد {formatDateTime(item.next_retry_at, { locale: storeSettings.locale, timeZone: storeSettings.timezone })}
        </p>
      ) : null}
      {failure.endpoint || failure.code ? (
        <p className="break-words text-sm tabular-nums text-zinc-900">
          {failure.endpoint ? `المسار: ${failure.endpoint}` : null}
          {failure.endpoint && failure.code ? " · " : null}
          {failure.code ? `الرمز: ${failure.code}` : null}
        </p>
      ) : null}
      {item.error ? <p className="break-words text-sm text-zinc-900">{item.error}</p> : null}
      {error ? <p role="alert" className="text-sm font-medium text-danger">{error}</p> : null}
      {failed && !confirming ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" disabled={busy || !online} onClick={() => void run(retry)}>
            إعادة المحاولة
          </button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirming("skip")}>
            تخطي
          </button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirming("discard")}>
            حذف من الجهاز
          </button>
        </div>
      ) : null}
      {confirming ? (
        <div className="space-y-2">
          <p className="text-sm text-zinc-900">
            {confirming === "skip"
              ? "سيتم تخطي إرسال هذه العملية مع الإبقاء على أثرها المحلي حتى تُزامَن العمليات التالية."
              : `ستُحذف هذه العملية من الجهاز ويُلغى أثرها المحلي${dependents > 0 ? `، ومعها ${dependents} من العمليات المرتبطة بسجل أنشأته` : ""}.`}{" "}
            هل تريد المتابعة؟
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-secondary text-danger"
              disabled={busy}
              onClick={() => void run(confirming === "skip" ? skip : discard)}
            >
              {confirming === "skip" ? "تأكيد التخطي" : "تأكيد الحذف"}
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirming(null)}>
              إلغاء
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function layerLabel(active: boolean): string {
  return active ? "مفعّلة" : "غير متاحة";
}

function Diagnostics({ report }: { report: OfflineFirstReport | null }) {
  if (!report) {
    return <p className="text-muted">جارٍ فحص طبقات التخزين المحلي...</p>;
  }
  const layers = [
    ["IndexedDB", report.layers.indexedDb],
    ["localStorage", report.layers.localStorage],
    ["sessionStorage", report.layers.sessionStorage],
    ["عامل الخدمة / Cache", report.layers.serviceWorker && report.layers.cacheStorage],
    ["OPFS", report.layers.opfs],
    ["SQLite لسطح المكتب", report.layers.desktop.sqlite],
  ] as const;
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-surface-subtle p-4">
      <p className="font-medium text-foreground">تشخيص العمل دون اتصال</p>
      <p className="tabular-nums text-muted">
        النسخة: {report.instanceId} · القاعدة: {report.dbName}
      </p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {layers.map(([name, active]) => (
          <li key={name} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-foreground">{name}</span>
            <span className={active ? "font-medium text-foreground" : "text-muted"}>{layerLabel(active)}</span>
          </li>
        ))}
      </ul>
      {report.layers.desktop.skipped ? <p className="text-sm text-muted">{report.layers.desktop.skipped}</p> : null}
      <p className="tabular-nums text-foreground">
        بالانتظار: {report.pending} · فشلت: {report.failed}
        {report.lastSyncedAt ? ` · آخر مزامنة: ${report.lastSyncedAt}` : " · لم تُسجَّل مزامنة بعد"}
      </p>
      {report.failures.length > 0 ? (
        <ul className="space-y-1 text-sm text-danger">
          {report.failures.map((failure) => (
            <li key={failure}>{failure}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-foreground">عقد العمل المحلي مكتمل لهذه النسخة.</p>
      )}
    </div>
  );
}

export function SyncStatusBar({ compact = false }: { compact?: boolean }) {
  const { online, pending, failed, items, legacySales, settingsPending, message, syncNow, retryFailed, contract } = useOfflineSync();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  const parts = [
    !online ? "غير متصل" : pending + failed === 0 ? "متصل" : null,
    pending > 0 ? `${pending} بالانتظار` : null,
    failed > 0 ? `${failed} فشلت` : null,
  ].filter(Boolean);
  const label = parts.join(" · ");
  const total = pending + failed;
  const icon = !online ? WifiOff : failed > 0 ? CloudAlert : total > 0 ? CloudUpload : CloudCheck;

  return (
    <div className={cn("flex min-w-0 items-center gap-1 text-sm", !compact && "flex-wrap")}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`حالة المزامنة: ${label}`}
        title={label}
        className={cn(
          "btn-ghost min-w-0 gap-2 tabular-nums",
          failed > 0 ? "text-danger" : !online ? "text-warning" : total > 0 ? "text-foreground" : "text-muted",
        )}
      >
        <Icon icon={icon} size="sm" />
        <span role="status" className={cn("font-medium", compact && "max-w-48 truncate")}>{label}</span>
      </button>
      {compact ? null : (
        <button type="button" onClick={() => void syncNow()} className="btn-ghost">
          <Icon icon={RefreshCw} />
          مزامنة الآن
        </button>
      )}

      {/* The header's backdrop filter would otherwise clip a fixed dialog. */}
      {open
        ? createPortal(
            <Dialog title="حالة المزامنة" open onClose={close}>
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="tabular-nums text-foreground">
                    {online ? "متصل" : "غير متصل"} · بالانتظار: {pending} · فشلت: {failed}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn-secondary" disabled={failed === 0} onClick={() => void retryFailed()}>
                      إعادة محاولة الفاشل
                    </button>
                    <button type="button" className="btn-primary" onClick={() => void syncNow()}>
                      <Icon icon={RefreshCw} />
                      مزامنة الآن
                    </button>
                  </div>
                </div>
                <Diagnostics report={contract} />
                <StoragePersistence />
                {message ? <p role="status" className="text-zinc-900">{message}</p> : null}
                {legacySales > 0 ? (
                  <p className="tabular-nums text-zinc-900">فواتير محفوظة من إصدار سابق: {legacySales}</p>
                ) : null}
                {settingsPending ? <p className="text-zinc-900">تعديلات الإعدادات بانتظار الإرسال.</p> : null}
                {items.length > 0 ? (
                  <ul className="divide-y divide-zinc-200">
                    {items.map((item) => (
                      <QueueRow key={item.id} item={item} dependents={isFailed(item) ? withDependents(items, item.id).length - 1 : 0} />
                    ))}
                  </ul>
                ) : total === 0 ? (
                  <p className="py-6 text-center text-zinc-600">
                    {online ? "كل العمليات متزامنة." : "لا توجد عمليات بالانتظار. ما تسجّله الآن يُحفظ على الجهاز ويُرسل عند عودة الاتصال."}
                  </p>
                ) : null}
              </div>
            </Dialog>,
            document.body,
          )
        : null}
    </div>
  );
}
