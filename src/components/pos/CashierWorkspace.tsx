"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CartPanel, MobileCartDock } from "@/components/pos/CartPanel";
import { ConfirmDialog } from "@/components/pos/ConfirmDialog";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { SplitPaymentDialog } from "@/components/pos/SplitPaymentDialog";
import { Toast } from "@/components/pos/Toast";
import { ReceiptPreview } from "@/components/receipt/ReceiptPreview";
import { useShell } from "@/components/shell/ShellContext";
import { fetchProducts, readCachedProducts, subscribeProducts, writeCachedProducts } from "@/lib/catalog";
import { grandTotalMinor } from "@/lib/pos/cart-math";
import { addProduct, removeItem, setQty } from "@/lib/pos/cart";
import { decrementStock } from "@/lib/pos/product-fields";
import type { CafeProduct, CartItem, PaymentMethod, SalePayload } from "@/lib/pos/types";
import { startPrinterDiscovery } from "@/lib/installed-printers";
import { printSaleReceipt } from "@/lib/print";
import { syncFailureText } from "@/lib/sync-logic";
import { buildSale, commitSale } from "@/lib/sales";
import { readSettings } from "@/lib/settings";

export function CashierWorkspace({ cashier }: { cashier: string }) {
  const { search } = useShell();
  const [products, setProducts] = useState<CafeProduct[]>(() => readCachedProducts());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState("الكل");
  const [items, setItems] = useState<CartItem[]>([]);
  const [discountInput, setDiscountInput] = useState("");
  const [pending, setPending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [printSale, setPrintSale] = useState<SalePayload | null>(null);
  const printRef = useRef<HTMLDivElement>(null);

  const totals = useMemo(() => grandTotalMinor(items, discountInput), [discountInput, items]);
  const categories = useMemo(
    () => [...new Set(products.map((product) => product.category))].sort((a, b) => a.localeCompare(b, "ar")),
    [products],
  );
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return products.filter((product) => {
      if (category !== "الكل" && product.category !== category) {
        return false;
      }
      return !needle || product.name.toLowerCase().includes(needle);
    });
  }, [category, products, search]);

  const refreshProducts = useCallback(async () => {
    try {
      setProducts(await fetchProducts());
      setError(null);
    } catch {
      setError("تعذر تحميل قائمة الأصناف.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshProducts();
    return subscribeProducts(() => {
      setProducts(readCachedProducts());
    });
  }, [refreshProducts]);

  // The cashier stays mounted on every page, so this runs as soon as the app opens.
  useEffect(() => startPrinterDiscovery((name) => setToast(`تم التعرف على Xprinter 80: ${name}`)), []);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), toast.includes("تعذرت") || toast.includes("الانتظار") ? 6000 : 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!printSale) {
      return;
    }
    let cancelled = false;
    const settings = readSettings();
    if (!settings.auto_print || settings.print_mode === "disabled") {
      setPrintSale(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void printSaleReceipt({
        sale: printSale,
        settings,
        node: printRef.current,
      }).then((result) => {
        if (cancelled) {
          return;
        }
        if (result.notice) {
          setToast(result.notice);
        }
        setPrintSale(null);
      });
    }, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [printSale]);

  async function completeSale(
    method: PaymentMethod,
    amounts: { cash: number; card: number; bank: number },
  ) {
    if (pending || items.length === 0) {
      return;
    }
    setPending(true);
    const payload = buildSale({
      cashier,
      items,
      discountInput,
      paymentMethod: method,
      cashMinor: amounts.cash,
      cardMinor: amounts.card,
      bankMinor: amounts.bank,
    });
    const next = decrementStock(readCachedProducts(), items);
    writeCachedProducts(next, true);
    setProducts(next);
    setItems([]);
    setDiscountInput("");
    setSplitOpen(false);
    setCartOpen(false);
    setPrintSale(payload);
    const result = await commitSale(payload);
    if (result.synced) {
      setToast("تم تسجيل الفاتورة بنجاح");
    } else {
      console.error("[pos] cafe_create_sale", result.error, payload);
      setToast(syncFailureText(result.error));
    }
    setPending(false);
  }

  function handleCancel() {
    if (items.length === 0) {
      setDiscountInput("");
      setCartOpen(false);
      return;
    }
    setCancelOpen(true);
  }

  const cartProps = {
    items,
    discountInput,
    subtotalMinor: totals.subtotal,
    discountMinor: totals.discount,
    totalMinor: totals.total,
    pending,
    onDiscount: setDiscountInput,
    onIncrease: (id: string) =>
      setItems((current) => {
        const item = current.find((entry) => entry.product_id === id);
        const product = products.find((entry) => entry.id === id);
        if (!item || !product || item.qty >= product.stock) {
          if (item && product && item.qty >= product.stock) {
            setToast("لا توجد كمية كافية.");
          }
          return current;
        }
        return setQty(current, id, item.qty + 1);
      }),
    onDecrease: (id: string) =>
      setItems((current) => {
        const item = current.find((entry) => entry.product_id === id);
        return item ? setQty(current, id, item.qty - 1) : current;
      }),
    onRemove: (id: string) => setItems((current) => removeItem(current, id)),
    onCash: () => void completeSale("cash", { cash: totals.total, card: 0, bank: 0 }),
    onCard: () => void completeSale("card", { cash: 0, card: totals.total, bank: 0 }),
    onBank: () => void completeSale("bank_transfer", { cash: 0, card: 0, bank: totals.total }),
    onSplit: () => setSplitOpen(true),
    onCancel: handleCancel,
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden pb-[calc(15rem+env(safe-area-inset-bottom,0px))] lg:flex-row lg:pb-0">
      <ProductGrid
        products={visible}
        categories={categories}
        category={category}
        loading={loading}
        error={error}
        onCategory={setCategory}
        onAdd={(product) =>
          setItems((current) => {
            const inCart = current.find((entry) => entry.product_id === product.id)?.qty ?? 0;
            if (product.stock <= inCart) {
              setToast("لا توجد كمية كافية.");
              return current;
            }
            return addProduct(current, product);
          })
        }
      />
      <CartPanel {...cartProps} />
      <MobileCartDock
        {...cartProps}
        open={cartOpen}
        onToggle={() => setCartOpen((value) => !value)}
        onClose={() => setCartOpen(false)}
      />
      {splitOpen ? (
        <SplitPaymentDialog
          totalMinor={totals.total}
          pending={pending}
          onClose={() => setSplitOpen(false)}
          onConfirm={(parts) => void completeSale("split", parts)}
        />
      ) : null}
      {cancelOpen ? (
        <ConfirmDialog
          title="إلغاء الفاتورة"
          message="سيتم تفريغ السلة الحالية. هل تريد المتابعة؟"
          confirmLabel="تفريغ السلة"
          onClose={() => setCancelOpen(false)}
          onConfirm={() => {
            setItems([]);
            setDiscountInput("");
            setCancelOpen(false);
            setCartOpen(false);
          }}
        />
      ) : null}
      <div className="pointer-events-none fixed start-0 top-0 h-0 w-0 overflow-hidden" aria-hidden="true">
        <div ref={printRef}>{printSale ? <ReceiptPreview settings={readSettings()} sale={printSale} /> : null}</div>
      </div>
      <Toast message={toast} offsetClass="bottom-[calc(15.5rem+env(safe-area-inset-bottom,0px))] lg:bottom-6" />
    </div>
  );
}
