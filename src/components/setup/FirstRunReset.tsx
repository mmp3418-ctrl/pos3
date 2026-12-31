"use client";

import { FormEvent, useCallback, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

import { SettingsFeedback } from "@/components/settings/SettingsSection";
import { SetupField } from "@/components/setup/SetupField";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { resetForFirstRun } from "@/lib/setup/client";
import { FIRST_RUN_RESET_CONFIRMATION, isFirstRunResetConfirmed } from "@/lib/setup/validation";

export function FirstRunReset() {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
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
    setError(null);
    setOpen(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || !isFirstRunResetConfirmed(confirmation)) {
      return;
    }

    running.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await resetForFirstRun(confirmation);
      if (!result.ok) {
        setError(result.error);
        running.current = false;
        setPending(false);
      }
    } catch (cause) {
      console.warn("first-run reset failed", cause);
      setError("تعذر مسح بيانات هذا الجهاز. أعد المحاولة.");
      running.current = false;
      setPending(false);
    }
  }

  return (
    <div className="mt-6 border-t border-border pt-5">
      <button type="button" onClick={start} className="btn-ghost w-full">
        <Icon icon={RotateCcw} />
        إعادة ضبط المنظومة لأول مرة
      </button>

      <Dialog title="إعادة ضبط المنظومة لأول مرة" open={open} onClose={close}>
        <form className="space-y-5" onSubmit={handleSubmit} noValidate>
          <p className="leading-7 text-foreground">
            سيُمسح التخزين المحلي لهذا الجهاز: الجلسة، والطابور غير المتزامن، وذاكرة النسخ السابقة. تبقى بيانات قاعدة
            البيانات كما هي. إن وُجد حساب مدير تُفتح شاشة الدخول، وإلا يبدأ الإعداد الأول.
          </p>
          <SetupField
            label={`اكتب «${FIRST_RUN_RESET_CONFIRMATION}» للتأكيد`}
            placeholder={FIRST_RUN_RESET_CONFIRMATION}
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
            <button type="submit" disabled={pending || !isFirstRunResetConfirmed(confirmation)} className="btn-primary">
              {pending ? "جارٍ المسح..." : "تأكيد إعادة الضبط"}
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
