"use client";

import { FormEvent, useMemo, useState } from "react";

import { Dialog } from "@/components/ui/Dialog";
import { saveCustomer } from "@/lib/data/customers";
import type { CustomerRow } from "@/lib/customers/types";
import { createClient } from "@/lib/supabase/client";
import { toWesternDigits } from "@/lib/utils";
import type { UserRole } from "@/types/database";

type CustomerFormModalProps = {
  open: boolean;
  role: UserRole;
  customer: CustomerRow | null;
  onClose: () => void;
  onSaved: () => void;
};

type FormState = {
  name: string;
  phone: string;
  address: string;
  notes: string;
  isActive: boolean;
};

function buildInitialState(customer: CustomerRow | null): FormState {
  if (!customer) {
    return {
      name: "",
      phone: "",
      address: "",
      notes: "",
      isActive: true,
    };
  }

  return {
    name: customer.name,
    phone: customer.phone ?? "",
    address: customer.address ?? "",
    notes: customer.notes ?? "",
    isActive: customer.is_active,
  };
}

export function CustomerFormModal({
  open,
  role,
  customer,
  onClose,
  onSaved,
}: CustomerFormModalProps) {
  const initial = useMemo(() => buildInitialState(customer), [customer]);
  const [form, setForm] = useState<FormState>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!open) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    const name = form.name.trim();
    if (!name) {
      setError("أدخل اسم العميل.");
      return;
    }

    const phone = toWesternDigits(form.phone).trim();
    if (phone && !/^[0-9+\-\s]{6,20}$/.test(phone)) {
      setError("أدخل رقم هاتف صالحًا أو اترك الحقل فارغًا.");
      return;
    }

    setPending(true);
    setError(null);

    const payload = {
      name,
      phone: phone || null,
      address: form.address.trim() || null,
      notes: form.notes.trim() || null,
      ...(role === "admin" ? { is_active: form.isActive } : {}),
    };

    const result = await saveCustomer(createClient(), {
      customerId: customer?.id ?? null,
      payload: {
        ...payload,
        is_active: role === "admin" ? form.isActive : true,
      },
      createBalanceZero: true,
    });

    setPending(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    onSaved();
    onClose();
  }

  return (
    <Dialog
      title={customer ? "تعديل عميل" : "عميل جديد"}
      open={open}
      onClose={pending ? () => undefined : onClose}
    >
      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        <label className="block space-y-2 text-sm">
          <span className="font-medium">اسم العميل</span>
          <input
            value={form.name}
            onChange={(event) =>
              setForm((current) => ({ ...current, name: event.target.value }))
            }
            className="app-field"
          />
        </label>
        <label className="block space-y-2 text-sm">
          <span className="font-medium">الهاتف</span>
          <input
            dir="ltr"
            inputMode="tel"
            value={form.phone}
            onChange={(event) =>
              setForm((current) => ({ ...current, phone: event.target.value }))
            }
            placeholder="0910000000"
            className="app-field"
          />
        </label>
        <label className="block space-y-2 text-sm">
          <span className="font-medium">العنوان</span>
          <input
            value={form.address}
            onChange={(event) =>
              setForm((current) => ({ ...current, address: event.target.value }))
            }
            className="app-field"
          />
        </label>
        <label className="block space-y-2 text-sm">
          <span className="font-medium">ملاحظات</span>
          <textarea
            value={form.notes}
            onChange={(event) =>
              setForm((current) => ({ ...current, notes: event.target.value }))
            }
            className="min-h-20 w-full rounded-md border border-border bg-background px-3 py-2"
          />
        </label>
        {role === "admin" ? (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  isActive: event.target.checked,
                }))
              }
            />
            <span>العميل نشط</span>
          </label>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm text-foreground font-medium">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {pending ? "جارٍ الحفظ..." : "حفظ العميل"}
        </button>
      </form>
    </Dialog>
  );
}
