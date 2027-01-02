"use client";

import { Pencil, Trash2 } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { ConfirmDialog } from "@/components/pos/ConfirmDialog";
import { Toast } from "@/components/pos/Toast";
import { cafeToday } from "@/lib/dates";
import {
  deleteExpenseLocally,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_PAYMENT_LABELS,
  fetchExpenses,
  readExpenses,
  saveExpenseLocally,
  subscribeExpenses,
  type ExpenseCategory,
  type ExpensePayload,
  type ExpensePayment,
} from "@/lib/expenses";
import { formatLyd, toMinor } from "@/lib/money";
import { syncFailureText } from "@/lib/sync-logic";
import { useShell } from "@/components/shell/ShellContext";

const field = "min-h-11 rounded-xl border border-line bg-white px-3 text-ink disabled:opacity-60";

export function ExpensesWorkspace() {
  const { search } = useShell();
  const [rows, setRows] = useState<ExpensePayload[]>(() => readExpenses());
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<ExpenseCategory>("operating");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<ExpensePayment>("cash");
  const [date, setDate] = useState(() => cafeToday());
  const [notes, setNotes] = useState("");
  const [editing, setEditing] = useState<ExpensePayload | null>(null);
  const [filterCategory, setFilterCategory] = useState<ExpenseCategory | "all">("all");
  const [filterDate, setFilterDate] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ExpensePayload | null>(null);

  useEffect(() => {
    void fetchExpenses().then(setRows);
    return subscribeExpenses(() => setRows(readExpenses()));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.includes("تعذرت") || toast.includes("الانتظار") ? 6000 : 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (filterCategory === "all" || row.category === filterCategory) &&
        (!filterDate || row.date === filterDate) &&
        (!needle || row.title.toLowerCase().includes(needle) || row.notes.toLowerCase().includes(needle)),
    );
  }, [filterCategory, filterDate, rows, search]);
  const total = visible.reduce((sum, row) => sum + (toMinor(row.amount) ?? 0), 0);

  function fill(row: ExpensePayload | null) {
    setEditing(row);
    setTitle(row?.title ?? "");
    setCategory(row?.category ?? "operating");
    setAmount(row?.amount ?? "");
    setMethod(row?.payment_method ?? "cash");
    setDate(row?.date ?? cafeToday());
    setNotes(row?.notes ?? "");
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!title.trim()) {
      setError("البيان مطلوب.");
      return;
    }
    const amount_minor = toMinor(amount);
    if (amount_minor === null || amount_minor <= 0) {
      setError("أدخل مبلغاً صحيحاً أكبر من صفر.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await saveExpenseLocally({
        id: editing?.id,
        title: title.trim(),
        category,
        amount_minor,
        payment_method: method,
        date,
        notes,
      });
      fill(null);
      setRows(readExpenses());
      setToast(result.synced ? "تم حفظ المصروف." : syncFailureText(result.error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-hidden">
      <form onSubmit={handleSubmit} noValidate className="rounded-2xl border border-line bg-card p-5">
        <h2 className="text-base font-semibold">{editing ? "تعديل مصروف" : "إضافة مصروف"}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="grid gap-2 text-sm sm:col-span-2">
            <span className="font-medium">البيان</span>
            <input value={title} disabled={pending} onChange={(event) => setTitle(event.target.value)} className={field} />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">التصنيف</span>
            <select value={category} disabled={pending} onChange={(event) => setCategory(event.target.value as ExpenseCategory)} className={field}>
              {Object.entries(EXPENSE_CATEGORY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">المبلغ</span>
            <input dir="ltr" inputMode="decimal" value={amount} disabled={pending} onChange={(event) => setAmount(event.target.value)} className={`${field} tabular-nums`} />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">طريقة الدفع</span>
            <select value={method} disabled={pending} onChange={(event) => setMethod(event.target.value as ExpensePayment)} className={field}>
              {Object.entries(EXPENSE_PAYMENT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">التاريخ</span>
            <input type="date" dir="ltr" value={date} disabled={pending} onChange={(event) => setDate(event.target.value)} className={field} />
          </label>
          <label className="grid gap-2 text-sm sm:col-span-2 lg:col-span-3">
            <span className="font-medium">ملاحظات</span>
            <input value={notes} disabled={pending} onChange={(event) => setNotes(event.target.value)} className={field} />
          </label>
        </div>
        {error ? <p role="alert" className="mt-3 text-sm font-medium">{error}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" disabled={pending} className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
            {pending ? "جارٍ الحفظ..." : editing ? "حفظ التعديلات" : "حفظ المصروف"}
          </button>
          {editing ? (
            <button type="button" disabled={pending} onClick={() => fill(null)} className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium">
              إلغاء التعديل
            </button>
          ) : null}
        </div>
      </form>
      <section className="min-h-0 flex-1 overflow-auto rounded-2xl border border-line bg-card">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold">سجل المصروفات</h2>
          <p className="text-sm font-semibold tabular-nums">الإجمالي {formatLyd(total)}</p>
        </div>
        <div className="flex flex-wrap gap-3 px-5 py-3">
          <select value={filterCategory} onChange={(event) => setFilterCategory(event.target.value as ExpenseCategory | "all")} className={field}>
            <option value="all">كل التصنيفات</option>
            {Object.entries(EXPENSE_CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <input type="date" dir="ltr" value={filterDate} onChange={(event) => setFilterDate(event.target.value)} className={field} />
        </div>
        {visible.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-muted">لا توجد مصروفات مطابقة.</p>
        ) : (
          <>
            <ul className="divide-y divide-zinc-100 md:hidden">
              {visible.map((row) => (
                <li key={row.id} className="px-5 py-3">
                  <p className="font-medium">{row.title}</p>
                  <p className="mt-1 text-sm text-muted">
                    {row.date} · {EXPENSE_CATEGORY_LABELS[row.category]} · {EXPENSE_PAYMENT_LABELS[row.payment_method]}
                  </p>
                  <p className="mt-1 text-sm font-semibold tabular-nums">{formatLyd(toMinor(row.amount) ?? 0)}</p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => fill(row)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-3 text-sm font-medium"><Icon icon={Pencil} />تعديل</button>
                    <button type="button" onClick={() => setDeleting(row)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium text-danger"><Icon icon={Trash2} />حذف</button>
                  </div>
                </li>
              ))}
            </ul>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-start text-muted">
                  <th className="px-5 py-2 font-medium">التاريخ</th>
                  <th className="px-5 py-2 font-medium">البيان</th>
                  <th className="px-5 py-2 font-medium">التصنيف</th>
                  <th className="px-5 py-2 font-medium">المبلغ</th>
                  <th className="px-5 py-2 font-medium">الدفع</th>
                  <th className="px-5 py-2 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.id} className="border-b border-zinc-100">
                    <td className="px-5 py-3 tabular-nums">{row.date}</td>
                    <td className="px-5 py-3 font-medium">{row.title}</td>
                    <td className="px-5 py-3">{EXPENSE_CATEGORY_LABELS[row.category]}</td>
                    <td className="px-5 py-3 tabular-nums">{formatLyd(toMinor(row.amount) ?? 0)}</td>
                    <td className="px-5 py-3">{EXPENSE_PAYMENT_LABELS[row.payment_method]}</td>
                    <td className="px-5 py-3">
                      <div className="flex gap-2">
                        <button type="button" onClick={() => fill(row)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-3 text-sm font-medium"><Icon icon={Pencil} />تعديل</button>
                        <button type="button" onClick={() => setDeleting(row)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium text-danger"><Icon icon={Trash2} />حذف</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
      {deleting ? (
        <ConfirmDialog
          title="حذف المصروف"
          message={`سيتم حذف «${deleting.title}». هل تريد المتابعة؟`}
          confirmLabel="حذف"
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            void deleteExpenseLocally(deleting.id).then((result) => {
              setRows(result.rows);
              if (editing?.id === deleting.id) fill(null);
              setDeleting(null);
              setToast(result.synced ? "تم حذف المصروف." : syncFailureText(result.error));
            });
          }}
        />
      ) : null}
      <Toast message={toast} />
    </div>
  );
}
