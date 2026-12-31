import type { PrintRequest } from "@/components/print/PrintPreview";
import type { CustomerLedger, CustomerPaymentRow, CustomerRow, CustomerSaleRow } from "@/lib/customers/types";
import {
  buildBalancesDocument,
  buildDebtDocument,
  buildSettlementDocument,
  buildStatementDocument,
  statementSnapshotRef,
} from "@/lib/print/documents";

export function statementPrint(customer: CustomerRow, ledger: CustomerLedger): PrintRequest {
  const issuedAt = new Date().toISOString();
  return {
    snapshotRef: statementSnapshotRef(customer, ledger),
    format: "a4",
    build: (ctx) => buildStatementDocument(customer, ledger, issuedAt, ctx),
  };
}

export function balancesPrint(customers: CustomerRow[]): PrintRequest {
  const issuedAt = new Date().toISOString();
  const total = customers.reduce((sum, customer) => sum + customer.balance_minor, 0);
  return {
    snapshotRef: { type: "statement", key: `balances:${issuedAt.slice(0, 10)}:${customers.length}:${total}` },
    format: "a4",
    build: (ctx) => buildBalancesDocument(customers, issuedAt, ctx),
  };
}

export function debtPrint(customer: CustomerRow, sale: CustomerSaleRow | null): PrintRequest {
  const issuedAt = new Date().toISOString();
  return {
    snapshotRef: sale
      ? { type: "sale", key: sale.invoice_number }
      : { type: "statement", key: `debt:${customer.id}:${customer.balance_minor}` },
    build: (ctx) => buildDebtDocument(customer, sale, issuedAt, ctx),
  };
}

export function settlementPrint(
  customer: CustomerRow,
  payment: CustomerPaymentRow,
  ledger: CustomerLedger,
  balanceAfterMinor?: number,
): PrintRequest {
  const invoiceNumber = ledger.sales.find((sale) => sale.id === payment.sale_id)?.invoice_number;
  return {
    snapshotRef: { type: "payment", key: payment.id },
    build: (ctx) => buildSettlementDocument(customer, payment, ctx, { invoiceNumber, balanceAfterMinor }),
  };
}
