"use client";

import { FormEvent, useCallback, useState } from "react";

import {
  completePurchase,
  loadPurchasesModule,
  recordSupplierPayment,
  saveSupplier,
  type PurchaseProductOption,
  type PurchaseRow,
  type SupplierRow,
} from "@/lib/data/purchases";
import { PageHeader } from "@/components/ui/PageHeader";
import { formatCurrency, formatDateTime, getPaymentMethodLabel } from "@/lib/format";
import { getCurrencyScale, minorToDecimalString, parseMoneyInput } from "@/lib/money";
import { createClient } from "@/lib/supabase/client";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";
import type { PaymentMethod } from "@/types/database";

type PurchasesWorkspaceProps = {
  suppliers: SupplierRow[];
  purchases: PurchaseRow[];
  products: PurchaseProductOption[];
  currency: string;
  locale: string;
  timezone: string;
};

export function PurchasesWorkspace({
  suppliers,
  purchases,
  products,
  currency,
  locale,
  timezone,
}: PurchasesWorkspaceProps) {
  const { storeSettings } = useAppSync();
  const liveCurrency = storeSettings.currency_code || currency;
  const liveLocale = storeSettings.locale || locale;
  const liveTimezone = storeSettings.timezone || timezone;
  const scale = getCurrencyScale(liveCurrency, liveLocale);
  const [liveSuppliers, setLiveSuppliers] = useState(suppliers);
  const [livePurchases, setLivePurchases] = useState(purchases);
  const [liveProducts, setLiveProducts] = useState(products);
  const [supplierName, setSupplierName] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [qty, setQty] = useState("1");
  const [unitCost, setUnitCost] = useState("0");
  const [paidAmount, setPaidAmount] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [paySupplierId, setPaySupplierId] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const catalog = await loadPurchasesModule(createClient());
      setLiveSuppliers(catalog.suppliers);
      setLivePurchases(catalog.purchases);
      setLiveProducts(catalog.products);
    } catch (cause) {
      console.warn("refreshing purchases failed", cause);
    }
  }, []);

  useDomainSync(["purchases", "suppliers", "products", "settings"], refresh);

  async function handleSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await saveSupplier(createClient(), {
      name: supplierName,
      phone: supplierPhone.trim() || null,
    });
    setPending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSupplierName("");
    setSupplierPhone("");
    await refresh();
  }

  async function handlePurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await completePurchase(createClient(), {
      supplierId: supplierId || null,
      supplierName: liveSuppliers.find((entry) => entry.id === supplierId)?.name ?? supplierName,
      paidAmount,
      paymentMethod,
      items: [{ product_id: productId, qty, unit_cost: unitCost }],
    });
    setPending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    await refresh();
  }

  async function handlePay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const supplier = liveSuppliers.find((entry) => entry.id === paySupplierId);
    const amountMinor = parseMoneyInput(payAmount, scale);
    if (!supplier || amountMinor === null || amountMinor <= 0 || amountMinor > supplier.balance_minor) {
      setError("أدخل مبلغ سداد أكبر من صفر ولا يتجاوز رصيد المورد.");
      return;
    }

    setPending(true);
    setError(null);
    const result = await recordSupplierPayment(createClient(), {
      supplierId: supplier.id,
      amount: minorToDecimalString(amountMinor, scale),
      paymentMethod: "cash",
      note: null,
    });
    setPending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setPayAmount("");
    await refresh();
  }

  return (
    <div className="purchases-workspace space-y-4">
      <PageHeader
        title="المشتريات"
      />

      <form className="grid gap-3 app-card md:grid-cols-3" onSubmit={handleSupplier} noValidate>
        <label className="space-y-2 text-sm">
          <span className="font-medium">مورد جديد</span>
          <input value={supplierName} onChange={(event) => setSupplierName(event.target.value)} className="app-field" />
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">هاتف المورد</span>
          <input dir="ltr" value={supplierPhone} onChange={(event) => setSupplierPhone(event.target.value)} className="app-field" />
        </label>
        <button type="submit" disabled={pending} className="min-h-11 self-end rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60">
          حفظ المورد
        </button>
      </form>

      <form className="grid gap-3 app-card md:grid-cols-3" onSubmit={handlePurchase} noValidate>
        <label className="space-y-2 text-sm">
          <span className="font-medium">المورد</span>
          <select value={supplierId} onChange={(event) => setSupplierId(event.target.value)} className="app-field">
            <option value="">بدون مورد</option>
            {liveSuppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
            ))}
          </select>
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">الصنف</span>
          <select value={productId} onChange={(event) => setProductId(event.target.value)} className="app-field">
            {liveProducts.map((product) => (
              <option key={product.id} value={product.id}>{product.name}</option>
            ))}
          </select>
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">الكمية</span>
          <input dir="ltr" value={qty} onChange={(event) => setQty(event.target.value)} className="app-field" />
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">تكلفة الوحدة</span>
          <input dir="ltr" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} className="app-field" />
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">المدفوع</span>
          <input dir="ltr" value={paidAmount} onChange={(event) => setPaidAmount(event.target.value)} className="app-field" />
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">طريقة الدفع</span>
          <select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as PaymentMethod)} className="app-field">
            <option value="cash">{getPaymentMethodLabel("cash")}</option>
            <option value="card">{getPaymentMethodLabel("card")}</option>
            <option value="transfer">{getPaymentMethodLabel("transfer")}</option>
            <option value="credit">{getPaymentMethodLabel("credit")}</option>
          </select>
        </label>
        <button type="submit" disabled={pending || !productId} className="min-h-11 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60 md:col-span-3">
          إتمام الشراء
        </button>
      </form>

      <form className="grid gap-3 app-card md:grid-cols-3" onSubmit={handlePay} noValidate>
        <label className="space-y-2 text-sm">
          <span className="font-medium">سداد مورد</span>
          <select value={paySupplierId} onChange={(event) => setPaySupplierId(event.target.value)} className="app-field">
            <option value="">اختر موردًا</option>
            {liveSuppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name} — {formatCurrency(supplier.balance_minor, liveCurrency, liveLocale)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">مبلغ السداد</span>
          <input dir="ltr" value={payAmount} onChange={(event) => setPayAmount(event.target.value)} className="app-field" />
        </label>
        <button type="submit" disabled={pending} className="min-h-11 self-end rounded-md border border-border px-4 text-sm font-semibold disabled:opacity-60">
          تسجيل السداد
        </button>
      </form>

      {error ? <p role="alert" className="text-sm text-foreground font-medium">{error}</p> : null}

      {livePurchases.length === 0 ? (
        <p className="app-empty">لا توجد مشتريات بعد.</p>
      ) : (
        <div className="app-panel table-scroll">
          <table className="min-w-full text-sm">
            <thead className="bg-surface-raised text-muted">
              <tr>
                <th className="px-3 py-3 text-start font-medium">الفاتورة</th>
                <th className="px-3 py-3 text-start font-medium">المورد</th>
                <th className="px-3 py-3 text-start font-medium">الدفع</th>
                <th className="px-3 py-3 text-end font-medium">الإجمالي</th>
                <th className="px-3 py-3 text-end font-medium">المتبقي</th>
                <th className="px-3 py-3 text-start font-medium">التاريخ</th>
              </tr>
            </thead>
            <tbody>
              {livePurchases.map((purchase) => (
                <tr key={purchase.id} className="border-t border-border">
                  <td dir="ltr" className="px-3 py-3 text-sm">{purchase.invoice_number}</td>
                  <td className="px-3 py-3">{purchase.supplier_name ?? "—"}</td>
                  <td className="px-3 py-3">{getPaymentMethodLabel(purchase.payment_method)}</td>
                  <td className="px-3 py-3 text-end tabular-nums">{formatCurrency(purchase.total_minor, liveCurrency, liveLocale)}</td>
                  <td className="px-3 py-3 text-end tabular-nums">{formatCurrency(purchase.remaining_minor, liveCurrency, liveLocale)}</td>
                  <td className="px-3 py-3">{formatDateTime(purchase.created_at, { locale: liveLocale, timeZone: liveTimezone })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
