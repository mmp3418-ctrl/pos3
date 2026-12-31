"use client";

import {
  Check,
  Coffee,
  Gem,
  ImageIcon,
  Pill,
  Shirt,
  ShoppingBasket,
  Smartphone,
  Store,
  Upload,
  type LucideIcon,
} from "lucide-react";

import { SetupField } from "@/components/setup/SetupField";
import { Icon } from "@/components/ui/Icon";
import { PASSWORD_HINT } from "@/lib/auth/pos-user";
import { MAX_ACTIVITY_LENGTH } from "@/lib/settings/options";
import {
  BUSINESS_CATEGORIES,
  SETUP_CURRENCIES,
  type AdminSetupInput,
  type FieldErrors,
  type StoreSetupInput,
} from "@/lib/setup/validation";

type CategoryId = (typeof BUSINESS_CATEGORIES)[number]["id"];

const CATEGORY_ICONS: Record<CategoryId, LucideIcon> = {
  grocery: ShoppingBasket,
  clothing: Shirt,
  electronics: Smartphone,
  accessories: Gem,
  restaurant: Coffee,
  pharmacy: Pill,
  other: Store,
};

type StoreStepProps = {
  values: StoreSetupInput;
  errors: FieldErrors<keyof StoreSetupInput>;
  onChange: (key: keyof StoreSetupInput, value: string) => void;
};

export function ActivityStep({ values, errors, onChange }: StoreStepProps) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3" role="group" aria-label="نشاط المحل">
        {BUSINESS_CATEGORIES.map((category) => {
          const selected = values.category === category.id;
          return (
            <button
              key={category.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange("category", category.id)}
              className="choice-tile min-h-14"
            >
              <Icon icon={CATEGORY_ICONS[category.id]} />
              <span className="min-w-0 flex-1">{category.label}</span>
              {selected ? <Icon icon={Check} size="sm" className="text-primary" /> : null}
            </button>
          );
        })}
      </div>
      {errors.category ? (
        <p role="alert" className="field-error">
          {errors.category}
        </p>
      ) : null}
      {values.category === "other" ? (
        <SetupField
          label="اكتب نشاط المحل"
          placeholder="مثال: مكتبة وأدوات مكتبية"
          maxLength={MAX_ACTIVITY_LENGTH}
          autoFocus
          value={values.custom_activity}
          error={errors.custom_activity}
          onChange={(event) => onChange("custom_activity", event.target.value)}
        />
      ) : null}
    </div>
  );
}

export function DetailsStep({ values, errors, onChange }: StoreStepProps) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <SetupField
          label="اسم المحل"
          placeholder="الاسم الذي يظهر في الفواتير"
          maxLength={80}
          autoComplete="organization"
          value={values.store_name}
          error={errors.store_name}
          onChange={(event) => onChange("store_name", event.target.value)}
        />
      </div>
      <SetupField
        label="الهاتف (اختياري)"
        type="tel"
        dir="ltr"
        placeholder="0910000000"
        autoComplete="tel"
        value={values.phone}
        error={errors.phone}
        onChange={(event) => onChange("phone", event.target.value)}
      />
      <div className="space-y-2">
        <label htmlFor="setup-currency" className="block font-medium">
          العملة
        </label>
        <select
          id="setup-currency"
          className="app-field"
          value={values.currency_code}
          onChange={(event) => onChange("currency_code", event.target.value)}
        >
          {SETUP_CURRENCIES.map((currency) => (
            <option key={currency.code} value={currency.code}>
              {currency.label} ({currency.code})
            </option>
          ))}
        </select>
        {errors.currency_code ? <p className="field-error">{errors.currency_code}</p> : null}
      </div>
      <SetupField
        label="نسبة الضريبة (%)"
        inputMode="decimal"
        dir="ltr"
        placeholder="0"
        value={values.tax_rate}
        error={errors.tax_rate}
        onChange={(event) => onChange("tax_rate", event.target.value)}
      />
      <div className="sm:col-span-2">
        <SetupField
          label="العنوان (اختياري)"
          placeholder="المدينة، الشارع"
          maxLength={160}
          autoComplete="street-address"
          value={values.address}
          error={errors.address}
          onChange={(event) => onChange("address", event.target.value)}
        />
      </div>
    </div>
  );
}

export function LogoStep({
  previewUrl,
  storeName,
  activity,
  error,
  onSelect,
  onRemove,
}: {
  previewUrl: string | null;
  storeName: string;
  activity: string;
  error?: string;
  onSelect: (file: File) => void;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-border bg-surface-subtle px-6 py-8 text-center">
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt={`معاينة شعار ${storeName}`}
            width={112}
            height={112}
            className="print-paper size-28 rounded-2xl bg-white object-contain p-2"
          />
        ) : (
          <span className="flex size-28 items-center justify-center rounded-2xl bg-surface-raised text-muted">
            <Icon icon={ImageIcon} />
          </span>
        )}
        <div className="min-w-0 max-w-full">
          <p className="text-base font-semibold break-words">{storeName}</p>
          <p className="text-muted">{activity}</p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <label className="btn-secondary cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary">
            <Icon icon={Upload} />
            {previewUrl ? "تغيير الشعار" : "اختيار شعار"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  onSelect(file);
                }
                event.target.value = "";
              }}
            />
          </label>
          {previewUrl ? (
            <button type="button" onClick={onRemove} className="btn-ghost">
              إزالة
            </button>
          ) : null}
        </div>
      </div>
      {error ? (
        <p role="alert" className="field-error">
          {error}
        </p>
      ) : (
        <p className="text-muted">اختياري. صورة JPG أو PNG أو WebP بحجم لا يتجاوز 1 ميغابايت.</p>
      )}
    </div>
  );
}

export function AdminStep({
  values,
  errors,
  onChange,
}: {
  values: AdminSetupInput;
  errors: FieldErrors<keyof AdminSetupInput>;
  onChange: (key: keyof AdminSetupInput, value: string) => void;
}) {
  return (
    <fieldset className="min-w-0 space-y-5">
      <legend className="sr-only">بيانات حساب المدير</legend>
      <SetupField
        label="الاسم الكامل"
        autoComplete="name"
        value={values.full_name}
        error={errors.full_name}
        onChange={(event) => onChange("full_name", event.target.value)}
      />
      <SetupField
        label="اسم المستخدم"
        dir="ltr"
        placeholder="admin"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        value={values.username}
        error={errors.username}
        onChange={(event) => onChange("username", event.target.value)}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <SetupField
          label="كلمة المرور"
          type="password"
          dir="ltr"
          autoComplete="new-password"
          hint={PASSWORD_HINT}
          value={values.password}
          error={errors.password}
          onChange={(event) => onChange("password", event.target.value)}
        />
        <SetupField
          label="تأكيد كلمة المرور"
          type="password"
          dir="ltr"
          autoComplete="new-password"
          value={values.confirm_password}
          error={errors.confirm_password}
          onChange={(event) => onChange("confirm_password", event.target.value)}
        />
      </div>
    </fieldset>
  );
}

