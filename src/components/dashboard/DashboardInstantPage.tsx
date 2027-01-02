"use client";

import { DashboardWorkspace } from "@/components/dashboard/DashboardWorkspace";
import { InstantModule } from "@/components/layout/InstantModule";
import { loadStoreKpis, type StoreKpis } from "@/lib/data/reports";

const EMPTY_KPIS: StoreKpis = {
  sales_count: 0,
  sales_total_minor: 0,
  refunds_total_minor: 0,
  expenses_total_minor: 0,
  receivables_minor: 0,
  payables_minor: 0,
  low_stock_count: 0,
  net_profit_minor: 0,
  customers_count: 0,
  purchases_count: 0,
  purchases_total_minor: 0,
  shifts_count: 0,
  revenue_series: [],
  category_sales: [],
  top_products: [],
  recent_orders: [],
  low_stock_alerts: [],
  customer_locations: [],
  currency_code: "LYD",
  locale: "ar-LY",
};

export function DashboardInstantPage({
  title = "لوحة التحكم",
}: {
  title?: string;
}) {
  return (
    <InstantModule
      cacheKey={title === "التقارير" ? "reports" : "dashboard"}
      title={title}
      load={(db) => loadStoreKpis(db)}
    >
      {(kpis) => (
        <DashboardWorkspace initialKpis={kpis ?? EMPTY_KPIS} title={title} description="" />
      )}
    </InstantModule>
  );
}
