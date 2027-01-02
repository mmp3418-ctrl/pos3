import { hourBucket, inRange, toIsoDate } from "@/lib/dates";
import { toMinor } from "@/lib/money";
import type { CafeProduct } from "@/lib/pos/types";
import type { ExpensePayload } from "@/lib/expenses";
import type { ReturnPayload } from "@/lib/returns";
import type { SalePayload } from "@/lib/pos/types";
import { buildKpis, topSellingItems, type TopItem } from "@/lib/reports";

export type SeriesPoint = {
  key: string;
  label: string;
  value: number;
};

export type CategorySlice = {
  name: string;
  total: number;
  percent: number;
};

export type RankedItem = TopItem & {
  growth: number | null;
};

export function invoiceCode(id: string): string {
  const compact = id.replace(/-/g, "").slice(0, 8).toUpperCase();
  return compact ? `F-${compact}` : "F-00000000";
}

export function deltaPercent(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Math.round(((current - previous) * 100) / previous);
}

export function invoiceCount(sales: SalePayload[], from: string, to: string): number {
  return sales.filter((sale) => inRange(sale.created_at, from, to)).length;
}

export function sharePercents(parts: number[]): number[] {
  const total = parts.reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    return parts.map(() => 0);
  }
  const exact = parts.map((value) => Math.trunc((value * 100) / total));
  let remaining = 100 - exact.reduce((sum, value) => sum + value, 0);
  const order = parts
    .map((value, index) => ({ index, remainder: (value * 100) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const next = [...exact];
  for (const item of order) {
    if (remaining <= 0) {
      break;
    }
    next[item.index] += 1;
    remaining -= 1;
  }
  return next;
}

export function revenueSeries(
  sales: SalePayload[],
  from: string,
  to: string,
  mode: "revenue" | "orders",
): SeriesPoint[] {
  if (from === to) {
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      key: String(hour),
      label: `${String(hour).padStart(2, "0")}:00`,
      value: 0,
    }));
    for (const sale of sales.filter((row) => inRange(row.created_at, from, to))) {
      const hour = hourBucket(sale.created_at);
      const bucket = buckets[hour];
      if (!bucket) {
        continue;
      }
      bucket.value += mode === "orders" ? 1 : toMinor(sale.total) ?? 0;
    }
    return buckets;
  }
  const points: SeriesPoint[] = [];
  const cursor = new Date(`${from}T00:00:00`);
  const last = new Date(`${to}T00:00:00`);
  while (cursor.getTime() <= last.getTime()) {
    const key = toIsoDate(cursor);
    const daySales = sales.filter((row) => inRange(row.created_at, key, key));
    points.push({
      key,
      label: key.slice(5),
      value:
        mode === "orders" ? daySales.length : daySales.reduce((sum, sale) => sum + (toMinor(sale.total) ?? 0), 0),
    });
    cursor.setDate(cursor.getDate() + 1);
  }
  return points;
}

export function salesByCategory(
  sales: SalePayload[],
  products: CafeProduct[],
  from: string,
  to: string,
): CategorySlice[] {
  const names = new Map(products.map((product) => [product.id, product.category || "عام"]));
  const totals = new Map<string, number>();
  for (const sale of sales.filter((row) => inRange(row.created_at, from, to))) {
    for (const item of sale.items) {
      const category = names.get(item.product_id) || "عام";
      totals.set(category, (totals.get(category) ?? 0) + (toMinor(item.line_total) ?? 0));
    }
  }
  const ranked = [...totals.entries()]
    .map(([name, total]) => ({ name, total }))
    .sort((a, b) => b.total - a.total);
  const top = ranked.slice(0, 4);
  const rest = ranked.slice(4).reduce((sum, item) => sum + item.total, 0);
  const slices = rest > 0 ? [...top, { name: "أخرى", total: rest }] : top;
  const percents = sharePercents(slices.map((slice) => slice.total));
  return slices.map((slice, index) => ({ ...slice, percent: percents[index] ?? 0 }));
}

export function rankedItems(
  sales: SalePayload[],
  returns: ReturnPayload[],
  from: string,
  to: string,
  previousFrom: string,
  previousTo: string,
): RankedItem[] {
  const current = topSellingItems(sales, returns, from, to);
  const previous = new Map(
    topSellingItems(sales, returns, previousFrom, previousTo).map((item) => [item.name, item.total]),
  );
  return current.map((item) => ({
    ...item,
    growth: deltaPercent(item.total, previous.get(item.name) ?? 0),
  }));
}

export function periodSnapshot(
  sales: SalePayload[],
  returns: ReturnPayload[],
  expenses: ExpensePayload[],
  from: string,
  to: string,
) {
  const kpis = buildKpis(sales, returns, [], expenses, from, to);
  return {
    ...kpis,
    invoices: invoiceCount(sales, from, to),
  };
}
