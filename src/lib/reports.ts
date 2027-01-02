import { inRange } from "@/lib/dates";
import { toMinor } from "@/lib/money";
import type { ExpensePayload } from "@/lib/expenses";
import type { PurchasePayload } from "@/lib/purchases";
import type { ReturnPayload } from "@/lib/returns";
import type { PaymentMethod, SalePayload } from "@/lib/pos/types";

export type ReportKpis = {
  sales: number;
  returns: number;
  net_sales: number;
  purchases: number;
  expenses: number;
  profit: number;
};

export type PaymentBreakdown = Record<PaymentMethod | "cash" | "card" | "bank_transfer" | "split", number>;

export type TopItem = {
  name: string;
  qty: number;
  total: number;
};

export function sumMinor(values: string[]): number {
  return values.reduce((sum, value) => sum + (toMinor(value) ?? 0), 0);
}

export function buildKpis(
  sales: SalePayload[],
  returns: ReturnPayload[],
  purchases: PurchasePayload[],
  expenses: ExpensePayload[],
  from: string,
  to: string,
): ReportKpis {
  const salesTotal = sumMinor(sales.filter((row) => inRange(row.created_at, from, to)).map((row) => row.total));
  const returnsTotal = sumMinor(returns.filter((row) => inRange(row.created_at, from, to)).map((row) => row.total));
  const purchasesTotal = sumMinor(purchases.filter((row) => inRange(row.created_at, from, to)).map((row) => row.total));
  const expensesTotal = sumMinor(
    expenses.filter((row) => inRange(`${row.date}T12:00:00`, from, to)).map((row) => row.amount),
  );
  const net = salesTotal - returnsTotal;
  return {
    sales: salesTotal,
    returns: returnsTotal,
    net_sales: net,
    purchases: purchasesTotal,
    expenses: expensesTotal,
    profit: net - purchasesTotal - expensesTotal,
  };
}

export function paymentBreakdown(sales: SalePayload[], from: string, to: string): Record<PaymentMethod, number> {
  const totals: Record<PaymentMethod, number> = {
    cash: 0,
    card: 0,
    bank_transfer: 0,
    split: 0,
  };
  for (const sale of sales.filter((row) => inRange(row.created_at, from, to))) {
    totals.cash += toMinor(sale.cash_amount) ?? 0;
    totals.card += toMinor(sale.card_amount) ?? 0;
    totals.bank_transfer += toMinor(sale.bank_transfer_amount) ?? 0;
    if (sale.payment_method === "split") {
      totals.split += toMinor(sale.total) ?? 0;
    }
  }
  return totals;
}

export function topSellingItems(
  sales: SalePayload[],
  returns: ReturnPayload[],
  from: string,
  to: string,
): TopItem[] {
  const map = new Map<string, TopItem>();
  for (const sale of sales.filter((row) => inRange(row.created_at, from, to))) {
    for (const item of sale.items) {
      const current = map.get(item.name) ?? { name: item.name, qty: 0, total: 0 };
      current.qty += item.qty;
      current.total += toMinor(item.line_total) ?? 0;
      map.set(item.name, current);
    }
  }
  for (const row of returns.filter((entry) => inRange(entry.created_at, from, to))) {
    for (const item of row.items) {
      const current = map.get(item.name);
      if (!current) {
        continue;
      }
      current.qty = Math.max(0, current.qty - item.qty);
      current.total = Math.max(0, current.total - (toMinor(item.line_total) ?? 0));
    }
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty || b.total - a.total).slice(0, 8);
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: "نقداً",
  card: "بطاقة",
  bank_transfer: "تحويل مصرفي",
  split: "تقسيم",
};

export const PURCHASE_STATUS_LABELS = {
  paid: "مدفوع",
  partial: "جزئي",
  credit: "آجل",
} as const;
