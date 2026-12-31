"use client";

import { useCallback, useMemo, useState } from "react";

import { PageHeader } from "@/components/ui/PageHeader";
import { CustomerFormModal } from "@/components/customers/CustomerFormModal";
import { CustomerLedgerModal } from "@/components/customers/CustomerLedgerModal";
import { balancesPrint } from "@/components/print/customer-print";
import { DocumentPrintPreview, PrintButton, type PrintRequest } from "@/components/print/PrintPreview";
import { loadCustomersModule } from "@/lib/data/customers";
import { formatCurrency } from "@/lib/format";
import type { CustomerRow, CustomersStore } from "@/lib/customers/types";
import { createClient } from "@/lib/supabase/client";
import { toWesternDigits } from "@/lib/utils";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";
import type { UserRole } from "@/types/database";

const PAGE_SIZE = 20;

type CustomersWorkspaceProps = {
  role: UserRole;
  store: CustomersStore;
  customers: CustomerRow[];
};

export function CustomersWorkspace({
  role,
  store,
  customers,
}: CustomersWorkspaceProps) {
  const { storeSettings } = useAppSync();
  const liveStore = useMemo(
    () => ({
      ...store,
      currency_code: storeSettings.currency_code,
      locale: storeSettings.locale,
      timezone: storeSettings.timezone,
    }),
    [store, storeSettings],
  );
  const [liveCustomers, setLiveCustomers] = useState(customers);
  const [search, setSearch] = useState("");
  const [debtorsOnly, setDebtorsOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [formCustomer, setFormCustomer] = useState<CustomerRow | null | undefined>(
    undefined,
  );
  const [ledgerCustomerId, setLedgerCustomerId] = useState<string | null>(null);
  const [printRequest, setPrintRequest] = useState<PrintRequest | null>(null);
  const ledgerCustomer =
    liveCustomers.find((customer) => customer.id === ledgerCustomerId) ?? null;

  const summary = useMemo(() => {
    return liveCustomers.reduce(
      (acc, customer) => ({
        total: acc.total + 1,
        debtors: acc.debtors + (customer.balance_minor > 0 ? 1 : 0),
        receivablesMinor:
          acc.receivablesMinor + Math.max(0, customer.balance_minor),
      }),
      { total: 0, debtors: 0, receivablesMinor: 0 },
    );
  }, [liveCustomers]);

  const filtered = useMemo(() => {
    const query = toWesternDigits(search).trim().toLowerCase();

    return liveCustomers.filter((customer) => {
      if (debtorsOnly && customer.balance_minor <= 0) {
        return false;
      }

      if (!query) {
        return true;
      }

      const nameMatch = customer.name.toLowerCase().includes(query);
      const phoneMatch = customer.phone
        ? toWesternDigits(customer.phone).toLowerCase().includes(query)
        : false;
      return nameMatch || phoneMatch;
    });
  }, [debtorsOnly, liveCustomers, search]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const refresh = useCallback(async () => {
    try {
      const catalog = await loadCustomersModule(createClient());
      setLiveCustomers(catalog.customers);
    } catch {
      // Keep the last successful customer list if a background refresh fails.
    }
  }, []);

  useDomainSync(["customers", "sales", "settings"], refresh);

  return (
    <div className="customers-workspace space-y-4">
      <PageHeader
        title="العملاء والديون"
        description="إدارة بيانات العملاء والأرصدة الآجلة وتحصيل الدفعات."
        action={
          <div className="flex flex-wrap gap-2">
            <PrintButton
              label="طباعة الأرصدة"
              disabled={filtered.length === 0}
              onClick={() => setPrintRequest(balancesPrint(filtered))}
            />
            <button
              type="button"
              onClick={() => setFormCustomer(null)}
              className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              عميل جديد
            </button>
          </div>
        }
      />

      <section className="grid gap-3 sm:grid-cols-3">
        <article className="app-card">
          <p className="text-sm text-muted">إجمالي العملاء</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{summary.total}</p>
        </article>
        <article className="app-card">
          <p className="text-sm text-muted">عملاء عليهم دين</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{summary.debtors}</p>
        </article>
        <article className="app-card">
          <p className="text-sm text-muted">إجمالي الذمم المدينة</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {formatCurrency(
              summary.receivablesMinor,
              liveStore.currency_code,
              liveStore.locale,
            )}
          </p>
        </article>
      </section>

      <section className="grid gap-3 app-card md:grid-cols-[1fr_auto]">
        <label className="space-y-2 text-sm">
          <span className="font-medium">بحث بالاسم أو الهاتف</span>
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="اسم العميل أو رقم الهاتف"
            className="app-field"
          />
        </label>
        <label className="flex min-h-11 items-end gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            checked={debtorsOnly}
            onChange={(event) => {
              setDebtorsOnly(event.target.checked);
              setPage(1);
            }}
          />
          <span>المدينون فقط</span>
        </label>
      </section>

      {pageItems.length === 0 ? (
        <div className="app-empty">
          {liveCustomers.length === 0
            ? "لا يوجد عملاء بعد. أضف عميلًا للبدء."
            : "لا يوجد عملاء مطابقون لعوامل التصفية الحالية."}
        </div>
      ) : (
        <div className="app-panel table-scroll">
          <table className="min-w-full text-sm">
            <thead className="bg-surface-raised text-muted">
              <tr>
                <th className="px-3 py-3 text-start font-medium">العميل</th>
                <th className="px-3 py-3 text-start font-medium">الهاتف</th>
                <th className="px-3 py-3 text-start font-medium">الحالة</th>
                <th className="px-3 py-3 text-end font-medium">الرصيد</th>
                <th className="px-3 py-3 text-start font-medium">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((customer) => (
                <tr key={customer.id} className="border-t border-border">
                  <td className="px-3 py-3">{customer.name}</td>
                  <td dir="ltr" className="px-3 py-3">
                    {customer.phone ?? "—"}
                  </td>
                  <td className="px-3 py-3">
                    {customer.is_active ? "نشط" : "غير نشط"}
                  </td>
                  <td className="px-3 py-3 text-end tabular-nums">
                    {formatCurrency(
                      customer.balance_minor,
                      liveStore.currency_code,
                      liveStore.locale,
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setLedgerCustomerId(customer.id)}
                        className="min-h-11 rounded-md border border-border px-3"
                      >
                        كشف الحساب
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormCustomer(customer)}
                        className="min-h-11 rounded-md border border-border px-3"
                      >
                        تعديل
                      </button>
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

      <CustomerFormModal
        key={formCustomer === undefined ? "closed" : (formCustomer?.id ?? "new")}
        open={formCustomer !== undefined}
        role={role}
        customer={formCustomer ?? null}
        onClose={() => setFormCustomer(undefined)}
        onSaved={refresh}
      />
      <CustomerLedgerModal
        open={Boolean(ledgerCustomer)}
        customer={ledgerCustomer}
        store={liveStore}
        onClose={() => setLedgerCustomerId(null)}
        onPaid={refresh}
      />
      {printRequest ? (
        <DocumentPrintPreview request={printRequest} onClose={() => setPrintRequest(null)} />
      ) : null}
    </div>
  );
}
