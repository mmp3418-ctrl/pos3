"use client";

import { InstantModule } from "@/components/layout/InstantModule";
import { ProductsWorkspace } from "@/components/products/ProductsWorkspace";
import { loadProductsModule } from "@/lib/data/inventory";
import { useAppSync } from "@/providers/AppSyncProvider";

export function ProductsInstantPage({ search }: { search: string }) {
  const searchParams = new URLSearchParams(search);
  const initialSearch = searchParams.get("q") ?? "";
  const lowStock = searchParams.get("stock") === "low";
  const { profile } = useAppSync();

  if (!profile.id) {
    return null;
  }

  return (
    <InstantModule
      cacheKey="products"
      title="المنتجات والمخزون"
      hideHeader
      load={(db) => loadProductsModule(db, profile.role)}
    >
      {(catalog) => (
        <ProductsWorkspace
          key={`${initialSearch}|${lowStock}`}
          initialLowStockOnly={lowStock}
          role={profile.role}
          userId={profile.id}
          store={catalog.store}
          categories={catalog.categories}
          products={catalog.products}
          initialSearch={initialSearch}
        />
      )}
    </InstantModule>
  );
}
