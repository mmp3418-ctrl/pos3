"use client";

import { InstantModule } from "@/components/layout/InstantModule";
import { ExpensesWorkspace } from "@/components/expenses/ExpensesWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { loadExpensesModule } from "@/lib/data/expenses";
import { useAppSync } from "@/providers/AppSyncProvider";

export function ExpensesInstantPage() {
  const { profile } = useAppSync();

  if (!profile.id) {
    return <PageHeader title="المصروفات والورديات" />;
  }

  return (
    <InstantModule
      cacheKey="expenses"
      title="المصروفات والورديات"
      load={(db) => loadExpensesModule(db, profile.id)}
    >
      {(catalog) => (
        <ExpensesWorkspace
          userId={profile.id}
          initialShift={catalog.shift}
          initialExpenses={catalog.expenses}
          currency={catalog.currency_code}
          locale={catalog.locale}
          timezone={catalog.timezone}
        />
      )}
    </InstantModule>
  );
}
