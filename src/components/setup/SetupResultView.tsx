"use client";

import { useCallback, useEffect, useState } from "react";
import { RotateCw } from "lucide-react";

import { SettingsFeedback } from "@/components/settings/SettingsSection";
import { Icon } from "@/components/ui/Icon";
import { readPosSession } from "@/lib/auth/pos-session";
import {
  DUAL_WRITE_RETRY_MS,
  describeDualWrite,
  discardPendingLogo,
  flushPendingSettings,
  hasPendingLogo,
  type DualWriteResult,
} from "@/lib/dual-write-settings";
import { ensureOnline, isOnline } from "@/lib/offline/connectivity";
import { hydrateWithin } from "@/lib/sync/hydrate";

export function SetupResultView({
  initial,
  onEdit,
}: {
  initial: DualWriteResult;
  onEdit: () => void;
}) {
  const [result, setResult] = useState(initial);
  const [retrying, setRetrying] = useState(false);
  const [entering, setEntering] = useState(false);
  const waiting = result.status === "local_only";
  const adminPending = result.status === "local_only" && result.adminPending;

  const retry = useCallback(async () => {
    setRetrying(true);
    await ensureOnline();
    const next = await flushPendingSettings();
    setRetrying(false);
    setResult(next ?? { status: "both" });
  }, []);

  useEffect(() => {
    if (!waiting) {
      return;
    }
    const run = () => {
      if (navigator.onLine) {
        void retry();
      }
    };
    window.addEventListener("online", run);
    window.addEventListener("focus", run);
    const timer = window.setInterval(run, DUAL_WRITE_RETRY_MS);
    return () => {
      window.removeEventListener("online", run);
      window.removeEventListener("focus", run);
      window.clearInterval(timer);
    };
  }, [retry, waiting]);

  async function enter() {
    setEntering(true);
    const user = readPosSession()?.user;
    if (user && isOnline()) {
      await hydrateWithin(user);
    }
    window.location.replace("/");
  }

  return (
    <div className="space-y-5">
      <div className="break-words">
        <SettingsFeedback {...describeDualWrite(result)} />
      </div>
      {waiting ? (
        <p className="text-muted">
          {adminPending
            ? "لم يُنشأ حساب المدير بعد. سنعيد المحاولة تلقائيًا ما دامت هذه الصفحة مفتوحة."
            : "سنعيد محاولة الحفظ في قاعدة البيانات تلقائيًا."}
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
        {adminPending ? null : (
          <button type="button" disabled={entering} onClick={() => void enter()} className="btn-primary w-full">
            {entering ? "جارٍ التحميل..." : "متابعة"}
          </button>
        )}
        {waiting ? (
          <button
            type="button"
            disabled={retrying}
            onClick={() => void retry()}
            className={adminPending ? "btn-primary w-full" : "btn-secondary w-full"}
          >
            <Icon icon={RotateCw} />
            {retrying ? "جارٍ إعادة المحاولة..." : "إعادة المحاولة الآن"}
          </button>
        ) : null}
        {waiting && hasPendingLogo() ? (
          <button
            type="button"
            disabled={retrying}
            onClick={() => {
              discardPendingLogo();
              void retry();
            }}
            className="btn-ghost w-full"
          >
            المتابعة دون الشعار
          </button>
        ) : null}
        {adminPending ? (
          <button type="button" disabled={retrying} onClick={onEdit} className="btn-ghost w-full">
            تعديل البيانات
          </button>
        ) : null}
      </div>
    </div>
  );
}
