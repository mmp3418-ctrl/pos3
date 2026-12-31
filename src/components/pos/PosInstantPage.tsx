"use client";

import { InstantModule } from "@/components/layout/InstantModule";
import { PosWorkspace } from "@/components/pos/PosWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { loadPosCatalog } from "@/lib/data/pos";
import { useAppSync } from "@/providers/AppSyncProvider";

export function PosInstantPage() {
  const { profile, activeShift } = useAppSync();

  if (!profile.id) {
    return <PageHeader title="نقطة البيع" />;
  }

  return (
    <InstantModule
      cacheKey="pos"
      title="نقطة البيع"
      load={(db) => loadPosCatalog(db)}
    >
      {(catalog) => (
        <PosWorkspace
          userId={profile.id}
          cashierName={profile.full_name?.trim() || profile.username}
          initialShift={
            activeShift
              ? {
                  id: activeShift.id,
                  opened_at: activeShift.opened_at,
                  status: activeShift.status,
                }
              : null
          }
          store={catalog.store}
          categories={catalog.categories}
          initialProducts={catalog.products}
          customers={catalog.customers}
        />
      )}
    </InstantModule>
  );
}
