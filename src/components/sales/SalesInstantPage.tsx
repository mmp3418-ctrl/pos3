"use client";

import { InstantModule } from "@/components/layout/InstantModule";
import { SalesWorkspace } from "@/components/sales/SalesWorkspace";
import { loadSalesModule } from "@/lib/data/sales";

export function SalesInstantPage() {
  return (
    <InstantModule
      cacheKey="sales"
      title="المبيعات والمرتجعات"
      load={(db) => loadSalesModule(db)}
    >
      {(catalog) => (
        <SalesWorkspace
          store={catalog.store}
          sales={catalog.sales}
          truncated={catalog.truncated}
        />
      )}
    </InstantModule>
  );
}
