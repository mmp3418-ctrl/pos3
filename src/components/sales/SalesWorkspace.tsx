"use client";

import { useCallback, useMemo, useState } from "react";

import { PageHeader } from "@/components/ui/PageHeader";
import { ThermalReceipt } from "@/components/pos/ThermalReceipt";
import { LatestRefundPrint } from "@/components/print/RefundPrintActions";
import { SalePrintButton } from "@/components/print/SalePrintButton";
import { RefundModal } from "@/components/sales/RefundModal";
import { SaleDetailsModal } from "@/components/sales/SaleDetailsModal";
import { loadSalesModule } from "@/lib/data/sales";
import {
  formatCurrency,
  formatDateTime,
  getPaymentMethodLabel,
  getSaleStatusLabel,
  PAYMENT_METHOD_LABELS,
} from "@/lib/format";
import { milliToQtyString } from "@/lib/qty";
import {
  isDateRangeInvalid,
  matchesStoreDateRange,
} from "@/lib/sales/dates";
import { matchesStatusFilter } from "@/lib/sales/status";
import type {
  SaleDetails,
  SaleListRow,
  SaleListStatusFilter,
  SalesStore,
} from "@/lib/sales/types";
import type { CompletedReceipt } from "@/lib/pos/types";
import { createClient } from "@/lib/supabase/client";
import { toWesternDigits } from "@/lib/utils";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";
import type { PaymentMethod } from "@/types/database";

const PAGE_SIZE = 20;

type SalesWorkspaceProps = {
  store: SalesStore;
  sales: SaleListRow[];
  truncated: boolean;
};

function toReceipt(details: SaleDetails): CompletedReceipt {
  return {
    invoice_number: details.sale.invoice_number,
    created_at: details.sale.created_at,
    cashier_name: details.sale.cashier_name,
    customer_name: details.sale.customer_name,
    items: details.items.map((item) => ({
      product_id: item.product_id,
      name: item.name,
      barcode: null,
      unit_price_minor: item.unit_price_minor,
      qty: Number(milliToQtyString(item.qty_milli)),
      line_total_minor: item.line_total_minor,
    })),
    subtotal_minor: details.sale.subtotal_minor,
    discount_minor: details.sale.discount_minor,
    total_minor: details.sale.total_minor,
    paid_minor: details.sale.paid_minor,
    tendered_minor: details.sale.paid_minor,
    change_minor: 0,
    remaining_minor: details.sale.remaining_minor,
    payment_method: details.sale.payment_method,
  };
}

export function SalesWorkspace({ store, sales, truncated }: SalesWorkspaceProps) {
  const { storeSettings } = useAppSync();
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
  const [liveSales, setLiveSales] = useState(sales);
  const [liveTruncated, setLiveTruncated] = useState(truncated);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | "all">("all");
  const [statusFilter, setStatusFilter] = useState<SaleListStatusFilter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [detailsSale, setDetailsSale] = useState<SaleListRow | null>(null);
  const [refundDetails, setRefundDetails] = useState<SaleDetails | null>(null);
  const [reprintDetails, setReprintDetails] = useState<SaleDetails | null>(null);
  const [refundedDetails, setRefundedDetails] = useState<SaleDetails | null>(null);

  const dateRangeInvalid = isDateRangeInvalid(fromDate, toDate);

  const filtered = useMemo(() => {
    if (dateRangeInvalid) {
      return [];
    }

    const query = toWesternDigits(search).trim().toLowerCase();

    return liveSales.filter((sale) => {
      if (!matchesStoreDateRange(sale.created_at, fromDate, toDate, liveStore.timezone)) {
        return false;
      }

      if (paymentMethod !== "all" && sale.payment_method !== paymentMethod) {
        return false;
      }

      if (!matchesStatusFilter(sale.status, statusFilter)) {
        return false;
      }

      if (query && !toWesternDigits(sale.invoice_number).toLowerCase().includes(query)) {
        return false;
      }

      return true;
    });
  }, [
    dateRangeInvalid,
    fromDate,
    paymentMethod,
    liveSales,
    liveStore.timezone,
    search,
    statusFilter,
    toDate,
  ]);

  const refreshSales = useCallback(async () => {
    try {
      const catalog = await loadSalesModule(createClient());
      setLiveSales(catalog.sales);
      setLiveTruncated(catalog.truncated);
    } catch {
      // Keep the last successful sales list if a background refresh fails.
    }
  }, []);

  useDomainSync(["sales", "customers", "settings"], refreshSales);

  const summary = useMemo(() => {
    return filtered.reduce(
      (acc, sale) => ({
        count: acc.count + 1,
        totalMinor: acc.totalMinor + sale.total_minor,
        refundedMinor: acc.refundedMinor + sale.refunded_minor,
      }),
      { count: 0, totalMinor: 0, refundedMinor: 0 },
    );
  }, [filtered]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  function resetFilters() {
    setFromDate("");
    setToDate("");
    setPaymentMethod("all");
    setStatusFilter("all");
    setSearch("");
    setPage(1);
  }

  return (
    <>
      <div className="sales-workspace space-y-4">
        <PageHeader
          title="المبيعات والمرتجعات"
          description="سجل الفواتير حسب صلاحيتك، مع إعادة الطباعة والمرتجعات."
        />

        <section className="grid gap-3 app-card md:grid-cols-2 xl:grid-cols-5">
          <label className="space-y-2 text-sm">
            <span className="font-medium">من تاريخ</span>
            <input
              type="date"
              value={fromDate}
              onChange={(event) => {
                setFromDate(event.target.value);
                setPage(1);
              }}
              className="app-field"
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium">إلى تاريخ</span>
            <input
              type="date"
              value={toDate}
              onChange={(event) => {
                setToDate(event.target.value);
                setPage(1);
              }}
              className="app-field"
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium">طريقة الدفع</span>
            <select
              value={paymentMethod}
              onChange={(event) => {
                setPaymentMethod(event.target.value as PaymentMethod | "all");
                setPage(1);
              }}
              className="app-field"
            >
              <option value="all">الكل</option>
              {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium">الحالة</span>
            <select
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value as SaleListStatusFilter);
                setPage(1);
              }}
              className="app-field"
            >
              <option value="all">الكل</option>
              <option value="completed">مكتملة</option>
              <option value="refunded">مرتجع بالكامل</option>
              <option value="partial_refund">مرتجع جزئي</option>
            </select>
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium">رقم الفاتورة</span>
            <input
              dir="ltr"
              value={search}
              placeholder="رقم الفاتورة"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              className="app-field"
            />
          </label>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {dateRangeInvalid ? (
            <p role="alert" className="text-sm text-foreground font-medium">
              تاريخ البداية يجب أن يسبق تاريخ النهاية أو يساويه.
            </p>
          ) : (
            <p className="text-sm text-muted">يمكن تصفية السجل ثم إعادة ضبط العوامل.</p>
          )}
          <button
            type="button"
            onClick={resetFilters}
            className="min-h-11 rounded-md border border-border px-3 text-sm"
          >
            إعادة ضبط التصفية
          </button>
        </div>

        <section className="grid gap-3 sm:grid-cols-3">
          <article className="app-card">
            <p className="text-sm text-muted">عدد الفواتير</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{summary.count}</p>
          </article>
          <article className="app-card">
            <p className="text-sm text-muted">إجمالي المبيعات</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {formatCurrency(summary.totalMinor, liveStore.currency_code, liveStore.locale)}
            </p>
          </article>
          <article className="app-card">
            <p className="text-sm text-muted">إجمالي المرتجعات</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {formatCurrency(summary.refundedMinor, liveStore.currency_code, liveStore.locale)}
            </p>
          </article>
        </section>

        {liveTruncated ? (
          <p className="text-sm text-foreground font-medium">
            يُعرض أحدث 1000 فاتورة فقط. ضيّق الفترة الزمنية إذا احتجت سجلاً أقدم.
          </p>
        ) : null}

        {pageItems.length === 0 ? (
          <div className="app-empty">
            {dateRangeInvalid
              ? "صحّح نطاق التاريخ لعرض الفواتير."
              : "لا توجد فواتير مطابقة لعوامل التصفية الحالية."}
          </div>
        ) : (
          <div className="app-panel table-scroll">
            <table className="min-w-full text-sm">
              <thead className="bg-surface-raised text-muted">
                <tr>
                  <th className="px-3 py-3 text-start font-medium">الفاتورة</th>
                  <th className="px-3 py-3 text-start font-medium">التاريخ</th>
                  <th className="px-3 py-3 text-start font-medium">الكاشير</th>
                  <th className="px-3 py-3 text-start font-medium">العميل</th>
                  <th className="px-3 py-3 text-start font-medium">الدفع</th>
                  <th className="px-3 py-3 text-start font-medium">الحالة</th>
                  <th className="px-3 py-3 text-end font-medium">الإجمالي</th>
                  <th className="px-3 py-3 text-start font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((sale) => (
                  <tr key={sale.id} className="border-t border-border">
                    <td dir="ltr" className="px-3 py-3 text-sm">
                      {sale.invoice_number}
                    </td>
                    <td className="px-3 py-3">
                      {formatDateTime(sale.created_at, {
                        locale: liveStore.locale,
                        timeZone: liveStore.timezone,
                      })}
                    </td>
                    <td className="px-3 py-3">{sale.cashier_name}</td>
                    <td className="px-3 py-3">{sale.customer_name ?? "—"}</td>
                    <td className="px-3 py-3">{getPaymentMethodLabel(sale.payment_method)}</td>
                    <td className="px-3 py-3">{getSaleStatusLabel(sale.status)}</td>
                    <td className="px-3 py-3 text-end tabular-nums">
                      {formatCurrency(sale.total_minor, liveStore.currency_code, liveStore.locale)}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setDetailsSale(sale)}
                          className="min-h-11 rounded-md border border-border px-3"
                        >
                          التفاصيل
                        </button>
                        <SalePrintButton sale={sale} store={liveStore} onReady={setReprintDetails} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            صفحة {currentPage} من {pageCount}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
              className="min-h-11 rounded-md border border-border px-3 text-sm disabled:opacity-60"
            >
              السابق
            </button>
            <button
              type="button"
              disabled={currentPage >= pageCount}
              onClick={() => setPage((value) => value + 1)}
              className="min-h-11 rounded-md border border-border px-3 text-sm disabled:opacity-60"
            >
              التالي
            </button>
          </div>
        </div>

        <SaleDetailsModal
          open={Boolean(detailsSale) && !reprintDetails}
          sale={detailsSale}
          store={liveStore}
          onClose={() => setDetailsSale(null)}
          onRefund={(details) => {
            setDetailsSale(null);
            setRefundDetails(details);
          }}
          onReprint={(details) => {
            setReprintDetails(details);
          }}
        />
        <RefundModal
          key={refundDetails?.sale.id ?? "refund"}
          open={Boolean(refundDetails)}
          details={refundDetails}
          store={liveStore}
          onClose={() => setRefundDetails(null)}
          onRefunded={() => {
            setRefundedDetails(refundDetails);
            void refreshSales();
          }}
        />
      </div>

      {refundedDetails ? (
        <LatestRefundPrint
          details={refundedDetails}
          store={liveStore}
          onClose={() => setRefundedDetails(null)}
        />
      ) : null}

      {reprintDetails ? (
        <ThermalReceipt
          store={liveStore}
          receipt={toReceipt(reprintDetails)}
          onClose={() => setReprintDetails(null)}
          secondaryLabel="إغلاق المعاينة"
        />
      ) : null}
    </>
  );
}
