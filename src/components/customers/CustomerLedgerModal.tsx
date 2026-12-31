"use client";

import { FormEvent, useCallback, useState } from "react";

import { debtPrint, settlementPrint, statementPrint } from "@/components/print/customer-print";
import { DocumentPrintPreview, PrintButton, type PrintRequest } from "@/components/print/PrintPreview";
import { Dialog } from "@/components/ui/Dialog";
import {
  getCurrencyScale,
  minorToDecimalString,
  parseMoneyInput,
} from "@/lib/money";
import {
  formatCurrency,
  formatDateTime,
  getPaymentMethodLabel,
  getSaleStatusLabel,
} from "@/lib/format";
import {
  fetchCustomerLedger,
  recordCustomerPayment,
} from "@/lib/data/customers";
import { isCollectionAmountValid } from "@/lib/customers/payment-math";
import type {
  CollectionPaymentMethod,
  CustomerLedger,
  CustomerRow,
  CustomersStore,
} from "@/lib/customers/types";
import { createClient } from "@/lib/supabase/client";
import { useDomainSync } from "@/providers/AppSyncProvider";

type CustomerLedgerModalProps = {
  open: boolean;
  customer: CustomerRow | null;
  store: CustomersStore;
  onClose: () => void;
  onPaid: () => void;
};

function CustomerLedgerDialog({
  customer,
  store,
  onClose,
  onPaid,
}: {
  customer: CustomerRow;
  store: CustomersStore;
  onClose: () => void;
  onPaid: () => void;
}) {
  const scale = getCurrencyScale(store.currency_code, store.locale);
  const [ledger, setLedger] = useState<CustomerLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<CollectionPaymentMethod>("cash");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [printRequest, setPrintRequest] = useState<PrintRequest | null>(null);
  const [lastCollection, setLastCollection] = useState<{
    knownIds: string[];
    amountMinor: number;
    balanceAfterMinor: number;
  } | null>(null);

  const loadLedger = useCallback(async () => {
    try {
      const result = await fetchCustomerLedger(customer.id, store, createClient());
      setLedger(result);
      setError(null);
    } catch (loadError: unknown) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "تعذر تحميل كشف حساب العميل.",
      );
    } finally {
      setLoading(false);
    }
  }, [customer.id, store]);

  useDomainSync(["customers", "sales", "settings"], loadLedger);

  async function handleCollect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    const amountMinor = parseMoneyInput(amount, scale);
    if (amountMinor === null || !isCollectionAmountValid(amountMinor, customer.balance_minor)) {
      setError("أدخل مبلغًا أكبر من صفر ولا يتجاوز الرصيد الحالي.");
      return;
    }

    setPending(true);
    setError(null);

    const { error: rpcError } = await recordCustomerPayment(createClient(), {
      customerId: customer.id,
      amount: minorToDecimalString(amountMinor, scale),
      paymentMethod: method,
      note: note.trim() || null,
    });

    setPending(false);

    if (rpcError) {
      setError(rpcError);
      return;
    }

    setLastCollection({
      knownIds: ledger?.payments.map((payment) => payment.id) ?? [],
      amountMinor,
      balanceAfterMinor: customer.balance_minor - amountMinor,
    });
    setAmount("");
    setNote("");
    setLoading(true);
    await loadLedger();
    onPaid();
  }

  // A collection split across invoices creates several rows; those print per row.
  const collected = lastCollection
    ? (ledger?.payments.filter((payment) => !lastCollection.knownIds.includes(payment.id)) ?? [])
    : [];
  const collectedPayment =
    collected.length === 1 && collected[0].amount_minor === lastCollection?.amountMinor
      ? collected[0]
      : null;

  return (
    <Dialog
      title={`كشف حساب ${customer.name}`}
      open
      onClose={pending ? () => undefined : onClose}
      wide
    >
      <div className="space-y-4">
        <dl className="grid gap-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted">الهاتف</dt>
            <dd dir="ltr">{customer.phone ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-muted">الرصيد الحالي</dt>
            <dd className="tabular-nums">
              {formatCurrency(
                customer.balance_minor,
                store.currency_code,
                store.locale,
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted">الحالة</dt>
            <dd>{customer.is_active ? "نشط" : "غير نشط"}</dd>
          </div>
        </dl>

        {loading ? (
          <p className="text-sm text-muted">جارٍ تحميل كشف الحساب...</p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-foreground font-medium">
            {error}
          </p>
        ) : null}

        {ledger ? (
          <>
            <div className="flex flex-wrap gap-2">
              <PrintButton
                label="طباعة كشف الحساب"
                disabled={loading}
                onClick={() => setPrintRequest(statementPrint(customer, ledger))}
              />
              {customer.balance_minor > 0 ? (
                <PrintButton
                  label="طباعة سند دين"
                  disabled={loading}
                  onClick={() => setPrintRequest(debtPrint(customer, null))}
                />
              ) : null}
              {collectedPayment && lastCollection ? (
                <PrintButton
                  label="طباعة سند التسوية"
                  disabled={loading}
                  onClick={() =>
                    setPrintRequest(
                      settlementPrint(customer, collectedPayment, ledger, lastCollection.balanceAfterMinor),
                    )
                  }
                />
              ) : null}
            </div>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">فواتير العميل</h3>
              {ledger.sales.length === 0 ? (
                <p className="text-sm text-muted">لا توجد فواتير ظاهرة لهذا العميل.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="min-w-full text-sm">
                    <thead className="bg-surface-raised text-muted">
                      <tr>
                        <th className="px-3 py-2 text-start font-medium">الفاتورة</th>
                        <th className="px-3 py-2 text-start font-medium">التاريخ</th>
                        <th className="px-3 py-2 text-start font-medium">الحالة</th>
                        <th className="px-3 py-2 text-end font-medium">الإجمالي</th>
                        <th className="px-3 py-2 text-end font-medium">المتبقي</th>
                        <th className="px-3 py-2">
                          <span className="sr-only">طباعة</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.sales.map((sale) => {
                        const unpaid = sale.remaining_minor > 0;
                        return (
                          <tr
                            key={sale.id}
                            className={
                              unpaid
                                ? "border-t border-border bg-surface-raised"
                                : "border-t border-border"
                            }
                          >
                            <td dir="ltr" className="px-3 py-2 text-sm">
                              {sale.invoice_number}
                            </td>
                            <td className="px-3 py-2">
                              {formatDateTime(sale.created_at, {
                                locale: store.locale,
                                timeZone: store.timezone,
                              })}
                            </td>
                            <td className="px-3 py-2">
                              {unpaid ? "غير مسددة / آجل" : getSaleStatusLabel(sale.status)}
                            </td>
                            <td className="px-3 py-2 text-end tabular-nums">
                              {formatCurrency(
                                sale.total_minor,
                                store.currency_code,
                                store.locale,
                              )}
                            </td>
                            <td className="px-3 py-2 text-end tabular-nums">
                              {formatCurrency(
                                sale.remaining_minor,
                                store.currency_code,
                                store.locale,
                              )}
                            </td>
                            <td className="px-2 py-1">
                              {unpaid ? (
                                <PrintButton
                                  compact
                                  label={`طباعة سند دين ${sale.invoice_number}`}
                                  onClick={() => setPrintRequest(debtPrint(customer, sale))}
                                />
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">سجل المدفوعات</h3>
              {ledger.payments_unavailable ? (
                <p className="text-sm text-muted">
                  سجل المدفوعات غير متاح حاليًا. يلزم تحديث قاعدة البيانات (008).
                </p>
              ) : ledger.payments.length === 0 ? (
                <p className="text-sm text-muted">لا توجد مدفوعات مسجّلة لهذا العميل.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="min-w-full text-sm">
                    <thead className="bg-surface-raised text-muted">
                      <tr>
                        <th className="px-3 py-2 text-start font-medium">التاريخ</th>
                        <th className="px-3 py-2 text-start font-medium">الطريقة</th>
                        <th className="px-3 py-2 text-start font-medium">ملاحظة</th>
                        <th className="px-3 py-2 text-end font-medium">المبلغ</th>
                        <th className="px-3 py-2">
                          <span className="sr-only">طباعة</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.payments.map((payment) => (
                        <tr key={payment.id} className="border-t border-border">
                          <td className="px-3 py-2">
                            {formatDateTime(payment.created_at, {
                              locale: store.locale,
                              timeZone: store.timezone,
                            })}
                          </td>
                          <td className="px-3 py-2">
                            {getPaymentMethodLabel(payment.payment_method)}
                          </td>
                          <td className="px-3 py-2">{payment.notes ?? "—"}</td>
                          <td className="px-3 py-2 text-end tabular-nums">
                            {formatCurrency(
                              payment.amount_minor,
                              store.currency_code,
                              store.locale,
                            )}
                          </td>
                          <td className="px-2 py-1">
                            <PrintButton
                              compact
                              label="طباعة سند التسوية"
                              onClick={() => setPrintRequest(settlementPrint(customer, payment, ledger))}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        ) : null}

        {customer.balance_minor > 0 && customer.is_active ? (
          <form className="space-y-3 rounded-md border border-border bg-surface-raised p-3" onSubmit={handleCollect} noValidate>
            <h3 className="text-sm font-semibold">تحصيل دفعة</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-2 text-sm">
                <span className="font-medium">المبلغ</span>
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="0.000"
                  className="app-field"
                />
              </label>
              <label className="block space-y-2 text-sm">
                <span className="font-medium">طريقة الدفع</span>
                <select
                  value={method}
                  onChange={(event) =>
                    setMethod(event.target.value as CollectionPaymentMethod)
                  }
                  className="app-field"
                >
                  <option value="cash">{getPaymentMethodLabel("cash")}</option>
                  <option value="card">{getPaymentMethodLabel("card")}</option>
                  <option value="transfer">{getPaymentMethodLabel("transfer")}</option>
                </select>
              </label>
            </div>
            <label className="block space-y-2 text-sm">
              <span className="font-medium">ملاحظة</span>
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="ملاحظة التحصيل إن وجدت"
                className="app-field"
              />
            </label>
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60"
            >
              {pending ? "جارٍ تسجيل الدفعة..." : "تسجيل التحصيل"}
            </button>
          </form>
        ) : (
          <p className="text-sm text-muted">لا يوجد رصيد مستحق على هذا العميل.</p>
        )}
      </div>
      {printRequest ? (
        <DocumentPrintPreview request={printRequest} onClose={() => setPrintRequest(null)} />
      ) : null}
    </Dialog>
  );
}

export function CustomerLedgerModal({
  open,
  customer,
  store,
  onClose,
  onPaid,
}: CustomerLedgerModalProps) {
  if (!open || !customer) {
    return null;
  }

  return (
    <CustomerLedgerDialog
      key={customer.id}
      customer={customer}
      store={store}
      onClose={onClose}
      onPaid={onPaid}
    />
  );
}
