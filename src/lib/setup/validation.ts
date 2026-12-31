import {
  cleanFullName,
  normalizeUsername,
  validateFullName,
  validatePassword,
  validateUsername,
} from "@/lib/auth/pos-user";
import { MAX_ACTIVITY_LENGTH } from "@/lib/settings/options";
import { toWesternDigits } from "@/lib/utils";

export const BUSINESS_CATEGORIES = [
  { id: "grocery", label: "بقالة / سوبرماركت" },
  { id: "clothing", label: "ملابس" },
  { id: "electronics", label: "إلكترونيات" },
  { id: "accessories", label: "إكسسوارات" },
  { id: "restaurant", label: "مقهى / مطعم" },
  { id: "pharmacy", label: "صيدلية" },
  { id: "other", label: "أخرى" },
] as const;

export const SETUP_CURRENCIES = [
  { code: "LYD", label: "دينار ليبي" },
  { code: "EGP", label: "جنيه مصري" },
  { code: "SAR", label: "ريال سعودي" },
  { code: "AED", label: "درهم إماراتي" },
  { code: "KWD", label: "دينار كويتي" },
  { code: "QAR", label: "ريال قطري" },
  { code: "BHD", label: "دينار بحريني" },
  { code: "OMR", label: "ريال عماني" },
  { code: "JOD", label: "دينار أردني" },
  { code: "IQD", label: "دينار عراقي" },
  { code: "TND", label: "دينار تونسي" },
  { code: "DZD", label: "دينار جزائري" },
  { code: "MAD", label: "درهم مغربي" },
  { code: "USD", label: "دولار أمريكي" },
  { code: "EUR", label: "يورو" },
] as const;

export const RESET_CONFIRMATION = "تصفير";
export const FIRST_RUN_RESET_CONFIRMATION = "إعادة";

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

export type StoreSetupInput = {
  category: string;
  custom_activity: string;
  store_name: string;
  phone: string;
  address: string;
  currency_code: string;
};

export type StoreSetupValues = {
  store_name: string;
  business_activity: string;
  phone: string | null;
  address: string | null;
  currency_code: string;
};

export type AdminSetupInput = {
  full_name: string;
  username: string;
  password: string;
  confirm_password: string;
};

export type AdminSetupValues = {
  full_name: string;
  username: string;
  password: string;
};

type Validated<V, K extends string> =
  | { ok: true; values: V }
  | { ok: false; errors: FieldErrors<K> };

function clean(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001F\u007F]/g, " ").trim() : "";
}

export function validateActivity(input: Partial<StoreSetupInput>): FieldErrors<keyof StoreSetupInput> {
  const category = BUSINESS_CATEGORIES.find((entry) => entry.id === input.category);
  if (!category) {
    return { category: "اختر نشاط المحل." };
  }
  if (category.id !== "other") {
    return {};
  }

  const custom = clean(input.custom_activity);
  if (custom.length < 2) {
    return { custom_activity: "اكتب نشاط المحل." };
  }
  if (custom.length > MAX_ACTIVITY_LENGTH) {
    return { custom_activity: `نشاط المحل يجب ألا يتجاوز ${MAX_ACTIVITY_LENGTH} حرفًا.` };
  }
  return {};
}

export function validateStoreDetails(
  input: Partial<StoreSetupInput>,
): FieldErrors<keyof StoreSetupInput> {
  const errors: FieldErrors<keyof StoreSetupInput> = {};
  const name = clean(input.store_name);
  const phone = toWesternDigits(clean(input.phone));
  const address = clean(input.address);

  if (name.length < 2) {
    errors.store_name = "أدخل اسم المحل (حرفان على الأقل).";
  } else if (name.length > 80) {
    errors.store_name = "اسم المحل يجب ألا يتجاوز 80 حرفًا.";
  }
  if (phone && !/^\+?[0-9][0-9 ()-]{5,22}$/.test(phone)) {
    errors.phone = "أدخل رقم هاتف صالحًا.";
  }
  if (address.length > 160) {
    errors.address = "العنوان يجب ألا يتجاوز 160 حرفًا.";
  }
  if (!SETUP_CURRENCIES.some((currency) => currency.code === input.currency_code)) {
    errors.currency_code = "اختر عملة من القائمة.";
  }
  return errors;
}

export function hasErrors(errors: object): boolean {
  return Object.keys(errors).length > 0;
}

export function validateStoreSetup(
  input: Partial<StoreSetupInput>,
): Validated<StoreSetupValues, keyof StoreSetupInput> {
  const errors = { ...validateActivity(input), ...validateStoreDetails(input) };
  if (hasErrors(errors)) {
    return { ok: false, errors };
  }

  const category = BUSINESS_CATEGORIES.find((entry) => entry.id === input.category);
  return {
    ok: true,
    values: {
      store_name: clean(input.store_name),
      business_activity:
        !category || category.id === "other" ? clean(input.custom_activity) : category.label,
      phone: toWesternDigits(clean(input.phone)) || null,
      address: clean(input.address) || null,
      currency_code: clean(input.currency_code),
    },
  };
}

export function validateAdminSetup(
  input: Partial<AdminSetupInput>,
): Validated<AdminSetupValues, keyof AdminSetupInput> {
  const errors: FieldErrors<keyof AdminSetupInput> = {};
  const password = typeof input.password === "string" ? input.password : "";
  const checks = {
    full_name: validateFullName(input.full_name),
    username: validateUsername(input.username),
    password: validatePassword(password),
  };
  for (const [key, message] of Object.entries(checks)) {
    if (message) {
      errors[key as keyof typeof checks] = message;
    }
  }

  if (!input.confirm_password) {
    errors.confirm_password = "أعد كتابة كلمة المرور.";
  } else if (input.confirm_password !== password) {
    errors.confirm_password = "كلمتا المرور غير متطابقتين.";
  }

  if (hasErrors(errors)) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    values: {
      full_name: cleanFullName(input.full_name),
      username: normalizeUsername(input.username),
      password,
    },
  };
}

export function isResetConfirmed(value: unknown): boolean {
  return typeof value === "string" && value.trim() === RESET_CONFIRMATION;
}

export function isFirstRunResetConfirmed(value: unknown): boolean {
  return typeof value === "string" && value.trim() === FIRST_RUN_RESET_CONFIRMATION;
}
