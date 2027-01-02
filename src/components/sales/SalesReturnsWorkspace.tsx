"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

import { Toast } from "@/components/pos/Toast";
import { Modal } from "@/components/ui/Modal";
import { formatDateTime } from "@/lib/dates";
import { formatLyd, toMinor } from "@/lib/money";
import { parseStock } from "@/lib/pos/product-fields";
import type { SalePayload } from "@/lib/pos/types";
import { PAYMENT_LABELS } from "@/lib/reports";
import {
  fetchReturns,
  readReturns,
  remainingReturnQty,
  saveReturnLocally,
  subscribeReturns,
  type ReturnPayload,
} from "@/lib/returns";
import { fetchSales, readSales, subscribeSales } from "@/lib/sales";
import { useShell } from "@/components/shell/ShellContext";

export function SalesReturnsWorkspace({ cashier }: { cashier: string }) {
  const { search } = useShell();
  const [sales, setSales] = useState<SalePayload[]>(() => readSales());
  const [returns, setReturns] = useState<ReturnPayload[]>(() => readReturns());
  const [details, setDetails] = useState<SalePayload | null>(null);
  const [returning, setReturning] = useState<SalePayload | null>(null);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void fetchSales().then(setSales);
    void fetchReturns().then(setReturns);
    const stopSales = subscribeSales(() => setSales(readSales()));
    const stopReturns = subscribeReturns(() => setReturns(readReturns()));
    return () => {
      stopSales();
      stopReturns();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return sales.filter(
      (sale) =>
        !needle ||
        sale.cashier.toLowerCase().includes(needle) ||
        sale.idempotency_key.toLowerCase().includes(needle) ||
        sale.items.some((item) => item.name.toLowerCase().includes(needle)),
    );
  }, [search, sales]);

  function openReturn(sale: SalePayload) {
    setReturning(sale);
    setReason("");
    setError(null);
    setQtys(Object.fromEntries(sale.items.map((item) => [item.product_id, ""])));
  }

  async function submitReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!returning || pending) return;
    const items = returning.items
      .map((item) => {
        const qty = parseStock(qtys[item.product_id] ?? "") ?? 0;
        const remaining = remainingReturnQty(returning, item.product_id);
        if (qty <= 0) return null;
        if (qty > remaining) return "overflow";
        return {
          product_id: item.product_id,
          name: item.name,
          qty,
          unit_price_minor: toMinor(item.unit_price) ?? 0,
        };
      });
    if (items.includes("overflow")) {
      setError("لا يمكن إرجاع كمية أكبر من المتبقي.");
      return;
    }
    const parsed = items.filter((item): item is Exclude<typeof item, "overflow" | null> => Boolean(item) && item !== "overflow");
    if (parsed.length === 0) {
      setError("حدد كمية واحدة على الأقل.");
      return;
    }
    setPending(true);
    try {
      saveReturnLocally({ sale: returning, cashier, reason, items: parsed });
      setReturns(readReturns());
      setReturning(null);
      setToast("تم تسجيل المرتجع.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-hidden">
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-card">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold">المبيعات</h2>
        </div>
        {visible.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-muted">لا توجد فواتير مبيعات.</p>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            <ul className="divide-y divide-zinc-100 md:hidden">
              {visible.map((sale) => (
                <li key={sale.idempotency_key} className="px-5 py-3">
                  <p className="font-medium">{formatDateTime(sale.created_at)}</p>
                  <p className="mt-1 text-sm text-muted">
                    {sale.cashier} · {PAYMENT_LABELS[sale.payment_method]}
                  </p>
                  <p className="mt-1 text-sm font-semibold tabular-nums">{formatLyd(toMinor(sale.total) ?? 0)}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => setDetails(sale)} className="min-h-11 rounded-xl border border-line px-3 font-medium">
                      عرض
                    </button>
                    <button type="button" onClick={() => openReturn(sale)} className="min-h-11 rounded-xl border border-line px-3 font-medium">
                      مرتجع
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-start text-muted">
                  <th className="px-5 py-2 font-medium">التاريخ</th>
                  <th className="px-5 py-2 font-medium">الكاشير</th>
                  <th className="px-5 py-2 font-medium">الدفع</th>
                  <th className="px-5 py-2 font-medium">الإجمالي</th>
                  <th className="px-5 py-2 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((sale) => (
                  <tr key={sale.idempotency_key} className="border-b border-zinc-100">
                    <td className="px-5 py-3">{formatDateTime(sale.created_at)}</td>
                    <td className="px-5 py-3">{sale.cashier}</td>
                    <td className="px-5 py-3">{PAYMENT_LABELS[sale.payment_method]}</td>
                    <td className="px-5 py-3 tabular-nums">{formatLyd(toMinor(sale.total) ?? 0)}</td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => setDetails(sale)} className="min-h-11 rounded-xl border border-line px-3 font-medium">
                          عرض
                        </button>
                        <button type="button" onClick={() => openReturn(sale)} className="min-h-11 rounded-xl border border-line px-3 font-medium">
                          مرتجع
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="rounded-2xl border border-line bg-card p-5">
        <h2 className="text-base font-semibold">المرتجعات</h2>
        {returns.length === 0 ? (
          <p className="mt-3 text-sm text-muted">لا توجد مرتجعات بعد.</p>
        ) : (
          <ul className="mt-3 divide-y divide-zinc-100 text-sm">
            {returns.slice(0, 8).map((row) => (
              <li key={row.idempotency_key} className="flex flex-wrap justify-between gap-3 py-2">
                <span>
                  {formatDateTime(row.created_at)} — {row.items.map((item) => item.name).join("، ")}
                </span>
                <span className="tabular-nums font-medium">{formatLyd(toMinor(row.total) ?? 0)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {details ? (
        <Modal title="تفاصيل الفاتورة" onClose={() => setDetails(null)}>
          <p className="text-sm text-muted">
            {formatDateTime(details.created_at)} — {details.cashier} — {PAYMENT_LABELS[details.payment_method]}
          </p>
          <ul className="mt-3 divide-y divide-zinc-100 text-sm">
            {details.items.map((item) => (
              <li key={`${item.product_id}-${item.name}`} className="flex justify-between gap-3 py-2">
                <span>
                  {item.name} × {item.qty}
                </span>
                <span className="tabular-nums">{formatLyd(toMinor(item.line_total) ?? 0)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-base font-semibold tabular-nums">الإجمالي {formatLyd(toMinor(details.total) ?? 0)}</p>
        </Modal>
      ) : null}
      {returning ? (
        <Modal title="تسجيل مرتجع" onClose={() => setReturning(null)}>
          <form className="grid gap-3" onSubmit={submitReturn} noValidate>
            {returning.items.map((item) => {
              const remaining = remainingReturnQty(returning, item.product_id);
              return (
                <label key={item.product_id} className="grid gap-1 text-sm">
                  <span>
                    {item.name} — المتبقي {remaining}
                  </span>
                  <input
                    dir="ltr"
                    inputMode="numeric"
                    disabled={pending || remaining === 0}
                    value={qtys[item.product_id] ?? ""}
                    onChange={(event) => setQtys((current) => ({ ...current, [item.product_id]: event.target.value }))}
                    className="min-h-11 rounded-xl border border-line px-3 tabular-nums disabled:opacity-60"
                  />
                </label>
              );
            })}
            <label className="grid gap-1 text-sm">
              <span>السبب</span>
              <input value={reason} disabled={pending} onChange={(event) => setReason(event.target.value)} className="min-h-11 rounded-xl border border-line px-3" />
            </label>
            {error ? <p role="alert" className="text-sm font-medium">{error}</p> : null}
            <button type="submit" disabled={pending} className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
              {pending ? "جارٍ الحفظ..." : "تأكيد المرتجع"}
            </button>
          </form>
        </Modal>
      ) : null}
      <Toast message={toast} />
    </div>
  );
}
