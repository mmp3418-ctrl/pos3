"use client";

import { Download, Printer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { useShell } from "@/components/shell/ShellContext";
import { downloadCsv } from "@/lib/csv";
import { fetchExpenses, readExpenses, subscribeExpenses } from "@/lib/expenses";
import { formatLyd, formatLydSigned } from "@/lib/money";
import { fetchPurchases, readPurchases, subscribePurchases } from "@/lib/purchases";
import { buildKpis, PAYMENT_LABELS, paymentBreakdown, topSellingItems } from "@/lib/reports";
import { openSales } from "@/lib/return-rpc";
import { fetchReturns, readReturns, subscribeReturns } from "@/lib/returns";
import { fetchSales, readSales, subscribeSales } from "@/lib/sales";

export function ReportsWorkspace() {
  const { range } = useShell();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const bump = () => setTick((value) => value + 1);
    const stops = [
      subscribeSales(bump),
      subscribeReturns(bump),
      subscribePurchases(bump),
      subscribeExpenses(bump),
    ];
    void Promise.all([fetchSales(), fetchReturns(), fetchPurchases(), fetchExpenses()]).then(bump);
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, []);

  const kpis = useMemo(
    () => buildKpis(readSales(), readReturns(), readPurchases(), readExpenses(), range.from, range.to),
    [range.from, range.to, tick],
  );
  const payments = useMemo(
    () => paymentBreakdown(openSales(readSales(), readReturns()), range.from, range.to),
    [range.from, range.to, tick],
  );
  const topItems = useMemo(
    () => topSellingItems(openSales(readSales(), readReturns()), readReturns(), range.from, range.to),
    [range.from, range.to, tick],
  );

  const cards = [
    { label: "إجمالي المبيعات", value: kpis.sales, featured: true },
    { label: "المرتجعات", value: kpis.returns, featured: false },
    { label: "صافي المبيعات", value: kpis.net_sales, featured: false },
    { label: "المشتريات", value: kpis.purchases, featured: false },
    { label: "المصروفات", value: kpis.expenses, featured: false },
    { label: "صافي الربح التقديري", value: kpis.profit, featured: false },
  ];

  function exportCsv() {
    downloadCsv(`تقرير-كافيه-7070-${range.from}-${range.to}.csv`, [
      ["البند", "القيمة"],
      ...cards.map((card) => [card.label, formatLydSigned(card.value)]),
      ["", ""],
      ["طريقة الدفع", "المبلغ"],
      ...Object.entries(PAYMENT_LABELS).map(([key, label]) => [label, formatLyd(payments[key as keyof typeof payments])]),
      ["", ""],
      ["الصنف", "الكمية", "الإجمالي"],
      ...topItems.map((item) => [item.name, item.qty, formatLyd(item.total)]),
    ]);
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto">
      <section className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card px-5 py-4">
        <p className="text-sm text-muted">
          من {range.from} إلى {range.to}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => window.print()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-white">
            <Icon icon={Printer} />
            طباعة
          </button>
          <button type="button" onClick={exportCsv} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-4 text-sm font-medium">
            <Icon icon={Download} />
            تصدير CSV
          </button>
        </div>
      </section>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => (
          <article
            key={card.label}
            className={`rounded-2xl border p-4 ${card.featured ? "border-transparent bg-kpi text-white" : "border-line bg-card"}`}
          >
            <h3 className={`text-sm ${card.featured ? "text-zinc-300" : "text-muted"}`}>{card.label}</h3>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{formatLydSigned(card.value)}</p>
          </article>
        ))}
      </div>
      <section className="rounded-2xl border border-line bg-card p-5">
        <h3 className="text-base font-semibold">تفصيل طرق الدفع</h3>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {Object.entries(PAYMENT_LABELS).map(([key, label]) => (
            <li key={key} className="flex justify-between gap-3 rounded-xl border border-line px-3 py-2 text-sm">
              <span>{label}</span>
              <span className="tabular-nums font-medium">{formatLyd(payments[key as keyof typeof payments])}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-2xl border border-line bg-card p-5">
        <h3 className="text-base font-semibold">الأصناف الأكثر مبيعاً</h3>
        {topItems.length === 0 ? (
          <p className="mt-3 text-sm text-muted">لا توجد مبيعات في هذه الفترة.</p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="border-b border-line text-start text-muted">
                <th className="py-2 font-medium">الصنف</th>
                <th className="py-2 font-medium">الكمية</th>
                <th className="py-2 font-medium">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {topItems.map((item) => (
                <tr key={item.name} className="border-b border-zinc-100">
                  <td className="py-2">{item.name}</td>
                  <td className="py-2 tabular-nums">{item.qty}</td>
                  <td className="py-2 tabular-nums">{formatLyd(item.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
