"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Printer } from "lucide-react";

import { DashboardWorkspace } from "@/components/dashboard/DashboardWorkspace";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { loadStoreKpis, type StoreKpis } from "@/lib/data/reports";
import { downloadFile } from "@/lib/download";
import { formatCurrency } from "@/lib/format";
import { printLargeDocument } from "@/lib/hardware/printerManager";
import { createClient } from "@/lib/supabase/client";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function ReportsWorkspace({ initialKpis }: { initialKpis: StoreKpis }) {
  const { storeSettings } = useAppSync();
  const [kpis, setKpis] = useState(initialKpis);
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const currency = storeSettings.currency_code || kpis.currency_code;
  const locale = storeSettings.locale || kpis.locale;

  const refresh = useCallback(async () => {
    try {
      setKpis(await loadStoreKpis(createClient(), { from, to }));
      setError(null);
    } catch {
      setError("تعذر تحديث التقارير.");
    }
  }, [from, to]);

  useDomainSync(["reports", "sales", "customers", "products", "expenses", "purchases", "shifts"], refresh);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const rows = useMemo(
    () => [
      ["المبيعات", String(kpis.sales_count), formatCurrency(kpis.sales_total_minor, currency, locale)],
      ["المرتجعات", "—", formatCurrency(kpis.refunds_total_minor, currency, locale)],
      ["المشتريات", String(kpis.purchases_count), formatCurrency(kpis.purchases_total_minor, currency, locale)],
      ["المصروفات", "—", formatCurrency(kpis.expenses_total_minor, currency, locale)],
      ["الديون المفتوحة", String(kpis.customers_count), formatCurrency(kpis.receivables_minor, currency, locale)],
      ["الورديات", String(kpis.shifts_count), formatCurrency(kpis.net_profit_minor, currency, locale)],
    ],
    [currency, kpis, locale],
  );

  function exportCsv() {
    const header = "البند,العدد,القيمة";
    const body = rows.map((row) => row.join(",")).join("\n");
    downloadFile(`تقارير-${from}-${to}.csv`, `\uFEFF${header}\n${body}\n`, "text/csv;charset=utf-8");
  }

  return (
    <div className="report-print space-y-6">
      <PageHeader
        title="التقارير"
        description={`من ${from} إلى ${to}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="report-from">
              من تاريخ
            </label>
            <input
              id="report-from"
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className="app-field py-2"
            />
            <label className="sr-only" htmlFor="report-to">
              إلى تاريخ
            </label>
            <input
              id="report-to"
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className="app-field py-2"
            />
            <button type="button" className="no-print btn-secondary" onClick={exportCsv}>
              <Icon icon={Download} />
              تصدير
            </button>
            <button type="button" className="no-print btn-secondary" onClick={() => void printLargeDocument()}>
              <Icon icon={Printer} />
              طباعة
            </button>
          </div>
        }
      />
      {error ? (
        <p role="alert" className="text-sm font-medium text-foreground">
          {error}
        </p>
      ) : null}
      <div className="table-scroll app-card overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-muted">
            <tr>
              <th className="p-3 text-start font-medium">البند</th>
              <th className="p-3 text-end font-medium">العدد</th>
              <th className="p-3 text-end font-medium">القيمة</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, count, amount]) => (
              <tr key={label} className="border-t border-zinc-100">
                <td className="p-3">{label}</td>
                <td className="p-3 text-end tabular-nums">{count}</td>
                <td className="p-3 text-end tabular-nums font-medium">{amount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DashboardWorkspace key={`${from}-${to}`} initialKpis={kpis} title="تفاصيل التقارير" />
    </div>
  );
}
