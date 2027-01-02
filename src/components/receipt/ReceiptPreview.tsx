"use client";

import { invoiceCode } from "@/lib/dashboard";
import { formatDateTime } from "@/lib/dates";
import { formatLyd, toMinor } from "@/lib/money";
import { PAYMENT_LABELS } from "@/lib/reports";
import { receiptHeader } from "@/lib/escpos";
import { receiptWidthPx } from "@/lib/print";
import type { CafeSettings } from "@/lib/settings";
import type { SalePayload } from "@/lib/pos/types";

export function sampleSale(cashier: string): SalePayload {
  return {
    invoice_number: 12,
    idempotency_key: "preview",
    cashier,
    created_at: new Date().toISOString(),
    status: "completed",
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
  const discount = toMinor(sale.discount) ?? 0;
  const invoice = sale.invoice_number ?? invoiceCode(sale.idempotency_key);
  return (
    <article
      className="receipt-preview bg-white text-ink"
      data-paper={settings.paper_width}
      style={{
        width,
        maxWidth: "100%",
        padding: "10px 8px",
        fontFamily: "inherit",
      }}
    >
      <header className="text-center">
        <p className="text-lg font-bold leading-6">{settings.business_name || "كافيه 7070"}</p>
        {settings.show_address ? (
          <p className="mt-0.5 text-sm font-semibold">{settings.address || "ورشفانة"}</p>
        ) : null}
        {receiptHeader(settings) ? <p className="mt-1 text-xs">{receiptHeader(settings)}</p> : null}
        {settings.show_phone && settings.phone ? (
          <p className="mt-1 text-xs tabular-nums" dir="ltr">
            {settings.phone}
          </p>
        ) : null}
        {settings.show_tax && settings.tax_id ? (
          <p className="mt-0.5 text-xs tabular-nums">س.ت {settings.tax_id}</p>
        ) : null}
      </header>
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <dl className="space-y-0.5 text-xs">
        <div className="flex justify-between gap-2">
          <dt>رقم الفاتورة</dt>
          <dd className="tabular-nums font-semibold">{invoice}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>التاريخ</dt>
          <dd className="tabular-nums">{formatDateTime(sale.created_at)}</dd>
        </div>
        {settings.show_cashier ? (
          <div className="flex justify-between gap-2">
            <dt>الكاشير</dt>
            <dd>{sale.cashier}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-2">
          <dt>الدفع</dt>
          <dd className="rounded-full border border-zinc-300 px-2 py-0.5 font-medium">
            {PAYMENT_LABELS[sale.payment_method]}
          </dd>
        </div>
      </dl>
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted">
            <th className="py-1 text-start font-medium">الصنف</th>
            <th className="py-1 text-center font-medium">الكمية</th>
            <th className="py-1 text-end font-medium">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((item) => (
            <tr key={`${item.product_id}-${item.name}`}>
              <td className="py-1 text-start">
                <span className="block font-medium">{item.name}</span>
                <span className="tabular-nums text-muted">
                  {item.qty} × {item.unit_price}
                </span>
              </td>
              <td className="py-1 text-center tabular-nums">{item.qty}</td>
              <td className="py-1 text-end tabular-nums">{formatLyd(toMinor(item.line_total) ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <dl className="space-y-1 text-xs">
        <div className="flex justify-between gap-2">
          <dt>المجموع</dt>
          <dd className="tabular-nums">{formatLyd(toMinor(sale.subtotal) ?? 0)}</dd>
        </div>
        {discount > 0 ? (
          <div className="flex justify-between gap-2">
            <dt>الخصم</dt>
            <dd className="tabular-nums">{formatLyd(discount)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-2 text-sm font-bold">
          <dt>الصافي</dt>
          <dd className="tabular-nums">
            {formatLyd(toMinor(sale.total) ?? 0).replace("د.ل", settings.currency)}
          </dd>
        </div>
      </dl>
      {settings.show_payment_breakdown && sale.payment_method === "split" ? (
        <ul className="mt-2 space-y-0.5 text-xs">
          <li className="flex justify-between gap-2">
            <span>نقداً</span>
            <span className="tabular-nums">{formatLyd(toMinor(sale.cash_amount) ?? 0)}</span>
          </li>
          <li className="flex justify-between gap-2">
            <span>بطاقة</span>
            <span className="tabular-nums">{formatLyd(toMinor(sale.card_amount) ?? 0)}</span>
          </li>
          <li className="flex justify-between gap-2">
            <span>تحويل مصرفي</span>
            <span className="tabular-nums">{formatLyd(toMinor(sale.bank_transfer_amount) ?? 0)}</span>
          </li>
        </ul>
      ) : null}
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <p className="text-center text-xs font-medium">{settings.footer_text || "شكراً لزيارتكم"}</p>
    </article>
  );
}
