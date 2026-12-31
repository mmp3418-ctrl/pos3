"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, RotateCw, Store } from "lucide-react";

import { SettingsFeedback } from "@/components/settings/SettingsSection";
import { SetupResultView } from "@/components/setup/SetupResultView";
import { ActivityStep, AdminStep, DetailsStep, LogoStep } from "@/components/setup/SetupSteps";
import { Icon } from "@/components/ui/Icon";
import type { DualWriteResult } from "@/lib/dual-write-settings";
import { hydrateLocalSettings } from "@/lib/settings/local-store";
import type { SetupAccess } from "@/lib/setup/access";
import { fetchSetupStatus, submitSetup } from "@/lib/setup/client";
import {
  BUSINESS_CATEGORIES,
  hasErrors,
  validateActivity,
  validateAdminSetup,
  validateStoreDetails,
  validateStoreSetup,
  type AdminSetupInput,
  type FieldErrors,
  type StoreSetupInput,
} from "@/lib/setup/validation";
import { validateLogoFile } from "@/lib/uploads/logo";
import { cn } from "@/lib/utils";

const STORE_STEPS = ["نشاط المحل", "بيانات المحل", "شعار المحل"] as const;
const EMPTY_ADMIN: AdminSetupInput = { full_name: "", username: "", password: "", confirm_password: "" };
const EMPTY_STORE: StoreSetupInput = {
  category: "",
  custom_activity: "",
  store_name: "",
  phone: "",
  address: "",
  currency_code: "LYD",
  tax_rate: "0",
};
const NETWORK_ERROR = "تعذر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.";

type Logo = { file: File; url: string };

function leaveSetup() {
  window.location.replace("/login");
}

/** Refills the form from an onboarding attempt that never reached the database. */
async function readUnsyncedDraft(): Promise<StoreSetupInput | null> {
  const record = await hydrateLocalSettings();
  if (!record?.pending_db_sync || record.pending.setup_completed !== true) {
    return null;
  }
  const text = (key: string) => {
    const value = record.settings[key];
    return typeof value === "string" ? value : "";
  };
  const activity = text("business_activity");
  const known = BUSINESS_CATEGORIES.find((entry) => entry.label === activity);
  const tax = record.settings.tax_rate;
  return {
    category: known?.id ?? (activity ? "other" : ""),
    custom_activity: known ? "" : activity,
    store_name: text("store_name"),
    phone: text("phone"),
    address: text("address"),
    currency_code: text("currency_code") || "LYD",
    tax_rate: typeof tax === "number" ? String(tax > 1 ? tax : tax * 100) : "0",
  };
}

export function SetupWizard() {
  const [status, setStatus] = useState<SetupAccess | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [store, setStore] = useState<StoreSetupInput>(EMPTY_STORE);
  const [admin, setAdmin] = useState<AdminSetupInput>(EMPTY_ADMIN);
  const [storeErrors, setStoreErrors] = useState<FieldErrors<keyof StoreSetupInput>>({});
  const [adminErrors, setAdminErrors] = useState<FieldErrors<keyof AdminSetupInput>>({});
  const [logo, setLogo] = useState<Logo | null>(null);
  const [logoError, setLogoError] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState<DualWriteResult | null>(null);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const needsAdmin = status !== "store";
  const steps = needsAdmin ? [...STORE_STEPS, "حساب المدير"] : [...STORE_STEPS];
  const lastStep = steps.length - 1;

  const load = useCallback(async () => {
    try {
      const next = await fetchSetupStatus();
      if (next === "done") {
        leaveSetup();
        return;
      }
      const draft = await readUnsyncedDraft();
      if (draft) {
        setStore((current) => (current.store_name ? current : draft));
      }
      setStatus(next);
    } catch (cause) {
      console.warn("setup status failed", cause);
      const message = cause instanceof Error && cause.name === "Error" ? cause.message : NETWORK_ERROR;
      setLoadError(message);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    return () => {
      if (logo) {
        URL.revokeObjectURL(logo.url);
      }
    };
  }, [logo]);

  function goTo(next: number) {
    setError(null);
    setStep(next);
    headingRef.current?.focus();
  }

  async function selectLogo(file: File) {
    const check = await validateLogoFile(file);
    if (!check.ok) {
      setLogoError(check.error);
      return;
    }
    setLogoError(undefined);
    setLogo({ file, url: URL.createObjectURL(file) });
  }

  async function finish() {
    if (!status || submitting.current) {
      return;
    }

    const validated = validateStoreSetup(store);
    if (!validated.ok) {
      setStoreErrors(validated.errors);
      goTo(hasErrors(validateActivity(store)) ? 0 : 1);
      return;
    }
    const checked = needsAdmin ? validateAdminSetup(admin) : { ok: true as const, values: null };
    setAdminErrors(checked.ok || !needsAdmin ? {} : checked.errors);
    if (!checked.ok) {
      goTo(lastStep);
      return;
    }

    submitting.current = true;
    setPending(true);
    setError(null);

    const result = await submitSetup(validated.values, checked.values, logo?.file ?? null);
    if (!result.ok && result.step === "done") {
      leaveSetup();
      return;
    }
    if (result.ok) {
      setFinished(result.saved);
    } else if (result.step === "logo") {
      goTo(2);
      setLogoError(result.error);
    } else {
      setError(result.error);
    }

    submitting.current = false;
    setPending(false);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === lastStep) {
      void finish();
      return;
    }
    const errors = step === 0 ? validateActivity(store) : step === 1 ? validateStoreDetails(store) : {};
    setStoreErrors(errors);
    if (!hasErrors(errors)) {
      goTo(step + 1);
    }
  }

  const validatedStore = validateStoreSetup(store);
  const storeProps = {
    values: store,
    errors: storeErrors,
    onChange: (key: keyof StoreSetupInput, value: string) => {
      setStore((current) => ({ ...current, [key]: value }));
      setStoreErrors((current) => ({ ...current, [key]: undefined }));
    },
  };

  return (
    <section className="app-card w-full max-w-xl p-6 sm:p-10">
      <div className="flex items-center gap-3">
        <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Icon icon={Store} />
        </span>
        <h1 className="text-lg font-semibold text-foreground">إعداد المنظومة</h1>
      </div>

      <div className="mt-8">
        {loadError ? (
          <div className="space-y-5">
            <SettingsFeedback error={loadError} />
            <button
              type="button"
              onClick={() => {
                setLoadError(null);
                void load();
              }}
              className="btn-secondary"
            >
              <Icon icon={RotateCw} />
              إعادة المحاولة
            </button>
          </div>
        ) : !status ? (
          <div role="status" className="min-h-72 space-y-4">
            <p className="text-muted">جارٍ تجهيز الإعداد...</p>
            <div aria-hidden="true" className="grid grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((slot) => (
                <div key={slot} className="h-14 animate-pulse rounded-xl bg-surface-raised" />
              ))}
            </div>
          </div>
        ) : finished ? (
          <SetupResultView initial={finished} onEdit={() => setFinished(null)} />
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <ol className={cn("grid gap-2", steps.length === 4 ? "grid-cols-4" : "grid-cols-3")} aria-label="خطوات الإعداد">
              {steps.map((label, index) => (
                <li key={label} aria-current={index === step ? "step" : undefined}>
                  <span
                    className={cn(
                      "block h-1.5 rounded-full transition-colors",
                      index <= step ? "bg-primary" : "bg-surface-raised",
                    )}
                  />
                  <span className="sr-only">{label}</span>
                </li>
              ))}
            </ol>
            <p className="mt-5 text-muted">
              الخطوة <span className="tabular-nums">{step + 1}</span> من{" "}
              <span className="tabular-nums">{steps.length}</span>
            </p>
            <h2 ref={headingRef} tabIndex={-1} className="mt-1 text-2xl font-semibold text-foreground outline-none focus-visible:shadow-none">
              {steps[step]}
            </h2>

            <div className="mt-6 min-h-72">
              {step === 0 ? <ActivityStep {...storeProps} /> : null}
              {step === 1 ? <DetailsStep {...storeProps} /> : null}
              {step === 2 ? (
                <LogoStep
                  previewUrl={logo?.url ?? null}
                  storeName={store.store_name}
                  activity={validatedStore.ok ? validatedStore.values.business_activity : ""}
                  error={logoError}
                  onSelect={(file) => void selectLogo(file)}
                  onRemove={() => {
                    setLogo(null);
                    setLogoError(undefined);
                  }}
                />
              ) : null}
              {step === 3 && needsAdmin ? (
                <AdminStep
                  values={admin}
                  errors={adminErrors}
                  onChange={(key, value) => {
                    setAdmin((current) => ({ ...current, [key]: value }));
                    setAdminErrors((current) => ({ ...current, [key]: undefined }));
                  }}
                />
              ) : null}
            </div>

            <div className="mt-6 space-y-4">
              <SettingsFeedback error={error} />
              <div className="flex flex-wrap items-center justify-between gap-3">
                {step > 0 ? (
                  <button type="button" disabled={pending} onClick={() => goTo(step - 1)} className="btn-ghost">
                    <Icon icon={ArrowRight} />
                    السابق
                  </button>
                ) : (
                  <span />
                )}
                <button type="submit" disabled={pending} className="btn-primary">
                  {step < lastStep ? (
                    <>
                      {step === 2 && !logo ? "تخطي" : "التالي"}
                      <Icon icon={ArrowLeft} />
                    </>
                  ) : (
                    <>
                      <Icon icon={Check} />
                      {pending ? "جارٍ الحفظ..." : "إنهاء الإعداد"}
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
