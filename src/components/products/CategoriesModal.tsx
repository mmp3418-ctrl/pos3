"use client";

import { FormEvent, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";

import { ALLOW_PRODUCT_DELETE } from "@/config/productionFlags";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import {
  createCategory,
  deleteCategory,
  renameCategory,
} from "@/lib/data/inventory";
import type { CatalogCategory } from "@/lib/products/types";
import { createClient } from "@/lib/supabase/client";

type CategoriesModalProps = {
  open: boolean;
  categories: CatalogCategory[];
  onClose: () => void;
  onChanged: () => void;
};

export function CategoriesModal({
  open,
  categories,
  onClose,
  onChanged,
}: CategoriesModalProps) {
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  function validateName(value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed) {
      return "أدخل اسم التصنيف.";
    }

    const duplicate = categories.some(
      (category) =>
        category.name.trim() === trimmed && category.id !== editingId,
    );
    if (duplicate) {
      return "اسم التصنيف مستخدم بالفعل.";
    }

    return null;
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    const validationError = validateName(name);
    if (validationError) {
      setError(validationError);
      return;
    }

    setPending(true);
    setError(null);
    const { error: insertError } = await createCategory(createClient(), name.trim());
    setPending(false);

    if (insertError) {
      setError(insertError);
      return;
    }

    setName("");
    onChanged();
  }

  async function handleRename(categoryId: string) {
    if (pending) {
      return;
    }

    const validationError = validateName(editingName);
    if (validationError) {
      setError(validationError);
      return;
    }

    setPending(true);
    setError(null);
    const { error: updateError } = await renameCategory(
      createClient(),
      categoryId,
      editingName.trim(),
    );
    setPending(false);

    if (updateError) {
      setError(updateError);
      return;
    }

    setEditingId(null);
    onChanged();
  }

  async function handleDelete(categoryId: string) {
    if (!ALLOW_PRODUCT_DELETE) {
      return;
    }
    if (pending) {
      return;
    }

    setPending(true);
    setError(null);
    const { error: deleteError } = await deleteCategory(createClient(), categoryId);
    setPending(false);

    if (deleteError) {
      setError(deleteError);
      return;
    }

    setConfirmDeleteId(null);
    onChanged();
  }

  return (
    <Dialog title="إدارة التصنيفات" open={open} onClose={onClose}>
      <form className="space-y-2" onSubmit={handleCreate} noValidate>
        <label htmlFor="category-name" className="block text-sm font-medium">
          تصنيف جديد
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="category-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="اسم التصنيف"
            className="app-field flex-1"
          />
          <button type="submit" disabled={pending} className="btn-primary">
            <Icon icon={Plus} />
            إضافة
          </button>
        </div>
      </form>

      {error ? (
        <p role="alert" className="mt-3 text-sm text-foreground font-medium">
          {error}
        </p>
      ) : null}

      {categories.length === 0 ? (
        <p className="mt-4 py-8 text-center text-sm text-zinc-500">لا توجد تصنيفات بعد.</p>
      ) : (
        <ul className="mt-5 divide-y divide-zinc-100 border-t border-zinc-200/80">
          {categories.map((category) => (
            <li key={category.id} className="py-2">
              {editingId === category.id ? (
                <div className="flex flex-col gap-2 py-1 sm:flex-row">
                  <input
                    value={editingName}
                    onChange={(event) => setEditingName(event.target.value)}
                    aria-label="اسم التصنيف"
                    className="app-field flex-1"
                  />
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void handleRename(category.id)}
                    className="btn-primary"
                  >
                    حفظ
                  </button>
                  <button type="button" onClick={() => setEditingId(null)} className="btn-ghost">
                    إلغاء
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">
                    {category.name}
                    {category.is_active ? null : (
                      <span className="ms-2 text-sm font-normal text-zinc-500">غير نشط</span>
                    )}
                  </p>
                  <div className="-me-2.5 flex items-center gap-1">
                    {confirmDeleteId === category.id ? (
                      <>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => void handleDelete(category.id)}
                          className="btn-primary btn-row"
                        >
                          تأكيد الحذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="btn-ghost btn-row"
                        >
                          تراجع
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(category.id);
                            setEditingName(category.name);
                            setError(null);
                          }}
                          aria-label={`إعادة تسمية ${category.name}`}
                          title="إعادة تسمية"
                          className="btn-icon"
                        >
                          <Icon icon={Pencil} size="sm" />
                        </button>
                        {ALLOW_PRODUCT_DELETE ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(category.id)}
                            aria-label={`حذف ${category.name}`}
                            title="حذف"
                            className="btn-icon"
                          >
                            <Icon icon={Trash2} size="sm" />
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
