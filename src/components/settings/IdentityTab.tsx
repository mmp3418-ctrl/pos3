"use client";

import { Save } from "lucide-react";
import { useState } from "react";

import { ReceiptPreview, sampleSale } from "@/components/receipt/ReceiptPreview";
import { Field, fieldClass, primaryButton, Switch } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";
import type { CafeSettings } from "@/lib/settings";

type TextKey = "business_name" | "address" | "phone" | "tax_id" | "currency" | "header_text" | "footer_text";
type FlagKey = "show_address" | "show_phone" | "show_tax" | "show_cashier" | "show_payment_breakdown";
type IdentityDraft = Partial<Pick<CafeSettings, TextKey | FlagKey>>;

const BUSINESS: Array<[TextKey, string, boolean]> = [
  ["business_name", "اسم النشاط", false],
  ["address", "العنوان", false],
  ["phone", "الهاتف", true],
  ["tax_id", "الرقم الضريبي", true],
  ["currency", "العملة", false],
];
const INVOICE: Array<[TextKey, string]> = [
  ["header_text", "نص الترويسة"],
  ["footer_text", "نص التذييل"],
];
const FLAGS: Array<[FlagKey, string]> = [
  ["show_address", "العنوان"],
  ["show_phone", "الهاتف"],
  ["show_tax", "الرقم الضريبي"],
  ["show_cashier", "اسم الكاشير"],
  ["show_payment_breakdown", "تفصيل الدفع المقسّم"],
];

export function IdentityTab({
  settings,
  username,
  pending,
  onPersist,
}: {
  settings: CafeSettings;
  username: string;
  pending: boolean;
  onPersist: (change: (current: CafeSettings) => CafeSettings) => Promise<void>;
}) {
  // Only edited keys live here, so a Realtime update from another device never wipes what is being typed.
  const [draft, setDraft] = useState<IdentityDraft>({});
  const view: CafeSettings = { ...settings, ...draft };
  const dirty = Object.keys(draft).length > 0;

  return (
    <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_22rem]">
      <form
        className="rounded-2xl border border-line bg-card p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void onPersist((current) => ({ ...current, ...draft })).then(() => setDraft({}));
        }}
      >
        <h2 className="text-base font-semibold">بيانات النشاط</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {BUSINESS.map(([key, label, ltr]) => (
            <Field key={key} label={label}>
              <input
                dir={ltr ? "ltr" : undefined}
                value={view[key]}
                onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
                className={fieldClass}
              />
            </Field>
          ))}
        </div>
        <h2 className="mt-8 text-base font-semibold">الفاتورة</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {INVOICE.map(([key, label]) => (
            <Field key={key} label={label}>
              <input
                value={view[key]}
                onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
                className={fieldClass}
              />
            </Field>
          ))}
        </div>
        <div className="mt-4 grid gap-x-8 sm:grid-cols-2">
          {FLAGS.map(([key, label]) => (
            <Switch
              key={key}
              label={label}
              checked={view[key]}
              onChange={(value) => setDraft((current) => ({ ...current, [key]: value }))}
            />
          ))}
        </div>
        <button type="submit" disabled={pending || !dirty} className={`${primaryButton} mt-5`}>
          <Icon icon={Save} />
          {pending ? "جارٍ الحفظ..." : "حفظ"}
        </button>
      </form>
      <section className="content-start rounded-2xl border border-line bg-card p-4 sm:p-5">
        <h2 className="mb-3 text-base font-semibold">معاينة الفاتورة</h2>
        <div className="flex justify-center overflow-x-auto rounded-xl bg-canvas px-2 py-4">
          <ReceiptPreview settings={view} sale={sampleSale(username)} />
        </div>
      </section>
    </div>
  );
}
