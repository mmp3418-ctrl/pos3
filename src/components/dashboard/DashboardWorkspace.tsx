"use client";

import { Printer, ReceiptText, TrendingUp, Undo2, Wallet } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Toast } from "@/components/pos/Toast";
import { ReceiptPreview } from "@/components/receipt/ReceiptPreview";
import { useShell } from "@/components/shell/ShellContext";
import { AreaChart } from "@/components/ui/AreaChart";
import { DonutChart } from "@/components/ui/DonutChart";
import { Icon } from "@/components/ui/Icon";
import { Sparkline } from "@/components/ui/Sparkline";
import { fetchProducts, readCachedProducts, subscribeProducts } from "@/lib/catalog";
import {
  deltaPercent,
  invoiceCode,
  periodSnapshot,
  rankedItems,
  revenueSeries,
  salesByCategory,
} from "@/lib/dashboard";
import { formatTime, inRange, previousRange } from "@/lib/dates";
import { fetchExpenses, readExpenses, subscribeExpenses } from "@/lib/expenses";
import { formatLyd, formatLydSigned, toMinor } from "@/lib/money";
import type { SalePayload } from "@/lib/pos/types";
import { printSaleReceipt } from "@/lib/print";
import { fetchPurchases, subscribePurchases } from "@/lib/purchases";
import { PAYMENT_LABELS } from "@/lib/reports";
import { openSales } from "@/lib/return-rpc";
import { fetchReturns, readReturns, subscribeReturns } from "@/lib/returns";
import { fetchSales, readSales, subscribeSales } from "@/lib/sales";
import { readSettings } from "@/lib/settings";

export function DashboardWorkspace() {
  const { search, range } = useShell();
  const [tick, setTick] = useState(0);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<"revenue" | "orders">("revenue");
  const [printSale, setPrintSale] = useState<SalePayload | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const printRef = useRef<HTMLDivElement>(null);
  const products = useMemo(() => readCachedProducts(), [tick]);

  useEffect(() => {
    let cancelled = false;
    const bump = () => setTick((value) => value + 1);
    const stops = [
      subscribeSales(bump),
      subscribeReturns(bump),
      subscribeExpenses(bump),
      subscribePurchases(bump),
      subscribeProducts(bump),
    ];
    void Promise.all([
      fetchSales(),
      fetchReturns(),
      fetchExpenses(),
      fetchPurchases(),
      fetchProducts(),
    ]).finally(() => {
      if (!cancelled) {
        bump();
        setReady(true);
      }
    });
    return () => {
      cancelled = true;
      for (const stop of stops) {
        stop();
      }
    };
  }, []);

  useEffect(() => {
    if (!printSale) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void printSaleReceipt({
        sale: printSale,
        settings: readSettings(),
        node: printRef.current,
      }).then((result) => {
        if (!cancelled) {
          setNotice(result.notice);
          setPrintSale(null);
        }
      });
    }, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [printSale]);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const previous = previousRange(range.from, range.to);
  const returns = readReturns();
  const sales = openSales(readSales(), returns);
  const expenses = readExpenses();
  const current = periodSnapshot(sales, returns, expenses, range.from, range.to);
  const prior = periodSnapshot(sales, returns, expenses, previous.from, previous.to);
  const series = revenueSeries(sales, range.from, range.to, mode);
  const spark = revenueSeries(sales, range.from, range.to, "revenue").map((point) => point.value);
  const categories = salesByCategory(sales, products, range.from, range.to);
  const top = rankedItems(sales, returns, range.from, range.to, previous.from, previous.to);
  const needle = search.trim().toLowerCase();
  const invoices = sales
    .filter((sale) => inRange(sale.created_at, range.from, range.to))
    .filter(
      (sale) =>
        !needle ||
        sale.cashier.toLowerCase().includes(needle) ||
        sale.idempotency_key.toLowerCase().includes(needle) ||
        invoiceCode(sale.idempotency_key).toLowerCase().includes(needle) ||
        sale.items.some((item) => item.name.toLowerCase().includes(needle)),
    )
    .slice(0, 6);

  const cards = [
    {
      key: "sales",
      icon: TrendingUp,
      label: "إجمالي المبيعات",
      value: ready ? formatLyd(current.sales) : "…",
      delta: ready ? deltaPercent(current.sales, prior.sales) : null,
      featured: true,
      spark: ready ? spark : [],
    },
    {
      key: "invoices",
      icon: ReceiptText,
      label: "عدد الفواتير",
      value: ready ? String(current.invoices) : "…",
      delta: ready ? deltaPercent(current.invoices, prior.invoices) : null,
      featured: false,
      spark: ready ? revenueSeries(sales, range.from, range.to, "orders").map((point) => point.value) : [],
    },
    {
      key: "expenses",
      icon: Wallet,
      label: "المصروفات",
      value: ready ? formatLyd(current.expenses) : "…",
      delta: ready ? deltaPercent(current.expenses, prior.expenses) : null,
      featured: false,
      spark: [] as number[],
    },
    {
      key: "returns",
      icon: Undo2,
      label: "المرتجعات",
      value: ready ? formatLyd(current.returns) : "…",
      delta: ready ? deltaPercent(current.returns, prior.returns) : null,
      featured: false,
      spark: [] as number[],
    },
  ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto">
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <article
            key={card.key}
            className={`rounded-2xl border p-4 ${
              card.featured ? "border-transparent bg-kpi text-white" : "border-line bg-card text-ink"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className={`flex items-center gap-2 text-sm ${card.featured ? "text-zinc-300" : "text-muted"}`}>
                  <Icon icon={card.icon} />
                  {card.label}
                </h2>
                <p className="mt-2 text-2xl font-semibold tabular-nums">{card.value}</p>
                <p className={`mt-1 text-xs tabular-nums ${card.featured ? "text-zinc-400" : "text-muted"}`}>
                  {formatDelta(card.delta)}
                </p>
              </div>
              {card.spark.length > 0 ? (
                <Sparkline values={card.spark} stroke={card.featured ? "#ffffff" : "#111827"} />
              ) : null}
            </div>
            {card.featured ? (
              <p className="mt-3 text-xs text-zinc-400">
                {ready ? `الصافي ${formatLydSigned(current.net_sales)}` : "جارٍ التحميل..."}
              </p>
            ) : null}
          </article>
        ))}
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
        <article className="rounded-2xl border border-line bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">نظرة عامة على الإيرادات</h2>
            <div className="flex gap-2">
              {(
                [
                  ["revenue", "الإيرادات"],
                  ["orders", "الطلبات"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  onClick={() => setMode(value)}
                  className={`min-h-10 rounded-xl px-3 text-sm font-medium ${
                    mode === value ? "bg-accent text-white" : "border border-line"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {ready ? (
            <AreaChart points={series} mode={mode} />
          ) : (
            <p className="py-16 text-center text-sm text-muted">جارٍ التحميل...</p>
          )}
        </article>
        <article className="rounded-2xl border border-line bg-card p-5">
          <h2 className="mb-4 text-base font-semibold">المبيعات حسب الفئات</h2>
          {ready ? (
            <DonutChart slices={categories} />
          ) : (
            <p className="py-16 text-center text-sm text-muted">جارٍ التحميل...</p>
          )}
        </article>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <article className="rounded-2xl border border-line bg-card">
          <div className="border-b border-line px-5 py-4">
            <h2 className="text-base font-semibold">أحدث الفواتير</h2>
          </div>
          {!ready ? (
            <p className="px-5 py-10 text-center text-sm text-muted">جارٍ التحميل...</p>
          ) : invoices.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted">لا توجد فواتير في هذه الفترة.</p>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {invoices.map((sale) => (
                <li key={sale.idempotency_key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium tabular-nums">{invoiceCode(sale.idempotency_key)}</p>
                    <p className="text-xs text-muted">
                      {formatTime(sale.created_at)} · {PAYMENT_LABELS[sale.payment_method]}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums font-medium">{formatLyd(toMinor(sale.total) ?? 0)}</span>
                    <button
                      type="button"
                      onClick={() => setPrintSale(sale)}
                      className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-line px-3 text-xs font-medium"
                    >
                      <Icon icon={Printer} />
                      طباعة
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </article>
        <article className="overflow-auto rounded-2xl border border-line bg-card">
          <div className="border-b border-line px-5 py-4">
            <h2 className="text-base font-semibold">الأصناف الأكثر مبيعاً</h2>
          </div>
          {!ready ? (
            <p className="px-5 py-10 text-center text-sm text-muted">جارٍ التحميل...</p>
          ) : top.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted">لا توجد مبيعات في هذه الفترة.</p>
          ) : (
            <>
              <ul className="divide-y divide-zinc-100 md:hidden">
                {top.map((item) => (
                  <li key={item.name} className="px-5 py-3 text-sm">
                    <p className="font-medium">{item.name}</p>
                    <p className="mt-1 tabular-nums text-muted">
                      {item.qty} طلب · {formatLyd(item.total)} · {formatDelta(item.growth)}
                    </p>
                  </li>
                ))}
              </ul>
              <table className="hidden w-full text-sm md:table">
                <thead>
                  <tr className="border-b border-line text-start text-muted">
                    <th className="px-5 py-2 font-medium">الصنف</th>
                    <th className="px-5 py-2 font-medium">الطلبات</th>
                    <th className="px-5 py-2 font-medium">الإيرادات</th>
                    <th className="px-5 py-2 font-medium">النمو</th>
                  </tr>
                </thead>
                <tbody>
                  {top.map((item) => (
                    <tr key={item.name} className="border-b border-zinc-100">
                      <td className="px-5 py-3 font-medium">{item.name}</td>
                      <td className="px-5 py-3 tabular-nums">{item.qty}</td>
                      <td className="px-5 py-3 tabular-nums">{formatLyd(item.total)}</td>
                      <td className="px-5 py-3 tabular-nums text-muted">{formatDelta(item.growth)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </article>
      </section>
      <div className="hidden">
        <div ref={printRef}>{printSale ? <ReceiptPreview settings={readSettings()} sale={printSale} /> : null}</div>
      </div>
      <Toast message={notice} />
    </div>
  );
}

function formatDelta(value: number | null): string {
  if (value === null) {
    return "—";
  }
  const sign = value > 0 ? "+" : "";
  return `${sign}${value}% عن الفترة السابقة`;
}
