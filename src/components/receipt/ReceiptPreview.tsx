"use client";

import { formatLyd, toMinor } from "@/lib/money";
import { PAYMENT_LABELS } from "@/lib/reports";
import { receiptWidthPx } from "@/lib/print";
import type { CafeSettings } from "@/lib/settings";
import type { SalePayload } from "@/lib/pos/types";

export function sampleSale(cashier: string): SalePayload {
  return {
    idempotency_key: "preview",
    cashier,
    created_at: new Date().toISOString(),
    items: [
      { product_id: "1", name: "لاتيه", qty: 1, unit_price: "6.500", line_total: "6.500" },
      { product_id: "2", name: "كيك", qty: 1, unit_price: "4.000", line_total: "4.000" },
    ],
    subtotal: "10.500",
    discount: "0.500",
    total: "10.000",
    payment_method: "cash",
    cash_amount: "10.000",
    card_amount: "0.000",
    bank_transfer_amount: "0.000",
  };
}

export function ReceiptPreview({
  settings,
  sale,
}: {
  settings: CafeSettings;
  sale: SalePayload;
}) {
  const width = receiptWidthPx(settings);
  return (
    <article
      className="receipt-preview rounded-xl border border-line bg-white p-4 text-ink"
      style={{ width, maxWidth: "100%" }}
    >
      <header className="text-center">
        <p className="text-base font-semibold">{settings.business_name}</p>
        {settings.header_text ? <p className="mt-1 text-xs text-muted">{settings.header_text}</p> : null}
        {settings.show_address ? <p className="mt-1 text-xs text-muted">{settings.address}</p> : null}
        {settings.show_phone && settings.phone ? (
          <p className="mt-1 text-xs tabular-nums text-muted">{settings.phone}</p>
        ) : null}
        {settings.show_tax && settings.tax_id ? (
          <p className="mt-1 text-xs tabular-nums text-muted">الرقم الضريبي: {settings.tax_id}</p>
        ) : null}
      </header>
      <p className="mt-3 text-xs text-muted">
        {new Intl.DateTimeFormat("ar-LY", { dateStyle: "medium", timeStyle: "short" }).format(
          new Date(sale.created_at),
        )}
      </p>
      {settings.show_cashier ? <p className="text-xs text-muted">الكاشير: {sale.cashier}</p> : null}
      <ul className="mt-3 divide-y divide-zinc-100 text-xs">
        {sale.items.map((item) => (
          <li key={`${item.product_id}-${item.name}`} className="flex justify-between gap-2 py-1.5">
            <span>
              {item.name} × {item.qty}
            </span>
            <span className="tabular-nums">{formatLyd(toMinor(item.line_total) ?? 0)}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-3 space-y-1 text-xs">
        <div className="flex justify-between gap-2">
          <dt>المجموع</dt>
          <dd className="tabular-nums">{formatLyd(toMinor(sale.subtotal) ?? 0)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>الخصم</dt>
          <dd className="tabular-nums">{formatLyd(toMinor(sale.discount) ?? 0)}</dd>
        </div>
        <div className="flex justify-between gap-2 text-sm font-semibold">
          <dt>الإجمالي</dt>
          <dd className="tabular-nums">
            {formatLyd(toMinor(sale.total) ?? 0).replace("د.ل", settings.currency)}
          </dd>
        </div>
      </dl>
      {settings.show_payment_breakdown ? (
        <ul className="mt-3 space-y-1 text-xs text-muted">
          <li>طريقة الدفع: {PAYMENT_LABELS[sale.payment_method]}</li>
          <li>نقداً: {formatLyd(toMinor(sale.cash_amount) ?? 0)}</li>
          <li>بطاقة: {formatLyd(toMinor(sale.card_amount) ?? 0)}</li>
          <li>تحويل: {formatLyd(toMinor(sale.bank_transfer_amount) ?? 0)}</li>
        </ul>
      ) : null}
      {settings.footer_text ? <p className="mt-4 text-center text-xs text-muted">{settings.footer_text}</p> : null}
    </article>
  );
}
