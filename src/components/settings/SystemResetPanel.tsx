"use client";

import { FormEvent, useCallback, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

import { SettingsFeedback, SettingsSection } from "@/components/settings/SettingsSection";
import { SetupField } from "@/components/setup/SetupField";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { countUnsynced } from "@/lib/offline/reconnect-sync";
import { hydrateOfflineSales, pendingOfflineSales } from "@/lib/pos/offline-queue";
import { clearDeviceDataAndRestart, requestSystemReset } from "@/lib/setup/client";
import { RESET_CONFIRMATION, isResetConfirmed } from "@/lib/setup/validation";
import { useAppSync } from "@/providers/AppSyncProvider";

export function SystemResetPanel() {
  const { storeSettings, profile } = useAppSync();
  const isAdmin = profile.role === "admin";
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [keepProfiles, setKeepProfiles] = useState(true);
  const [localOnly, setLocalOnly] = useState(false);
  const [unsynced, setUnsynced] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const running = useRef(false);

  const close = useCallback(() => {
    if (!running.current) {
      setOpen(false);
    }
  }, []);

  function start() {
    setConfirmation("");
    setKeepProfiles(true);
    setLocalOnly(!storeSettings.setup_tracked);
    setError(null);
    setUnsynced(pendingOfflineSales().length);
    setOpen(true);
    void hydrateOfflineSales()
      .then(() => countUnsynced())
      .then(setUnsynced)
      .catch((cause: unknown) => console.warn("counting unsynced operations failed", cause));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || !isResetConfirmed(confirmation)) {
      return;
    }

    running.current = true;
    setPending(true);
    setError(null);
    try {
      if (!localOnly) {
        const result = await requestSystemReset(confirmation.trim(), keepProfiles);
        if (!result.ok) {
          if (result.code === "migration_missing") {
            setLocalOnly(true);
            setConfirmation("");
          }
          setError(result.error ?? "تعذر تصفير المنظومة.");
          running.current = false;
          setPending(false);
          return;
        }
      }
      await clearDeviceDataAndRestart(!localOnly && !keepProfiles);
    } catch (cause) {
      console.warn("system reset failed", cause);
      setError("انقطع الاتصال أثناء التصفير. أعد تحميل الصفحة للتحقق قبل المحاولة مجددًا.");
      running.current = false;
      setPending(false);
    }
  }

  const blocked = storeSettings.setup_tracked && !isAdmin;

  return (
    <SettingsSection
      title="تصفير المنظومة"
      description="يمسح البيانات ويعيد تشغيل المنظومة. نزّل نسخة احتياطية قبل المتابعة."
      action={
        <button type="button" disabled={blocked} onClick={start} className="btn-secondary">
          <Icon icon={RotateCcw} />
          تصفير المنظومة بالكامل
        </button>
      }
    >
      <p className="text-muted">
        {blocked
          ? "هذا الإجراء متاح لحساب المدير فقط."
          : storeSettings.setup_tracked
            ? "لا يمكن التراجع عن هذا الإجراء."
            : "تصفير قاعدة البيانات يتطلب الترحيل 018. المتاح حاليًا مسح بيانات هذا الجهاز فقط."}
      </p>

      <Dialog title="تصفير المنظومة بالكامل" open={open} onClose={close}>
        <form className="space-y-5" onSubmit={handleSubmit} noValidate>
          <p className="leading-7">
            {localOnly
              ? "ستُمسح بيانات هذا الجهاز فقط: التخزين المحلي والسلال المعلّقة والتفضيلات. تبقى بيانات قاعدة البيانات كما هي، ثم تفتح شاشة تسجيل الدخول."
              : "ستُحذف نهائيًا كل المنتجات والمبيعات والعملاء والديون والمصروفات والورديات والمشتريات، وتُمسح بيانات هذا الجهاز. لا يمكن التراجع عن ذلك."}
          </p>

          {unsynced > 0 ? (
            <p role="alert" className="rounded-xl bg-surface-raised px-4 py-3 font-medium">
              ستضيع فواتير محفوظة على هذا الجهاز لم تُزامن بعد:{" "}
              <span className="tabular-nums">{unsynced}</span>
            </p>
          ) : null}

          {localOnly ? null : (
            <fieldset className="space-y-2">
              <legend className="mb-2 font-medium">حسابات المستخدمين</legend>
              {[
                { keep: true, label: "الإبقاء على الحسابات الحالية والعودة إلى تسجيل الدخول" },
                { keep: false, label: "حذف الحسابات وبدء الإعداد الأول" },
              ].map((option) => (
                <label key={option.label} className="flex min-h-11 cursor-pointer items-center gap-3">
                  <input
                    type="radio"
                    name="reset-profiles"
                    checked={keepProfiles === option.keep}
                    disabled={pending}
                    onChange={() => setKeepProfiles(option.keep)}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
          )}

          <SetupField
            label={`اكتب «${RESET_CONFIRMATION}» للتأكيد`}
            placeholder={RESET_CONFIRMATION}
            autoComplete="off"
            value={confirmation}
            disabled={pending}
            onChange={(event) => setConfirmation(event.target.value)}
          />

          <SettingsFeedback error={error} />

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" disabled={pending} onClick={close} className="btn-secondary">
              إلغاء
            </button>
            <button
              type="submit"
              disabled={pending || !isResetConfirmed(confirmation)}
              className="btn-primary"
            >
              {pending ? "جارٍ التصفير..." : localOnly ? "مسح بيانات الجهاز" : "تأكيد التصفير النهائي"}
            </button>
          </div>
        </form>
      </Dialog>
    </SettingsSection>
  );
}
