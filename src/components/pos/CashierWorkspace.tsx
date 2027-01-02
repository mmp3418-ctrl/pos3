"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { CartPanel } from "@/components/pos/CartPanel";
import { ConfirmDialog } from "@/components/pos/ConfirmDialog";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { SplitPaymentDialog } from "@/components/pos/SplitPaymentDialog";
import { Toast } from "@/components/pos/Toast";
import { ReceiptPreview } from "@/components/receipt/ReceiptPreview";
import { Modal } from "@/components/ui/Modal";
import { fetchProducts, readCachedProducts, subscribeProducts, writeCachedProducts } from "@/lib/catalog";
import { grandTotalMinor } from "@/lib/pos/cart-math";
import { addProduct, removeItem, setQty } from "@/lib/pos/cart";
import { decrementStock } from "@/lib/pos/product-fields";
import type { CafeProduct, CartItem, PaymentMethod, SalePayload } from "@/lib/pos/types";
import { printNode } from "@/lib/print";
import { buildSale, enqueueSale } from "@/lib/sales";
import { readSettings } from "@/lib/settings";
import { useShell } from "@/components/shell/ShellContext";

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
  const [receipt, setReceipt] = useState<SalePayload | null>(null);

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

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function completeSale(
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
    enqueueSale(payload);
    const next = decrementStock(readCachedProducts(), items);
    writeCachedProducts(next, true);
    setProducts(next);
    setItems([]);
    setDiscountInput("");
    setSplitOpen(false);
    setToast("تم تسجيل الفاتورة بنجاح");
    setReceipt(payload);
    setPending(false);
    const settings = readSettings();
    if (settings.auto_print) {
      window.setTimeout(() => {
        const node = document.getElementById("sale-receipt");
        if (node instanceof HTMLElement) {
          printNode(node, settings.silent_print);
        }
      }, 80);
    }
  }

  function handleCancel() {
    if (items.length === 0) {
      setDiscountInput("");
      return;
    }
    setCancelOpen(true);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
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
      <CartPanel
        items={items}
        discountInput={discountInput}
        subtotalMinor={totals.subtotal}
        discountMinor={totals.discount}
        totalMinor={totals.total}
        pending={pending}
        onDiscount={setDiscountInput}
        onIncrease={(id) =>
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
          })
        }
        onDecrease={(id) =>
          setItems((current) => {
            const item = current.find((entry) => entry.product_id === id);
            return item ? setQty(current, id, item.qty - 1) : current;
          })
        }
        onRemove={(id) => setItems((current) => removeItem(current, id))}
        onCash={() => completeSale("cash", { cash: totals.total, card: 0, bank: 0 })}
        onCard={() => completeSale("card", { cash: 0, card: totals.total, bank: 0 })}
        onBank={() => completeSale("bank_transfer", { cash: 0, card: 0, bank: totals.total })}
        onSplit={() => setSplitOpen(true)}
        onCancel={handleCancel}
      />
      {splitOpen ? (
        <SplitPaymentDialog
          totalMinor={totals.total}
          pending={pending}
          onClose={() => setSplitOpen(false)}
          onConfirm={(parts) => completeSale("split", parts)}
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
          }}
        />
      ) : null}
      {receipt ? (
        <Modal title="إيصال البيع" onClose={() => setReceipt(null)}>
          <div id="sale-receipt" className="flex justify-center">
            <ReceiptPreview settings={readSettings()} sale={receipt} />
          </div>
          <button
            type="button"
            onClick={() => {
              const node = document.getElementById("sale-receipt");
              if (node instanceof HTMLElement) {
                printNode(node, readSettings().silent_print);
              }
            }}
            className="mt-4 min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white"
          >
            طباعة الإيصال
          </button>
        </Modal>
      ) : null}
      <Toast message={toast} />
    </div>
  );
}
