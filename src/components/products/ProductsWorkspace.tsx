"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { ConfirmDialog } from "@/components/pos/ConfirmDialog";
import { Toast } from "@/components/pos/Toast";
import { ProductForm } from "@/components/products/ProductForm";
import { ProductTable } from "@/components/products/ProductTable";
import { fetchProducts, readCachedProducts, subscribeProducts } from "@/lib/catalog";
import type { CafeProduct } from "@/lib/pos/types";
import { deleteProductLocally, saveProductLocally } from "@/lib/products";
import { syncFailureText } from "@/lib/sync-logic";
import { useShell } from "@/components/shell/ShellContext";

export function ProductsWorkspace() {
  const { search } = useShell();
  const [products, setProducts] = useState<CafeProduct[]>(() => readCachedProducts());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<CafeProduct | null>(null);
  const [pending, setPending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CafeProduct | null>(null);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return products.filter((product) => !needle || product.name.toLowerCase().includes(needle));
  }, [products, search]);

  const refresh = useCallback(async () => {
    try {
      setProducts(await fetchProducts());
      setError(null);
    } catch {
      setError("تعذر تحميل المنتجات.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return subscribeProducts(() => {
      setProducts(readCachedProducts());
    });
  }, [refresh]);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), toast.includes("تعذرت") || toast.includes("الانتظار") ? 6000 : 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function handleSave(value: {
    id?: string;
    name: string;
    price_minor: number;
    wholesale_price_minor: number;
    stock: number;
  }) {
    if (pending) {
      return;
    }
    setPending(true);
    try {
      const result = await saveProductLocally(value);
      setProducts(result.products);
      setEditing(null);
      setToast(result.synced ? (value.id ? "تم حفظ التعديلات." : "تم إضافة المنتج.") : syncFailureText(result.error));
    } finally {
      setPending(false);
    }
  }

  async function confirmDelete() {
    if (!deleting || pending) {
      return;
    }
    setPending(true);
    try {
      const result = await deleteProductLocally(deleting.id);
      setProducts(result.products);
      if (editing?.id === deleting.id) {
        setEditing(null);
      }
      setDeleting(null);
      setToast(result.synced ? "تم حذف المنتج." : syncFailureText(result.error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-hidden">
      <ProductForm
        editing={editing}
        pending={pending}
        onCancel={() => setEditing(null)}
        onSave={handleSave}
      />
      <ProductTable
        products={visible}
        loading={loading}
        error={error}
        pending={pending}
        onEdit={setEditing}
        onDelete={setDeleting}
      />
      {deleting ? (
        <ConfirmDialog
          title="حذف المنتج"
          message={`سيتم حذف «${deleting.name}» من القائمة. هل تريد المتابعة؟`}
          confirmLabel="حذف"
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            void confirmDelete();
          }}
        />
      ) : null}
      <Toast message={toast} />
    </div>
  );
}
