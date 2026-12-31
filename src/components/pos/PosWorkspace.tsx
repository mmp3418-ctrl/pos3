"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { RefreshCw, ShoppingBag } from "lucide-react";

import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { BarcodeField } from "@/components/pos/BarcodeField";
import { CartPanel } from "@/components/pos/CartPanel";
import { PinnedEditor } from "@/components/pos/PinnedEditor";
import { PinnedRail } from "@/components/pos/PinnedRail";
import { ProductCatalog } from "@/components/pos/ProductCatalog";
import { ShiftGate, type OpenShift } from "@/components/pos/ShiftGate";
import { SplitBillSheet } from "@/components/pos/SplitBillSheet";
import { ThermalReceipt } from "@/components/pos/ThermalReceipt";
import { formatCurrency } from "@/lib/format";
import { startHidScannerListener, startSerialScanner } from "@/lib/hardware/barcodeScanner";
import { openCashDrawer } from "@/lib/hardware/cashDrawer";
import {
  getCurrencyScale,
  majorToMinor,
  minorToDecimalString,
  parseMoneyInput,
} from "@/lib/money";
import { validateCheckoutTotals } from "@/lib/math";
import { includedTaxMinor, roundingAdjustmentMinor } from "@/lib/pricing";
import { effectiveTaxRate } from "@/lib/settings/options";
import { computeCartTotals, sumCartSubtotal } from "@/lib/pos/cart-math";
import { checkoutSale, completeSaleInstant, loadPosCatalog } from "@/lib/data/pos";
import { isOnline } from "@/lib/offline/connectivity";
import { newId } from "@/lib/offline/engine";
import { snapshotFromStore } from "@/lib/data/invoice-snapshot";
import { playBarcodeBeep, unlockBarcodeAudio } from "@/lib/pos/barcode-beep";
import { isNetworkCheckoutFailure } from "@/lib/pos/checkout-network";
import { resolveDiscountMinor, type DiscountMode } from "@/lib/pos/discount";
import { enqueueOfflineSale } from "@/lib/pos/offline-queue";
import {
  collectPriceFloorWarnings,
  formatPriceFloorWarning,
} from "@/lib/pos/price-floor";
import {
  HELD_CARTS_EVENT,
  hydrateHeldCarts,
  loadHeldCarts,
  saveHeldCarts,
} from "@/lib/pos/held-carts";
import {
  hydrateLastReceipt,
  loadLastReceipt,
  saveLastReceipt,
} from "@/lib/pos/last-receipt";
import { idbGet } from "@/lib/cache/idb";
import { readModuleCache, writeModuleCache } from "@/lib/cache/session-cache";
import type {
  CartItem,
  CompletedReceipt,
  HeldCart,
  PosCategory,
  PosCustomer,
  PosProduct,
  PosStore,
} from "@/lib/pos/types";
import { createClient } from "@/lib/supabase/client";
import { normalizeBarcodeInput } from "@/lib/utils";
import { usePinnedItems } from "@/lib/pos/use-pinned-items";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";
import { useHardware } from "@/providers/HardwareProvider";
import { useOfflineSync } from "@/providers/OfflineSyncProvider";
import type { PaymentMethod } from "@/types/database";

type PosWorkspaceProps = {
  userId: string;
  cashierName: string;
  initialShift: OpenShift | null;
  store: PosStore;
  categories: PosCategory[];
  initialProducts: PosProduct[];
  customers: PosCustomer[];
};

function matchesProductCode(product: PosProduct, code: string): boolean {
  const barcode = product.barcode ? normalizeBarcodeInput(product.barcode) : "";
  const sku = product.sku ? normalizeBarcodeInput(product.sku) : "";
  return barcode === code || sku === code;
}

function focusBarcodeField() {
  window.requestAnimationFrame(() => {
    document.getElementById("pos-barcode")?.focus();
  });
}

function subscribeHeldCarts(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(HELD_CARTS_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(HELD_CARTS_EVENT, onStoreChange);
  };
}

function getHeldCartsSnapshot() {
  return JSON.stringify(loadHeldCarts());
}

function getHeldCartsServerSnapshot() {
  return "[]";
}

export function PosWorkspace({
  userId,
  cashierName,
  initialShift,
  store,
  categories,
  initialProducts,
}: PosWorkspaceProps) {
  const { storeSettings, profile } = useAppSync();
  const { registry } = useHardware();
  const liveStore = useMemo(
    () => ({
      ...store,
      store_name: storeSettings.store_name,
      logo_url: storeSettings.logo_url,
      currency_code: storeSettings.currency_code,
      locale: storeSettings.locale,
      timezone: storeSettings.timezone,
      phone: storeSettings.phone,
      address: storeSettings.address,
      receipt_header: storeSettings.receipt_header,
      receipt_footer: storeSettings.receipt_footer,
    }),
    [store, storeSettings],
  );
  const liveCashierName = profile.full_name?.trim() || cashierName;
  const scale = getCurrencyScale(liveStore.currency_code, liveStore.locale);
  const [shift, setShift] = useState<OpenShift | null>(initialShift);
  const [shiftReady, setShiftReady] = useState(false);
  const [products, setProducts] = useState(initialProducts);
  const [liveCategories, setLiveCategories] = useState(categories);
  const [items, setItems] = useState<CartItem[]>([]);
  const heldCartsJson = useSyncExternalStore(
    subscribeHeldCarts,
    getHeldCartsSnapshot,
    getHeldCartsServerSnapshot,
  );
  const heldCarts = useMemo(
    () => JSON.parse(heldCartsJson) as HeldCart[],
    [heldCartsJson],
  );
  const [categoryId, setCategoryId] = useState<string | "all">("all");
  const [search, setSearch] = useState("");
  const [barcode, setBarcode] = useState("");
  const [barcodeFeedback, setBarcodeFeedback] = useState<string | null>(null);
  const [discountInput, setDiscountInput] = useState("0");
  const [discountMode, setDiscountMode] = useState<DiscountMode>(
    storeSettings.default_discount_type,
  );
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutPending, setCheckoutPending] = useState(false);
  const [receipt, setReceipt] = useState<CompletedReceipt | null>(null);
  const [lastReceiptReady, setLastReceiptReady] = useState(false);
  const [reprintLast, setReprintLast] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [pinnedEditorOpen, setPinnedEditorOpen] = useState(false);
  const pinned = usePinnedItems();
  const [splitOpen, setSplitOpen] = useState(false);
  const [hardwareMessage, setHardwareMessage] = useState<string | null>(null);
  const checkoutLock = useRef(false);
  // Retrying the same cart after an unclear failure reuses its key.
  const checkoutAttempt = useRef<{ cart: string; key: string } | null>(null);
  const sync = useOfflineSync();
  const offlineCount = sync.items.filter((item) => item.kind === "sale_complete").length + sync.legacySales;
  const offlineError = sync.items.find((item) => item.kind === "sale_complete" && item.error)?.error ?? null;

  const stockByProductId = useMemo(() => {
    return Object.fromEntries(products.map((product) => [product.id, product.stock_qty]));
  }, [products]);

  const subtotalMinor = useMemo(() => sumCartSubtotal(items), [items]);
  const discountResolved = useMemo(
    () =>
      resolveDiscountMinor({
        mode: discountMode,
        raw: discountInput,
        subtotalMinor,
        parseAmount: (value) => parseMoneyInput(value, scale),
      }),
    [discountInput, discountMode, scale, subtotalMinor],
  );

  const roundingMinor = discountResolved.ok
    ? roundingAdjustmentMinor({
        subtotalMinor,
        discountMinor: discountResolved.discountMinor,
        rule: storeSettings.rounding_rule,
        scale,
      })
    : 0;

  const totalsResult = useMemo(() => {
    if (!discountResolved.ok) {
      return { ok: false as const, error: discountResolved.error };
    }

    const discountMinor = discountResolved.discountMinor + roundingMinor;
    const totalMinor = Math.max(0, subtotalMinor - discountMinor);
    return computeCartTotals({
      items,
      discountMinor,
      tenderedMinor: totalMinor,
    });
  }, [discountResolved, items, roundingMinor, subtotalMinor]);

  const totals = totalsResult.ok
    ? totalsResult.totals
    : {
        subtotalMinor: 0,
        discountMinor: 0,
        totalMinor: 0,
        tenderedMinor: 0,
        paidMinor: 0,
        changeMinor: 0,
        remainingMinor: 0,
      };

  const priceWarning = formatPriceFloorWarning(
    collectPriceFloorWarnings(
      items,
      products,
      totals.discountMinor,
      totals.subtotalMinor,
    ),
  );
  const identitySnapshot = snapshotFromStore({ ...storeSettings, ...liveStore });
  const taxRate = effectiveTaxRate(storeSettings);

  const filteredProducts = useMemo(() => {
    const query = search.trim();
    const normalizedQuery = normalizeBarcodeInput(query);

    return products.filter((product) => {
      if (categoryId !== "all" && product.category_id !== categoryId) {
        return false;
      }

      if (!query) {
        return true;
      }

      const nameMatch = product.name.toLowerCase().includes(query.toLowerCase());
      const barcodeMatch = product.barcode
        ? normalizeBarcodeInput(product.barcode).includes(normalizedQuery)
        : false;
      const skuMatch = product.sku
        ? normalizeBarcodeInput(product.sku).includes(normalizedQuery)
        : false;

      return nameMatch || barcodeMatch || skuMatch;
    });
  }, [categoryId, products, search]);

  const workspaceDisabled = !shiftReady || !shift || Boolean(receipt);
  const checkoutDisabled = workspaceDisabled || checkoutPending;

  const handleShiftChange = useCallback((nextShift: OpenShift | null) => {
    setShift(nextShift);
  }, [setShift]);

  const handleShiftReady = useCallback((ready: boolean) => {
    setShiftReady(ready);
  }, [setShiftReady]);

  function persistHeldCarts(next: HeldCart[]) {
    if (!saveHeldCarts(next)) {
      setCheckoutError("تعذر حفظ السلة المعلّقة على هذا الجهاز.");
    }
  }

  const resetSaleFields = useCallback(() => {
    checkoutAttempt.current = null;
    setItems([]);
    setDiscountInput("0");
    setDiscountMode(storeSettings.default_discount_type);
    setCheckoutError(null);
    setBarcode("");
    setBarcodeFeedback(null);
    setCartOpen(false);
    setSplitOpen(false);
  }, [storeSettings.default_discount_type]);

  function addProduct(product: PosProduct) {
    if (workspaceDisabled) {
      return;
    }

    if (product.stock_qty <= 0) {
      setBarcodeFeedback(`الصنف غير متوفر في المخزون: ${product.name}`);
      return;
    }

    setItems((current) => {
      const existing = current.find((item) => item.product_id === product.id);
      if (existing) {
        if (existing.qty + 1 > product.stock_qty) {
          setBarcodeFeedback(`الكمية المطلوبة تتجاوز المخزون المتاح: ${product.name}`);
          return current;
        }

        setBarcodeFeedback(null);
        return current.map((item) =>
          item.product_id === product.id ? { ...item, qty: item.qty + 1 } : item,
        );
      }

      setBarcodeFeedback(null);
      return [
        ...current,
        {
          product_id: product.id,
          name: product.name,
          barcode: product.barcode,
          unit_price_minor: product.sale_price_minor,
          qty: 1,
        },
      ];
    });
  }

  function handleScan(code: string) {
    const product = products.find((entry) => matchesProductCode(entry, code));
    if (!product) {
      setBarcodeFeedback("لم يتم العثور على صنف بهذا الباركود.");
      return;
    }

    playBarcodeBeep();
    addProduct(product);
  }

  const handleScanRef = useRef(handleScan);

  useEffect(() => {
    handleScanRef.current = handleScan;
  });

  useEffect(() => {
    function unlock() {
      unlockBarcodeAudio();
    }

    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    if (workspaceDisabled) {
      return;
    }

    return startHidScannerListener((code) => handleScanRef.current(code));
  }, [workspaceDisabled]);

  useEffect(() => {
    if (workspaceDisabled || registry.barcode_scanner.transport !== "serial") {
      return;
    }

    let stop: (() => Promise<void>) | undefined;
    void startSerialScanner((code) => handleScanRef.current(code)).then((session) => {
      stop = session.stop;
      if (!session.result.ok) {
        setHardwareMessage(session.result.message);
      }
    });

    return () => {
      void stop?.();
    };
  }, [registry.barcode_scanner.transport, workspaceDisabled]);

  function snapshotCurrentCart(): HeldCart | null {
    if (items.length === 0) {
      return null;
    }

    return {
      id: crypto.randomUUID(),
      held_at: new Date().toISOString(),
      items,
      discount_input: discountInput,
      customer_id: null,
      payment_method: "cash",
      paid_input: minorToDecimalString(totals.totalMinor, scale),
    };
  }

  function restoreCart(cart: HeldCart) {
    const restoredItems: CartItem[] = [];

    for (const item of cart.items) {
      const product = products.find((entry) => entry.id === item.product_id);
      if (!product || product.stock_qty <= 0) {
        continue;
      }

      restoredItems.push({
        product_id: product.id,
        name: product.name,
        barcode: product.barcode,
        unit_price_minor: product.sale_price_minor,
        qty: Math.min(item.qty, Math.floor(product.stock_qty)),
      });
    }

    setItems(restoredItems.filter((item) => item.qty > 0));
    setDiscountInput(cart.discount_input);
    setCheckoutError(
      restoredItems.length === cart.items.length
        ? null
        : "بعض أصناف السلة المعلّقة لم تعد متاحة وتم تعديلها حسب المخزون الحالي.",
    );
  }

  const refreshCatalog = useCallback(async () => {
    try {
      const catalog = await loadPosCatalog(createClient());
      setProducts(catalog.products);
      setLiveCategories(catalog.categories);
      writeModuleCache("pos", catalog);
    } catch {
      const cached =
        readModuleCache<{
          products: PosProduct[];
          categories: PosCategory[];
        }>("pos") ??
        (await idbGet<{
          products: PosProduct[];
          categories: PosCategory[];
        }>("module.pos"));
      if (cached?.products) {
        setProducts(cached.products);
        setLiveCategories(cached.categories ?? []);
      }
    }
  }, [setLiveCategories, setProducts]);

  useDomainSync(["products", "categories", "customers", "settings"], refreshCatalog);

  function openDrawer() {
    void openCashDrawer().then((result) => {
      setHardwareMessage(result.message);
    });
  }

  useEffect(() => {
    void hydrateHeldCarts();
    void hydrateLastReceipt().then((record) => {
      setLastReceiptReady(Boolean(record ?? loadLastReceipt()));
    });
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "F2") {
        event.preventDefault();
        focusBarcodeField();
        return;
      }

      if (event.key === "F3") {
        event.preventDefault();
        document.getElementById("pos-search")?.focus();
        return;
      }

      if (event.key === "F4") {
        event.preventDefault();
        if (items.length > 0) {
          resetSaleFields();
          focusBarcodeField();
        }
        return;
      }

      const target = event.target;
      const typingInField =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (typingInField && event.key !== "F2" && event.key !== "F3" && event.key !== "F4" && event.key !== "F6") {
        return;
      }

      if (event.key === "F6") {
        event.preventDefault();
        setDiscountMode((current) => (current === "percent" ? "amount" : "percent"));
        setDiscountInput("0");
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items.length, resetSaleFields]);

  async function handleInstantCheckout(
    paymentMethod: Extract<PaymentMethod, "cash" | "card" | "transfer" | "mixed">,
    openDrawerAfter = true,
  ) {
    if (checkoutPending || checkoutLock.current) {
      return;
    }

    if (!shift) {
      setCheckoutError("افتح وردية قبل إتمام البيع.");
      return;
    }

    const shiftId = shift.id;

    if (items.length === 0) {
      setCheckoutError("أضف صنفًا واحدًا على الأقل.");
      return;
    }

    if (!totalsResult.ok) {
      setCheckoutError(totalsResult.error);
      return;
    }

    const checkoutTotals = totalsResult.totals;
    const integrity = validateCheckoutTotals({
      items,
      discountMinor: checkoutTotals.discountMinor,
      tenderedMinor: checkoutTotals.totalMinor,
      submittedPaidMinor: checkoutTotals.totalMinor,
    });

    if (!integrity.ok) {
      setCheckoutError(integrity.error);
      return;
    }

    checkoutLock.current = true;
    setCheckoutPending(true);
    setCheckoutError(null);

    const discountDecimal = minorToDecimalString(checkoutTotals.discountMinor, scale);
    const paidDecimal = minorToDecimalString(checkoutTotals.totalMinor, scale);
    const saleItems = items.map((item) => ({
      product_id: item.product_id,
      qty: item.qty,
      unit_price: minorToDecimalString(item.unit_price_minor, scale),
    }));
    const cart = JSON.stringify([shiftId, discountDecimal, paidDecimal, paymentMethod, saleItems]);
    if (checkoutAttempt.current?.cart !== cart) {
      checkoutAttempt.current = { cart, key: newId() };
    }
    const idempotencyKey = checkoutAttempt.current.key;
    const localReceipt: CompletedReceipt = {
      invoice_number: `محلي-${idempotencyKey.slice(0, 8)}`,
      created_at: new Date().toISOString(),
      cashier_name: liveCashierName,
      customer_name: null,
      items,
      subtotal_minor: checkoutTotals.subtotalMinor,
      discount_minor: checkoutTotals.discountMinor,
      total_minor: checkoutTotals.totalMinor,
      paid_minor: checkoutTotals.totalMinor,
      tendered_minor: checkoutTotals.totalMinor,
      change_minor: 0,
      remaining_minor: 0,
      payment_method: paymentMethod,
      store_snapshot: identitySnapshot,
      pending_sync: true,
    };

    async function queueLocalSale(message: string | null) {
      const queued = await enqueueOfflineSale({
        id: idempotencyKey,
        idempotency_key: idempotencyKey,
        queued_at: new Date().toISOString(),
        status: "pending",
        error: message,
        shift_id: shiftId,
        discount: discountDecimal,
        paid_amount: paidDecimal,
        payment_method: paymentMethod,
        items: saleItems,
        cart_items: items,
        receipt: localReceipt,
        snapshot: identitySnapshot,
      });

      if (!queued) {
        setCheckoutError("تعذر حفظ الفاتورة محليًا بعد انقطاع الاتصال.");
        return;
      }

      setReceipt(localReceipt);
      saveLastReceipt({ receipt: localReceipt, store: liveStore });
      setLastReceiptReady(true);
      setProducts((current) =>
        current.map((product) => {
          const sold = items.find((item) => item.product_id === product.id);
          return sold
            ? { ...product, stock_qty: Math.max(0, product.stock_qty - sold.qty) }
            : product;
        }),
      );
      if (openDrawerAfter) {
        openDrawer();
      }
      resetSaleFields();
    }

    try {
      const saleArgs = {
        p_customer_id: null,
        p_shift_id: shiftId,
        p_discount: discountDecimal,
        p_paid_amount: paidDecimal,
        p_payment_method: paymentMethod,
        p_items: saleItems,
      };
      const options = { idempotencyKey, snapshot: identitySnapshot };
      const local = await checkoutSale(saleArgs, options);
      if (!local && !isOnline()) {
        await queueLocalSale(null);
        return;
      }
      const { data: sale, error } =
        local ??
        (await completeSaleInstant(
          createClient(),
          {
            p_shift_id: shiftId,
            p_discount: discountDecimal,
            p_payment_method: paymentMethod,
            p_items: saleItems,
            p_customer_id: null,
          },
          saleArgs,
          options,
        ));

      if (error || !sale) {
        if (!local && isNetworkCheckoutFailure(error)) {
          await queueLocalSale(error);
          return;
        }

        setCheckoutError(error ?? "تعذر إتمام البيع. حاول مرة أخرى.");
        await refreshCatalog();
        return;
      }

      const completed: CompletedReceipt = {
        invoice_number: sale.invoice_number,
        created_at: new Date().toISOString(),
        cashier_name: liveCashierName,
        customer_name: null,
        items,
        subtotal_minor: majorToMinor(sale.subtotal, scale),
        discount_minor: majorToMinor(sale.discount, scale),
        total_minor: majorToMinor(sale.total, scale),
        paid_minor: majorToMinor(sale.paid_amount, scale),
        tendered_minor: checkoutTotals.totalMinor,
        change_minor: 0,
        remaining_minor: majorToMinor(sale.remaining_amount, scale),
        payment_method: sale.payment_method,
        store_snapshot: identitySnapshot,
        ...(local?.pending ? { pending_sync: true } : {}),
      };
      setReceipt(completed);
      saveLastReceipt({ receipt: completed, store: liveStore });
      setLastReceiptReady(true);

      if (openDrawerAfter) {
        openDrawer();
      }

      resetSaleFields();
      await refreshCatalog();
    } catch (checkoutFailure: unknown) {
      const message =
        checkoutFailure instanceof Error
          ? checkoutFailure.message
          : "تعذر إتمام البيع. حاول مرة أخرى.";
      if (isNetworkCheckoutFailure(message)) {
        await queueLocalSale(message);
        return;
      }
      setCheckoutError("تعذر إتمام البيع. حاول مرة أخرى.");
    } finally {
      checkoutLock.current = false;
      setCheckoutPending(false);
    }
  }

  const renderCart = (onClose?: () => void) => (
    <CartPanel
      onClose={onClose}
      items={items}
      heldCarts={heldCarts}
      discountInput={discountInput}
      discountMode={discountMode}
      subtotalMinor={totals.subtotalMinor}
      discountMinor={totalsResult.ok ? totals.discountMinor - roundingMinor : 0}
      roundingMinor={totalsResult.ok ? -roundingMinor : 0}
      taxRate={taxRate}
      taxMinor={includedTaxMinor(totals.totalMinor, taxRate)}
      totalMinor={totals.totalMinor}
      currency={liveStore.currency_code}
      locale={liveStore.locale}
      disabled={checkoutDisabled}
      checkoutPending={checkoutPending}
      error={checkoutError ?? (totalsResult.ok ? null : totalsResult.error)}
      priceWarning={priceWarning}
      stockByProductId={stockByProductId}
      hasLastReceipt={lastReceiptReady}
      onIncrease={(productId) => {
        const product = products.find((entry) => entry.id === productId);
        if (product) {
          addProduct(product);
        }
      }}
      onDecrease={(productId) => {
        setItems((current) =>
          current
            .map((item) =>
              item.product_id === productId ? { ...item, qty: item.qty - 1 } : item,
            )
            .filter((item) => item.qty > 0),
        );
      }}
      onRemove={(productId) => {
        setItems((current) => current.filter((item) => item.product_id !== productId));
      }}
      onDiscountChange={setDiscountInput}
      onDiscountModeChange={(mode) => {
        setDiscountMode(mode);
        setDiscountInput("0");
      }}
      onHold={() => {
        const held = snapshotCurrentCart();
        if (!held) {
          return;
        }

        persistHeldCarts([held, ...heldCarts]);
        resetSaleFields();
        focusBarcodeField();
      }}
      onRecall={() => {
        const selected = heldCarts[0];
        if (!selected) {
          return;
        }

        const current = snapshotCurrentCart();
        const remaining = heldCarts.filter((cart) => cart.id !== selected.id);
        persistHeldCarts(current ? [current, ...remaining] : remaining);
        restoreCart(selected);
      }}
      onLastInvoice={() => {
        const last = loadLastReceipt();
        if (!last) {
          setCheckoutError("لا توجد فاتورة سابقة لإعادة الطباعة.");
          return;
        }
        setReceipt(last.receipt);
        setReprintLast(true);
      }}
      onResume={(cartId) => {
        const selected = heldCarts.find((cart) => cart.id === cartId);
        if (!selected) {
          return;
        }

        const current = snapshotCurrentCart();
        const remaining = heldCarts.filter((cart) => cart.id !== cartId);
        persistHeldCarts(current ? [current, ...remaining] : remaining);
        restoreCart(selected);
      }}
      onPay={(method) => {
        void handleInstantCheckout(method);
      }}
      onSplit={() => {
        if (!totalsResult.ok) {
          setCheckoutError(totalsResult.error);
          return;
        }
        setSplitOpen(true);
      }}
      onCancel={() => {
        resetSaleFields();
        focusBarcodeField();
      }}
      onOpenDrawer={openDrawer}
    />
  );

  return (
    <div className="pb-20 lg:pb-0">
      <ShiftGate
        userId={userId}
        currencyScale={scale}
        initialShift={initialShift}
        onShiftChange={handleShiftChange}
        onReadyChange={handleShiftReady}
      />

      <div className="pos-workspace flex flex-col gap-5 lg:h-[calc(100dvh-7.5rem)] lg:min-h-[38rem]">
        <PageHeader
          title="نقطة البيع"
          description={shift ? undefined : shiftReady ? "افتح وردية للمتابعة." : undefined}
          action={
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {hardwareMessage ? (
                <p role="status" className="text-sm text-zinc-500">
                  {hardwareMessage}
                </p>
              ) : null}
              {offlineCount > 0 ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p role="status" className="text-sm text-zinc-900 tabular-nums font-medium">
                    {sync.syncing
                      ? "جارٍ مزامنة الفواتير المحفوظة محليًا."
                      : `فواتير بانتظار المزامنة: ${offlineCount}${offlineError ? ` · ${offlineError}` : ""}`}
                  </p>
                  {sync.online ? (
                    <button
                      type="button"
                      disabled={sync.syncing}
                      onClick={() => {
                        void sync.syncNow();
                      }}
                      className="btn-secondary"
                    >
                      <Icon icon={RefreshCw} />
                      مزامنة الآن
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          }
        />

        <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row lg:items-stretch">
          <PinnedRail
            items={pinned.items}
            products={products}
            currency={liveStore.currency_code}
            locale={liveStore.locale}
            lowStockThreshold={storeSettings.low_stock_threshold}
            disabled={workspaceDisabled}
            onAdd={addProduct}
            onEdit={() => setPinnedEditorOpen(true)}
          />
          <div className="grid min-h-0 min-w-0 flex-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(25rem,1fr)] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(28rem,34rem)]">
            <ProductCatalog
              barcodeField={
                <BarcodeField
                  value={barcode}
                  disabled={workspaceDisabled}
                  feedback={barcodeFeedback}
                  onChange={setBarcode}
                  onScan={handleScan}
                />
              }
              categories={liveCategories}
              products={filteredProducts}
              selectedCategoryId={categoryId}
              search={search}
              currency={liveStore.currency_code}
              locale={liveStore.locale}
              disabled={workspaceDisabled}
              onCategoryChange={setCategoryId}
              onSearchChange={setSearch}
              onAddProduct={addProduct}
              pinnedIds={pinned.pinnedIds}
              onTogglePin={pinned.toggle}
              pinNotice={pinned.notice}
            />
            <div className="hidden min-h-0 lg:flex">{renderCart()}</div>
          </div>
        </div>
      </div>

      <div className="no-print fixed inset-x-0 bottom-0 z-20 border-t border-zinc-200/80 bg-white/85 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="btn-primary min-h-12 w-full justify-between active:scale-[0.98]"
        >
          <span className="flex items-center gap-2.5">
            <Icon icon={ShoppingBag} />
            <span className="tabular-nums font-medium">السلة · {items.length} أصناف</span>
          </span>
          <span className="tabular-nums font-medium">
            {formatCurrency(totals.totalMinor, liveStore.currency_code, liveStore.locale)}
          </span>
        </button>
      </div>

      {cartOpen ? (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setCartOpen(false);
            }
          }}
        >
          <button
            type="button"
            aria-label="إغلاق السلة"
            className="absolute inset-0 bg-zinc-900/40"
            onClick={() => setCartOpen(false)}
          />
          <div className="app-overlay absolute inset-x-0 bottom-0 flex max-h-[92dvh] flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] md:inset-y-0 md:start-auto md:end-0 md:h-full md:max-h-none md:w-[min(34rem,92vw)] md:rounded-none">
            {renderCart(() => setCartOpen(false))}
          </div>
        </div>
      ) : null}

      <PinnedEditor
        open={pinnedEditorOpen}
        products={products}
        items={pinned.items}
        notice={pinned.notice}
        onClose={() => setPinnedEditorOpen(false)}
        onToggle={pinned.toggle}
        onMove={pinned.move}
      />

      <SplitBillSheet
        key={splitOpen ? `split-${totals.totalMinor}` : "split-closed"}
        open={splitOpen}
        totalMinor={totals.totalMinor}
        currency={liveStore.currency_code}
        locale={liveStore.locale}
        pending={checkoutPending}
        onClose={() => setSplitOpen(false)}
        onConfirm={() => {
          void handleInstantCheckout("mixed", true);
        }}
      />

      {receipt ? (
        <ThermalReceipt
          store={liveStore}
          receipt={receipt}
          autoPrint={storeSettings.auto_print_receipt || reprintLast}
          onNewSale={() => {
            setReceipt(null);
            setReprintLast(false);
            resetSaleFields();
            focusBarcodeField();
          }}
        />
      ) : null}
    </div>
  );
}
