import { toMinor } from "@/lib/money";
import type { CartItem } from "@/lib/pos/types";

export function lineTotalMinor(item: CartItem): number {
  return item.unit_price_minor * item.qty;
}

export function subtotalMinor(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + lineTotalMinor(item), 0);
}

export function discountMinor(raw: string, subtotal: number): number {
  const parsed = toMinor(raw);
  if (parsed === null) {
    return 0;
  }
  return Math.min(parsed, subtotal);
}

export function grandTotalMinor(items: CartItem[], discountInput: string): {
  subtotal: number;
  discount: number;
  total: number;
} {
  const subtotal = subtotalMinor(items);
  const discount = discountMinor(discountInput, subtotal);
  return { subtotal, discount, total: subtotal - discount };
}

export function remainingMinor(total: number, cash: number, card: number, bank: number): number {
  return total - cash - card - bank;
}

export function splitIsSettled(total: number, cash: number, card: number, bank: number): boolean {
  return remainingMinor(total, cash, card, bank) === 0;
}
