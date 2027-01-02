"use client";

import { Eye, Plus, Trash2 } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { Toast } from "@/components/pos/Toast";
import { Modal } from "@/components/ui/Modal";
import { fetchProducts, readCachedProducts, subscribeProducts } from "@/lib/catalog";
import { formatDateTime } from "@/lib/dates";
import { formatLyd, fromMinor, toMinor } from "@/lib/money";
import { parseStock } from "@/lib/pos/product-fields";
import type { CafeProduct } from "@/lib/pos/types";
import {
  fetchPurchases,
  readPurchases,
  savePurchaseLocally,
  subscribePurchases,
  type PurchasePayload,
  type PurchaseStatus,
} from "@/lib/purchases";
import { PURCHASE_STATUS_LABELS } from "@/lib/reports";
import { syncFailureText } from "@/lib/sync-logic";
import { useShell } from "@/components/shell/ShellContext";

type DraftLine = { product_id: string; qty: string; unit_cost: string };

const field =
  "min-h-11 rounded-xl border border-line bg-white px-3 text-ink disabled:opacity-60";

export function PurchasesWorkspace() {
  const { search } = useShell();
  const [products, setProducts] = useState<CafeProduct[]>(() => readCachedProducts());
  const [rows, setRows] = useState<PurchasePayload[]>(() => readPurchases());
  const [supplier, setSupplier] = useState("");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState<PurchaseStatus>("paid");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([{ product_id: "", qty: "1", unit_cost: "" }]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [details, setDetails] = useState<PurchasePayload | null>(null);

  useEffect(() => {
    void fetchProducts().then(setProducts);
    void fetchPurchases().then(setRows);
    const stopProducts = subscribeProducts(() => setProducts(readCachedProducts()));
    const stopPurchases = subscribePurchases(() => setRows(readPurchases()));
    return () => {
      stopProducts();
      stopPurchases();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.includes("تعذرت") || toast.includes("الانتظار") ? 6000 : 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const totalMinor = useMemo(
    () =>
      lines.reduce((sum, line) => sum + (parseStock(line.qty) ?? 0) * (toMinor(line.unit_cost) ?? 0), 0),
    [lines],
  );
  const visibleRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter(
      (row) =>
        !needle ||
        row.supplier_name.toLowerCase().includes(needle) ||
        row.items.some((item) => item.name.toLowerCase().includes(needle)),
    );
  }, [rows, search]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!supplier.trim()) {
      setError("اسم المورد مطلوب.");
      return;
    }
    const parsed = lines
      .map((line) => {
        const product = products.find((item) => item.id === line.product_id);
        const qty = parseStock(line.qty);
        const unit_cost_minor = toMinor(line.unit_cost);
        if (!product || !qty || qty <= 0 || unit_cost_minor === null) return null;
        return { product_id: product.id, name: product.name, qty, unit_cost_minor };
      })
      .filter((line): line is NonNullable<typeof line> => Boolean(line));
    if (parsed.length === 0) {
      setError("أضف صنفاً واحداً على الأقل بكمية وتكلفة صحيحة.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await savePurchaseLocally({
        supplier_name: supplier.trim(),
        supplier_phone: phone,
        payment_status: status,
        notes,
        items: parsed,
      });
      setSupplier("");
      setPhone("");
      setStatus("paid");
      setNotes("");
      setLines([{ product_id: "", qty: "1", unit_cost: "" }]);
      setRows(readPurchases());
      setToast(result.synced ? "تم تسجيل فاتورة المشتريات." : syncFailureText(result.error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-hidden">
      <form onSubmit={handleSubmit} noValidate className="rounded-2xl border border-line bg-card p-5">
        <h2 className="text-base font-semibold">فاتورة مشتريات</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2 text-sm">
            <span className="font-medium">اسم المورد</span>
            <input value={supplier} disabled={pending} onChange={(event) => setSupplier(event.target.value)} className={field} />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">رقم الهاتف</span>
            <input dir="ltr" value={phone} disabled={pending} onChange={(event) => setPhone(event.target.value)} className={field} />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">حالة الدفع</span>
            <select value={status} disabled={pending} onChange={(event) => setStatus(event.target.value as PurchaseStatus)} className={field}>
              <option value="paid">مدفوع</option>
              <option value="partial">جزئي</option>
              <option value="credit">آجل</option>
            </select>
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">ملاحظات</span>
            <input value={notes} disabled={pending} onChange={(event) => setNotes(event.target.value)} className={field} />
          </label>
        </div>
        <div className="mt-4 space-y-3">
          <p className="text-sm font-medium">الأصناف</p>
          {products.length === 0 ? (
            <p className="text-sm text-muted">أضف منتجات أولاً من تبويب المنتجات.</p>
          ) : (
            lines.map((line, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_7rem_9rem_auto]">
                <select
                  value={line.product_id}
                  disabled={pending}
                  onChange={(event) => {
                    const product = products.find((item) => item.id === event.target.value);
                    setLines((current) =>
                      current.map((entry, entryIndex) =>
                        entryIndex === index
                          ? {
                              ...entry,
                              product_id: event.target.value,
                              unit_cost: product ? fromMinor(product.wholesale_price_minor) : entry.unit_cost,
                            }
                          : entry,
                      ),
                    );
                  }}
                  className={field}
                >
                  <option value="">اختر صنفاً</option>
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}
                    </option>
                  ))}
                </select>
                <input
                  dir="ltr"
                  inputMode="numeric"
                  aria-label="الكمية"
                  value={line.qty}
                  disabled={pending}
                  onChange={(event) =>
                    setLines((current) =>
                      current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, qty: event.target.value } : entry)),
                    )
                  }
                  className={`${field} tabular-nums`}
                />
                <input
                  dir="ltr"
                  inputMode="decimal"
                  aria-label="تكلفة الوحدة"
                  value={line.unit_cost}
                  disabled={pending}
                  onChange={(event) =>
                    setLines((current) =>
                      current.map((entry, entryIndex) =>
                        entryIndex === index ? { ...entry, unit_cost: event.target.value } : entry,
                      ),
                    )
                  }
                  className={`${field} tabular-nums`}
                />
                <button
                  type="button"
                  disabled={pending || lines.length === 1}
                  onClick={() => setLines((current) => current.filter((_, entryIndex) => entryIndex !== index))}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm text-danger disabled:opacity-40"
                >
                  <Icon icon={Trash2} />
                  حذف
                </button>
              </div>
            ))
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() => setLines((current) => [...current, { product_id: "", qty: "1", unit_cost: "" }])}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-3 text-sm font-medium"
          >
            <Icon icon={Plus} />
            إضافة صنف
          </button>
        </div>
        {error ? <p role="alert" className="mt-3 text-sm font-medium">{error}</p> : null}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-base font-semibold tabular-nums">الإجمالي {formatLyd(totalMinor)}</p>
          <button type="submit" disabled={pending} className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
            {pending ? "جارٍ الحفظ..." : "حفظ فاتورة المشتريات"}
          </button>
        </div>
      </form>
      <section className="min-h-0 flex-1 overflow-auto rounded-2xl border border-line bg-card">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold">سجل المشتريات</h2>
        </div>
        {visibleRows.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-muted">لا توجد فواتير مشتريات بعد.</p>
        ) : (
          <>
            <ul className="divide-y divide-zinc-100 md:hidden">
              {visibleRows.map((row) => (
                <li key={row.idempotency_key} className="px-5 py-3">
                  <p className="font-medium">{row.supplier_name}</p>
                  <p className="mt-1 text-sm text-muted">
                    {formatDateTime(row.created_at)} · {PURCHASE_STATUS_LABELS[row.payment_status]}
                  </p>
                  <p className="mt-1 text-sm font-semibold tabular-nums">{formatLyd(toMinor(row.total) ?? 0)}</p>
                  <button type="button" onClick={() => setDetails(row)} className="mt-3 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-3 text-sm font-medium">
                    <Icon icon={Eye} />
                    عرض
                  </button>
                </li>
              ))}
            </ul>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-start text-muted">
                  <th className="px-5 py-2 font-medium">التاريخ</th>
                  <th className="px-5 py-2 font-medium">المورد</th>
                  <th className="px-5 py-2 font-medium">الحالة</th>
                  <th className="px-5 py-2 font-medium">الإجمالي</th>
                  <th className="px-5 py-2 font-medium">تفاصيل</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.idempotency_key} className="border-b border-zinc-100">
                    <td className="px-5 py-3">{formatDateTime(row.created_at)}</td>
                    <td className="px-5 py-3 font-medium">{row.supplier_name}</td>
                    <td className="px-5 py-3">{PURCHASE_STATUS_LABELS[row.payment_status]}</td>
                    <td className="px-5 py-3 tabular-nums">{formatLyd(toMinor(row.total) ?? 0)}</td>
                    <td className="px-5 py-3">
                      <button type="button" onClick={() => setDetails(row)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-3 text-sm font-medium">
                        <Icon icon={Eye} />
                        عرض
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
      {details ? (
        <Modal title={`فاتورة ${details.supplier_name}`} onClose={() => setDetails(null)}>
          <p className="text-sm text-muted">{formatDateTime(details.created_at)} — {PURCHASE_STATUS_LABELS[details.payment_status]}</p>
          {details.supplier_phone ? <p className="mt-1 text-sm tabular-nums">{details.supplier_phone}</p> : null}
          <ul className="mt-3 divide-y divide-zinc-100 text-sm">
            {details.items.map((item) => (
              <li key={`${item.product_id}-${item.name}`} className="flex justify-between gap-3 py-2">
                <span>{item.name} × {item.qty}</span>
                <span className="tabular-nums">{formatLyd(toMinor(item.line_total) ?? 0)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-base font-semibold tabular-nums">الإجمالي {formatLyd(toMinor(details.total) ?? 0)}</p>
          {details.notes ? <p className="mt-2 text-sm text-muted">{details.notes}</p> : null}
        </Modal>
      ) : null}
      <Toast message={toast} />
    </div>
  );
}
