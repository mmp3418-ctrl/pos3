"use client";

import { FormEvent, useCallback, useRef, useState } from "react";
import { navigate } from "@/lib/navigation/client";
import {
  Check,
  DatabaseBackup,
  ImageIcon,
  Printer,
  ReceiptText,
  SlidersHorizontal,
  Store,
  Upload,
  Users,
  type LucideIcon,
} from "lucide-react";

import { ALLOW_USER_MANAGEMENT } from "@/config/productionFlags";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  SettingsFeedback,
  SettingsField,
  SettingsSection,
  SettingsToggle,
} from "@/components/settings/SettingsSection";
import { SyncStatusBar } from "@/components/offline/SyncStatusBar";
import { BackupPanel } from "@/components/settings/BackupPanel";
import { OfflineQueuePanel } from "@/components/settings/OfflineQueuePanel";
import { EnvironmentSelfCheck } from "@/components/settings/EnvironmentSelfCheck";
import { HardwareSettingsTab } from "@/components/settings/HardwareSettingsTab";
import { InvoicePreviewPanel } from "@/components/settings/InvoicePreviewPanel";
import { ModulesSettingsPanel } from "@/components/settings/ModulesSettingsPanel";
import { OperationsSettingsPanel } from "@/components/settings/OperationsSettingsPanel";
import { SystemResetPanel } from "@/components/settings/SystemResetPanel";
import { ThemeSwitcher } from "@/components/settings/ThemeSwitcher";
import { UsersSettingsPanel } from "@/components/settings/UsersSettingsPanel";
import {
  loadStoreSettings,
  validateStoreSettings,
  withSettingsDefaults,
  type DiscountMode,
  type LiveStoreSettings,
  type StoreSettingsUpdate,
} from "@/lib/data/settings";
import { describeDualWrite, saveStoreAndAdminDualWrite } from "@/lib/dual-write-settings";
import { MAX_ACTIVITY_LENGTH, MAX_RECEIPT_COPIES } from "@/lib/settings/options";
import { changedSettings, mergeSettingsForm } from "@/lib/settings/reconcile";
import { uploadStoreLogo } from "@/lib/uploads/upload-logo";
import { createClient } from "@/lib/supabase/client";
import { writeModuleCache } from "@/lib/cache/session-cache";
import {
  resolveSettingsTab,
  settingsTabHref,
  type SettingsTab,
} from "@/lib/settings/tabs";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";

const TABS: Array<{ id: SettingsTab; label: string; icon: LucideIcon }> = [
  { id: "entity", label: "المنشأة", icon: Store },
  { id: "invoices", label: "إعدادات الفواتير", icon: ReceiptText },
  { id: "operations", label: "التشغيل", icon: SlidersHorizontal },
  { id: "hardware", label: "الأجهزة والطابعات", icon: Printer },
  { id: "users", label: "المستخدمون والصلاحيات", icon: Users },
  { id: "system", label: "النظام", icon: DatabaseBackup },
];

type TextKey =
  | "business_activity"
  | "phone"
  | "address"
  | "receipt_header"
  | "receipt_footer"
  | "invoice_header"
  | "invoice_footer";

type ToggleKey =
  | "show_discount_on_invoice"
  | "show_tax_on_invoice"
  | "show_sku_on_receipt"
  | "auto_print_receipt";

const INVOICE_TEXT_FIELDS: Array<[TextKey, string]> = [
  ["receipt_header", "ترويسة الإيصال"],
  ["receipt_footer", "تذييل الإيصال"],
  ["invoice_header", "ترويسة فاتورة A4"],
  ["invoice_footer", "تذييل فاتورة A4"],
];

const INVOICE_TOGGLES: Array<[ToggleKey, string]> = [
  ["show_discount_on_invoice", "إظهار سطر الخصم"],
  ["show_tax_on_invoice", "إظهار سطر الضريبة"],
  ["show_sku_on_receipt", "إظهار رمز الصنف أو الباركود"],
  ["auto_print_receipt", "طباعة الإيصال تلقائيًا بعد البيع"],
];

const COPY_CHOICES = Array.from({ length: MAX_RECEIPT_COPIES }, (_, index) => index + 1);

export function SettingsWorkspace({
  initial,
  initialTab,
}: {
  initial: LiveStoreSettings;
  initialTab?: string;
}) {
  const { profile } = useAppSync();
  const [tab, setTab] = useState<SettingsTab>(() => resolveSettingsTab(initialTab));
  const [shownTab, setShownTab] = useState(initialTab);
  if (shownTab !== initialTab) {
    setShownTab(initialTab);
    setTab(resolveSettingsTab(initialTab));
  }
  const [form, setForm] = useState(() => withSettingsDefaults(initial));
  const loaded = useRef(form);
  const saving = useRef(false);
  const refreshTicket = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [logoPending, setLogoPending] = useState(false);

  const refresh = useCallback(async () => {
    const ticket = ++refreshTicket.current;
    try {
      const next = await loadStoreSettings(createClient());
      const before = loaded.current;
      const known = Boolean(before.store_name) && !before.uninitialized;
      if (ticket !== refreshTicket.current || (next.uninitialized && known)) {
        return;
      }
      writeModuleCache("settings", next);
      loaded.current = next;
      // Input typed since the last load survives a background refresh.
      setForm((current) => (known ? mergeSettingsForm(current, before, next) : next));
    } catch {
      setError("تعذر تحديث إعدادات المتجر.");
    }
  }, []);

  useDomainSync(["settings"], refresh);

  async function persist(settings: StoreSettingsUpdate) {
    const result = await saveStoreAndAdminDualWrite({ settings });
    if (result.status !== "failed") {
      loaded.current = { ...loaded.current, ...settings } as LiveStoreSettings;
      setForm((current) => ({ ...current, ...settings }));
      // A read that began before this save would bring the old values back.
      void refresh();
    }
    const feedback = describeDualWrite(result);
    setError(feedback.error ?? null);
    setSuccess(feedback.success ?? null);
  }

  async function save(event: FormEvent<HTMLFormElement>, settings: StoreSettingsUpdate) {
    event.preventDefault();
    if (saving.current) {
      return;
    }

    setError(null);
    setSuccess(null);
    if (!loaded.current.store_name || loaded.current.uninitialized) {
      setError("لم تُحمَّل إعدادات المتجر بعد. تحقق من الاتصال ثم أعد المحاولة.");
      void refresh();
      return;
    }
    const { changes, error: erased } = changedSettings(settings, loaded.current);
    const invalid = validateStoreSettings(changes);
    if (invalid || erased) {
      setError(invalid ?? erased);
      return;
    }
    if (Object.keys(changes).length === 0) {
      setSuccess("لا توجد تغييرات للحفظ.");
      return;
    }

    saving.current = true;
    setPending(true);
    try {
      await persist(changes);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ الإعدادات.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  function saveEntity(event: FormEvent<HTMLFormElement>) {
    void save(event, {
      store_name: form.store_name.trim(),
      phone: form.phone,
      address: form.address,
      currency_code: form.currency_code.toUpperCase(),
      low_stock_threshold: form.low_stock_threshold,
      barcode_prefix: form.barcode_prefix.toUpperCase(),
      business_activity: form.business_activity?.trim() || null,
    });
  }

  function saveInvoices(event: FormEvent<HTMLFormElement>) {
    void save(event, {
      receipt_header: form.receipt_header,
      receipt_footer: form.receipt_footer,
      invoice_header: form.invoice_header,
      invoice_footer: form.invoice_footer,
      show_tax_on_invoice: form.show_tax_on_invoice,
      show_discount_on_invoice: form.show_discount_on_invoice,
      default_discount_type: form.default_discount_type,
      auto_print_receipt: form.auto_print_receipt,
      invoice_prefix: form.invoice_prefix.toUpperCase(),
      receipt_copies: form.receipt_copies,
      show_sku_on_receipt: form.show_sku_on_receipt,
    });
  }

  async function handleLogoChange(file: File | undefined) {
    if (!file || logoPending) {
      return;
    }

    setLogoPending(true);
    setError(null);
    setSuccess(null);

    try {
      const uploaded = await uploadStoreLogo(createClient(), file);
      if (!uploaded.ok) {
        setError(uploaded.error);
        return;
      }
      setForm((current) => ({ ...current, logo_url: uploaded.url }));
      await persist({ logo_url: uploaded.url });
    } catch (cause) {
      console.warn("logo change failed", cause);
      setError(cause instanceof Error ? cause.message : "تعذر رفع الشعار.");
    } finally {
      setLogoPending(false);
    }
  }

  function textField(key: TextKey, label: string, className?: string) {
    return (
      <SettingsField key={key} label={label} className={className}>
        <input
          value={form[key] ?? ""}
          maxLength={key === "business_activity" ? MAX_ACTIVITY_LENGTH : undefined}
          onChange={(event) =>
            setForm((current) => ({ ...current, [key]: event.target.value }))
          }
          className="app-field"
        />
      </SettingsField>
    );
  }

  const saveBar = (
    <div className="flex flex-wrap items-center gap-4">
      <button type="submit" disabled={pending} className="btn-primary active:scale-[0.98]">
        <Icon icon={Check} />
        {pending ? "جارٍ الحفظ..." : "حفظ التغييرات"}
      </button>
      <SettingsFeedback error={error} success={success} />
    </div>
  );

  return (
    <div className="settings-workspace mx-auto max-w-5xl space-y-6">
      <PageHeader title="الإعدادات" action={<SyncStatusBar />} />

      <div
        className="flex gap-6 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--border)] [scrollbar-width:none]"
        role="tablist"
        aria-label="أقسام الإعدادات"
      >
        {TABS.filter((item) => item.id !== "users" || ALLOW_USER_MANAGEMENT).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => {
              setTab(item.id);
              setError(null);
              setSuccess(null);
              navigate(settingsTabHref(item.id), { replace: true });
            }}
            className={`inline-flex min-h-12 shrink-0 items-center gap-2.5 border-b-2 text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 ${
              tab === item.id
                ? "border-primary text-zinc-900"
                : "border-transparent text-zinc-500 hover:text-zinc-900"
            }`}
          >
            <Icon icon={item.icon} />
            {item.label}
          </button>
        ))}
      </div>

      {tab === "entity" ? (
        <>
          <form className="space-y-6" onSubmit={saveEntity} noValidate>
            <SettingsSection title="بيانات المنشأة" description="تظهر في الفواتير والإيصالات الجديدة.">
              <div className="mb-6 flex flex-wrap items-center gap-4">
                {form.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={form.logo_url}
                    alt={form.store_name}
                    width={64}
                    height={64}
                    className="print-paper size-16 rounded-xl border border-zinc-200/80 bg-white object-contain"
                  />
                ) : (
                  <div
                    role="img"
                    aria-label="بلا شعار"
                    className="flex size-16 items-center justify-center rounded-xl bg-zinc-100 text-zinc-500"
                  >
                    <Icon icon={ImageIcon} />
                  </div>
                )}
                <div className="space-y-2">
                  <label className="btn-secondary cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-900/15">
                    <Icon icon={Upload} />
                    {logoPending ? "جارٍ الرفع..." : form.logo_url ? "تغيير الشعار" : "رفع الشعار"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      disabled={logoPending}
                      onChange={(event) => {
                        void handleLogoChange(event.target.files?.[0]);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  <p className="text-zinc-500">صورة JPG أو PNG أو WebP</p>
                </div>
              </div>
              <div className="grid gap-5 md:grid-cols-2">
                <SettingsField label="اسم المنشأة">
                  <input
                    value={form.store_name}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, store_name: event.target.value }))
                    }
                    className="app-field"
                  />
                </SettingsField>
                {textField("business_activity", "نشاط المحل")}
                {textField("phone", "الهاتف")}
                {textField("address", "العنوان")}
              </div>
            </SettingsSection>

            <SettingsSection title="العملة والمخزون">
              <div className="grid gap-5 md:grid-cols-3">
                <SettingsField label="العملة">
                  <input
                    dir="ltr"
                    value={form.currency_code}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, currency_code: event.target.value }))
                    }
                    className="app-field tabular-nums font-medium"
                  />
                </SettingsField>
                <SettingsField label="حد المخزون المنخفض">
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    value={String(form.low_stock_threshold)}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        low_stock_threshold: Number.parseFloat(event.target.value),
                      }))
                    }
                    className="app-field tabular-nums font-medium"
                  />
                </SettingsField>
                <SettingsField label="بادئة الباركود">
                  <input
                    dir="ltr"
                    value={form.barcode_prefix}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, barcode_prefix: event.target.value }))
                    }
                    className="app-field tabular-nums font-medium"
                  />
                </SettingsField>
              </div>
            </SettingsSection>
            {saveBar}
          </form>

          <ThemeSwitcher />
          <ModulesSettingsPanel />
        </>
      ) : null}

      {tab === "invoices" ? (
        <>
          <form className="settings-invoices-form space-y-6" onSubmit={saveInvoices} noValidate>
            <SettingsSection title="نصوص الفاتورة">
              <div className="grid gap-5 md:grid-cols-2">
                {INVOICE_TEXT_FIELDS.map(([key, label]) => textField(key, label))}
              </div>
            </SettingsSection>
            <SettingsSection title="الترقيم والطباعة">
              <div className="grid items-start gap-5 md:grid-cols-3">
                <SettingsField label="بادئة رقم الفاتورة">
                  <input
                    dir="ltr"
                    value={form.invoice_prefix}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, invoice_prefix: event.target.value }))
                    }
                    className="app-field tabular-nums font-medium"
                  />
                </SettingsField>
                <SettingsField label="الخصم الافتراضي">
                  <select
                    value={form.default_discount_type}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        default_discount_type: event.target.value as DiscountMode,
                      }))
                    }
                    className="app-field"
                  >
                    <option value="amount">مبلغ ثابت</option>
                    <option value="percent">نسبة مئوية</option>
                  </select>
                </SettingsField>
                <SettingsField label="عدد نسخ الإيصال">
                  <select
                    value={String(form.receipt_copies)}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, receipt_copies: Number(event.target.value) }))
                    }
                    className="app-field tabular-nums"
                  >
                    {COPY_CHOICES.map((count) => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ))}
                  </select>
                </SettingsField>
              </div>
              <div className="mt-5 divide-y divide-zinc-100 border-t border-zinc-200/80 pt-2">
                {INVOICE_TOGGLES.map(([key, label]) => (
                  <SettingsToggle
                    key={key}
                    label={label}
                    checked={form[key]}
                    onChange={(checked) => setForm((current) => ({ ...current, [key]: checked }))}
                  />
                ))}
              </div>
              {form.show_tax_on_invoice && !form.tax_enabled ? (
                <p className="mt-2 text-muted">يظهر سطر الضريبة بعد تفعيل الضريبة من قسم التشغيل.</p>
              ) : null}
            </SettingsSection>
            {saveBar}
          </form>
          <InvoicePreviewPanel settings={form} />
        </>
      ) : null}

      {tab === "operations" ? <OperationsSettingsPanel /> : null}
      {tab === "hardware" ? <HardwareSettingsTab /> : null}
      {tab === "users" && ALLOW_USER_MANAGEMENT ? (
        profile.role === "admin" ? (
          <UsersSettingsPanel actorId={profile.id} />
        ) : (
          <SettingsSection title="المستخدمون والصلاحيات">
            <p className="text-muted">إدارة المستخدمين متاحة لحساب المدير فقط.</p>
          </SettingsSection>
        )
      ) : null}
      {tab === "system" ? (
        <>
          <OfflineQueuePanel />
          <BackupPanel />
          <EnvironmentSelfCheck />
          <SystemResetPanel />
        </>
      ) : null}
    </div>
  );
}
