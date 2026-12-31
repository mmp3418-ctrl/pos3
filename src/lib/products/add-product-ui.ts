export const ADD_PRODUCT_OPEN_EVENT = "manzuma:open-add-product";
export const BARCODE_PREVIEW_OPEN_EVENT = "manzuma:open-barcode-preview";

export type BarcodePreviewProduct = {
  id?: string;
  name: string;
  barcode: string;
  salePriceMinor: number;
};

export function openAddProduct(): void {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new Event(ADD_PRODUCT_OPEN_EVENT));
}

export function subscribeAddProductOpen(listener: () => void): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  window.addEventListener(ADD_PRODUCT_OPEN_EVENT, listener);
  return () => window.removeEventListener(ADD_PRODUCT_OPEN_EVENT, listener);
}

export function openBarcodePreview(product: BarcodePreviewProduct): void {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(
    new CustomEvent<BarcodePreviewProduct>(BARCODE_PREVIEW_OPEN_EVENT, {
      detail: product,
    }),
  );
}

export function subscribeBarcodePreviewOpen(
  listener: (product: BarcodePreviewProduct) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  function handleEvent(event: Event) {
    const detail = (event as CustomEvent<BarcodePreviewProduct>).detail;
    if (detail?.barcode) {
      listener(detail);
    }
  }

  window.addEventListener(BARCODE_PREVIEW_OPEN_EVENT, handleEvent);
  return () => window.removeEventListener(BARCODE_PREVIEW_OPEN_EVENT, handleEvent);
}
