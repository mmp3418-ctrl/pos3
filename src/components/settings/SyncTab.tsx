"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { secondaryButton } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";
import { formatDateTime } from "@/lib/dates";
import { syncNow } from "@/lib/sync";
import { deviceId, readOutbox, readSyncStatus, subscribeSyncStatus } from "@/lib/syncEngine";
import { syncFailureText, type SyncOpType } from "@/lib/sync-logic";

const OP_LABELS: Record<SyncOpType, string> = {
  sale: "فاتورة بيع",
  return: "مرتجع",
  product_upsert: "حفظ منتج",
  product_delete: "حذف منتج",
  purchase: "فاتورة مشتريات",
  expense_upsert: "حفظ مصروف",
  expense_delete: "حذف مصروف",
  settings: "الإعدادات",
  user_upsert: "مستخدم",
};

function snapshot() {
  return { ...readSyncStatus(), queue: readOutbox() };
}

export function SyncTab({ onNotice }: { onNotice: (message: string) => void }) {
  const [state, setState] = useState(snapshot);
  const [busy, setBusy] = useState(false);

  useEffect(() => subscribeSyncStatus(() => setState(snapshot())), []);

  async function sync() {
    setBusy(true);
    try {
      await syncNow();
      const next = snapshot();
      setState(next);
      onNotice(
        !next.online
          ? "لا يوجد اتصال بالإنترنت."
          : next.pending === 0
            ? "كل العمليات مرفوعة والبيانات محدّثة."
            : `بقيت ${next.pending} عملية في الانتظار.`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto">
      <section className="rounded-2xl border border-line bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">حالة هذا الجهاز</h2>
          <button type="button" disabled={busy} onClick={() => void sync()} className={secondaryButton}>
            <Icon icon={RefreshCw} />
            {busy ? "جارٍ المزامنة..." : "مزامنة الآن"}
          </button>
        </div>
        <dl className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-muted">الإنترنت</dt>
            <dd className="mt-1 text-lg font-semibold">{state.online ? "متصل" : "غير متصل"}</dd>
          </div>
          <div>
            <dt className="text-muted">عمليات في الانتظار</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{state.pending}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted">معرّف الجهاز</dt>
            <dd className="mt-1 truncate text-start tabular-nums" title={deviceId()}>
              <bdi dir="ltr">{deviceId()}</bdi>
            </dd>
          </div>
        </dl>
      </section>
      <section className="rounded-2xl border border-line bg-card">
        <h2 className="border-b border-line px-4 py-4 text-base font-semibold sm:px-5">قائمة الانتظار</h2>
        {state.queue.length === 0 ? (
          <p className="px-5 py-12 text-center text-muted">لا توجد عمليات معلّقة.</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {state.queue.map((item) => (
              <li key={item.op_key} className="px-4 py-3 sm:px-5">
                <p className="font-medium">{OP_LABELS[item.type]}</p>
                <p className="mt-0.5 tabular-nums text-muted">
                  {formatDateTime(item.created_at)} · المحاولات {item.attempts}
                </p>
                {item.last_error ? <p className="mt-1">{syncFailureText(item.last_error)}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
