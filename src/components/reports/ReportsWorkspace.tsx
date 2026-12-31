"use client";

import { DashboardWorkspace } from "@/components/dashboard/DashboardWorkspace";
import type { StoreKpis } from "@/lib/data/reports";

export function ReportsWorkspace({ initialKpis }: { initialKpis: StoreKpis }) {
  return (
    <DashboardWorkspace
      initialKpis={initialKpis}
      title="التقارير"
      description=""
    />
  );
}
