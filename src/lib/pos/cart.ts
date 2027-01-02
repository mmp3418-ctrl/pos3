import type { CafeProduct, CartItem } from "@/lib/pos/types";

export function addProduct(items: CartItem[], product: CafeProduct): CartItem[] {
  const existing = items.find((item) => item.product_id === product.id);
  if (existing) {
    return items.map((item) =>
      item.product_id === product.id ? { ...item, qty: item.qty + 1 } : item,
    );
  }
  return [
    ...items,
    {
      product_id: product.id,
      name: product.name,
      unit_price_minor: product.price_minor,
      qty: 1,
    },
  ];
}

export function setQty(items: CartItem[], productId: string, qty: number): CartItem[] {
  if (qty <= 0) {
    return items.filter((item) => item.product_id !== productId);
  }
  return items.map((item) => (item.product_id === productId ? { ...item, qty } : item));
}

export function removeItem(items: CartItem[], productId: string): CartItem[] {
  return items.filter((item) => item.product_id !== productId);
}
