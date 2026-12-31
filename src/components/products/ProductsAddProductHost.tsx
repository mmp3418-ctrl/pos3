"use client";

import { useEffect, useState } from "react";

import { AddProductModal } from "@/components/products/AddProductModal";
import { BarcodePreviewModal } from "@/components/products/BarcodePreviewModal";
import {
  subscribeAddProductOpen,
  subscribeBarcodePreviewOpen,
  type BarcodePreviewProduct,
} from "@/lib/products/add-product-ui";
import { useAppSync } from "@/providers/AppSyncProvider";

export function ProductsAddProductHost() {
  const { profile, storeSettings } = useAppSync();
  const [addOpen, setAddOpen] = useState(false);
  const [preview, setPreview] = useState<BarcodePreviewProduct | null>(null);

  useEffect(() => {
    const stopAdd = subscribeAddProductOpen(() => setAddOpen(true));
    const stopPreview = subscribeBarcodePreviewOpen((product) => setPreview(product));
    return () => {
      stopAdd();
      stopPreview();
    };
  }, []);

  const store = {
    store_name: storeSettings.store_name,
    logo_url: storeSettings.logo_url,
    currency_code: storeSettings.currency_code,
    locale: storeSettings.locale,
  };

  return (
    <>
      <AddProductModal
        key={addOpen ? "add-product-open" : "add-product-closed"}
        open={addOpen}
        store={store}
        barcodePrefix={storeSettings.barcode_prefix}
        role={profile.role}
        userId={profile.id}
        onClose={() => setAddOpen(false)}
        onSaved={(product) => {
          setPreview(product);
        }}
      />
      <BarcodePreviewModal
        open={Boolean(preview)}
        store={store}
        product={preview}
        onClose={() => setPreview(null)}
      />
    </>
  );
}
