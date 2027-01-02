"use client";

import { useEffect, useMemo, useState } from "react";

import { downloadCsv } from "@/lib/csv";
import { rangeForPreset, toIsoDate, type DatePreset } from "@/lib/dates";
import { fetchExpenses, readExpenses, subscribeExpenses } from "@/lib/expenses";
import { formatLyd, formatLydSigned } from "@/lib/money";
import { fetchPurchases, readPurchases, subscribePurchases } from "@/lib/purchases";
import { buildKpis, PAYMENT_LABELS, paymentBreakdown, topSellingItems } from "@/lib/reports";
import { fetchReturns, readReturns, subscribeReturns } from "@/lib/returns";
import { fetchSales, readSales, subscribeSales } from "@/lib/sales";

const field = "min-h-11 rounded-xl border border-line bg-white px-3 text-ink";

export function ReportsWorkspace() {
  const [preset, setPreset] = useState<DatePreset>("today");
  const [customFrom, setCustomFrom] = useState(() => toIsoDate(new Date()));
  const [customTo, setCustomTo] = useState(() => toIsoDate(new Date()));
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

  const range = rangeForPreset(preset, customFrom, customTo);
  const kpis = useMemo(
    () => buildKpis(readSales(), readReturns(), readPurchases(), readExpenses(), range.from, range.to),
    [range.from, range.to, tick],
  );
  const payments = useMemo(() => paymentBreakdown(readSales(), range.from, range.to), [range.from, range.to, tick]);
  const topItems = useMemo(
    () => topSellingItems(readSales(), readReturns(), range.from, range.to),
    [range.from, range.to, tick],
  );

  const cards = [
    { label: "إجمالي المبيعات", value: kpis.sales },
    { label: "المرتجعات", value: kpis.returns },
    { label: "صافي المبيعات", value: kpis.net_sales },
    { label: "المشتريات", value: kpis.purchases },
    { label: "المصروفات", value: kpis.expenses },
    { label: "صافي الربح التقديري", value: kpis.profit },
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
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      <section className="no-print rounded-2xl border border-line bg-card p-5">
        <h2 className="text-base font-semibold">فترة التقرير</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {([
            ["today", "اليوم"],
            ["last7", "آخر 7 أيام"],
            ["month", "هذا الشهر"],
            ["custom", "مخصص"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={preset === value}
              onClick={() => setPreset(value)}
              className={`min-h-11 rounded-full px-4 text-sm font-medium ${
                preset === value ? "bg-accent text-white" : "border border-line bg-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {preset === "custom" ? (
          <div className="mt-3 flex flex-wrap gap-3">
            <label className="grid gap-1 text-sm">
              <span>من</span>
              <input type="date" dir="ltr" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} className={field} />
            </label>
            <label className="grid gap-1 text-sm">
              <span>إلى</span>
              <input type="date" dir="ltr" value={customTo} onChange={(event) => setCustomTo(event.target.value)} className={field} />
            </label>
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => window.print()} className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white">
            طباعة
          </button>
          <button type="button" onClick={exportCsv} className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium">
            تصدير CSV
          </button>
        </div>
      </section>
      <p className="text-sm text-muted">من {range.from} إلى {range.to}</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => (
          <article key={card.label} className="rounded-2xl border border-line bg-card p-4">
            <h3 className="text-sm text-muted">{card.label}</h3>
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
