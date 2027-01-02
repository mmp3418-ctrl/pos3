"use client";

import { AppLink as Link } from "@/components/layout/AppLink";
import { useCallback, useState } from "react";
import { ChevronLeft, Printer, ReceiptText, TrendingUp, Users, Wallet } from "lucide-react";

import { CategoryDonut } from "@/components/dashboard/CategoryDonut";
import { RevenueChart } from "@/components/dashboard/RevenueChart";
import { Sparkline } from "@/components/dashboard/Sparkline";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { printLargeDocument } from "@/lib/hardware/printerManager";
import { loadStoreKpis, type StoreKpis } from "@/lib/data/reports";
import { formatCurrency } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";

function Panel({
  title,
  href,
  children,
}: {
  title: string;
  href?: string;
  children: React.ReactNode;
}) {
  return (
    <article className="app-card min-w-0">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
        {href ? (
          <Link
            href={href}
            className="no-print inline-flex items-center gap-1 rounded-md text-sm text-zinc-500 transition-colors duration-150 hover:text-zinc-900"
          >
            عرض الكل
            <Icon icon={ChevronLeft} size="sm" className="ltr:-scale-x-100" />
          </Link>
        ) : null}
      </div>
      {children}
    </article>
  );
}

function EmptyNote({ children }: { children: React.ReactNode }) {
  return <p className="py-8 text-center text-sm text-zinc-500">{children}</p>;
}

export function DashboardWorkspace({
  initialKpis,
  title = "لوحة التحكم",
  description,
}: {
  initialKpis: StoreKpis;
  title?: string;
  description?: string;
}) {
  const { storeSettings } = useAppSync();
  const [kpis, setKpis] = useState(initialKpis);
  const [error, setError] = useState<string | null>(null);
  const currency = storeSettings.currency_code || kpis.currency_code;
  const locale = storeSettings.locale || kpis.locale;
  const sparkValues = kpis.revenue_series.map((point) => point.total_minor);

  const refresh = useCallback(async () => {
    try {
      setKpis(await loadStoreKpis(createClient()));
      setError(null);
    } catch {
      setError("تعذر تحديث مؤشرات لوحة التحكم.");
    }
  }, []);

  useDomainSync(["all", "reports", "sales", "customers", "products", "expenses"], refresh);

  const cards = [
    {
      label: "الإيرادات",
      value: formatCurrency(kpis.sales_total_minor, currency, locale),
      icon: Wallet,
      trend: true,
    },
    { label: "عدد المبيعات", value: String(kpis.sales_count), icon: ReceiptText },
    {
      label: "الديون المفتوحة",
      value: formatCurrency(kpis.receivables_minor, currency, locale),
      icon: Users,
    },
    {
      label: "المصروفات",
      value: formatCurrency(kpis.expenses_total_minor, currency, locale),
      icon: TrendingUp,
    },
  ];

  return (
    <div className="report-print space-y-6">
      <PageHeader
        title={title}
        description={description}
        action={
          <button
            type="button"
            onClick={() => {
              void printLargeDocument();
            }}
            className="no-print btn-secondary"
          >
            <Icon icon={Printer} />
            طباعة التقرير
          </button>
        }
      />
      {error ? (
        <p role="alert" className="text-sm font-medium text-foreground">
          {error}
        </p>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <article key={card.label} className="app-card min-w-0">
            <div className="flex items-center gap-2.5 text-sm text-zinc-500">
              <Icon icon={card.icon} size="sm" />
              <p>{card.label}</p>
            </div>
            <div className="mt-4 flex min-h-8 flex-wrap items-end justify-between gap-3">
              <p className="text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums">
                {card.value}
              </p>
              {card.trend && sparkValues.some((value) => value > 0) ? (
                <Sparkline values={sparkValues} />
              ) : null}
            </div>
          </article>
        ))}
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(20rem,1fr)]">
        <Panel title="الإيرادات">
          <RevenueChart series={kpis.revenue_series} currency={currency} locale={locale} />
        </Panel>
        <Panel title="المبيعات حسب التصنيف">
          <CategoryDonut slices={kpis.category_sales} currency={currency} locale={locale} />
        </Panel>
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <Panel title="الأصناف الأكثر مبيعًا" href="/products">
          {kpis.top_products.length === 0 ? (
            <EmptyNote>لا توجد مبيعات أصناف بعد.</EmptyNote>
          ) : (
            <div className="table-scroll">
              <table className="min-w-full text-sm">
                <thead className="text-muted">
                  <tr>
                    <th className="pb-3 text-start font-medium">الصنف</th>
                    <th className="px-3 pb-3 text-end font-medium">الكمية</th>
                    <th className="pb-3 text-end font-medium">الإيراد</th>
                  </tr>
                </thead>
                <tbody>
                  {kpis.top_products.map((product) => (
                    <tr key={product.name} className="border-t border-zinc-100">
                      <td className="py-3">{product.name}</td>
                      <td className="px-3 py-3 text-end text-zinc-500 tabular-nums font-medium">
                        {product.qty}
                      </td>
                      <td className="py-3 text-end tabular-nums font-medium">
                        {formatCurrency(product.revenue_minor, currency, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="أحدث الفواتير" href="/sales">
          {kpis.recent_orders.length === 0 ? (
            <EmptyNote>لا توجد فواتير بعد.</EmptyNote>
          ) : (
            <ul className="-my-3 divide-y divide-zinc-100">
              {kpis.recent_orders.map((order) => (
                <li key={order.invoice_number} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{order.customer_name}</p>
                    <p className="text-zinc-500">
                      <bdi dir="ltr" className="tabular-nums font-medium">
                        {order.invoice_number}
                      </bdi>
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p className="tabular-nums font-medium">
                      {formatCurrency(order.total_minor, currency, locale)}
                    </p>
                    <p className="text-zinc-500">{order.status_label}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="تنبيهات المخزون المنخفض" href="/products">
          {(kpis.low_stock_alerts ?? []).length === 0 ? (
            <EmptyNote>لا توجد أصناف منخفضة المخزون.</EmptyNote>
          ) : (
            <ul className="-my-3 divide-y divide-zinc-100">
              {(kpis.low_stock_alerts ?? []).map((item) => (
                <li key={item.name} className="flex items-center justify-between gap-3 py-3">
                  <span className="truncate">{item.name}</span>
                  <span className="text-zinc-500 tabular-nums font-medium">{item.stock}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </section>
    </div>
  );
}
