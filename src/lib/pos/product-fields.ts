import { toMinor } from "@/lib/money";

export type ProductFormInput = {
  name: string;
  price: string;
  wholesale_price: string;
  stock: string;
};

export type ProductFormErrors = {
  name?: string;
  price?: string;
  wholesale_price?: string;
  stock?: string;
};

export type ProductFormValue = {
  name: string;
  price_minor: number;
  wholesale_price_minor: number;
  stock: number;
};

export function parseStock(value: string): number | null {
  const raw = value.trim();
  if (!raw) {
    return 0;
  }
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

export function validateProductForm(input: ProductFormInput): {
  value: ProductFormValue | null;
  errors: ProductFormErrors;
} {
  const errors: ProductFormErrors = {};
  const name = input.name.trim();
  if (!name) {
    errors.name = "اسم المنتج مطلوب.";
  }

  const price_minor = toMinor(input.price);
  if (price_minor === null) {
    errors.price = "أدخل سعراً صحيحاً.";
  }

  const wholesale_price_minor = toMinor(input.wholesale_price);
  if (wholesale_price_minor === null) {
    errors.wholesale_price = "أدخل سعر جملة صحيحاً.";
  }

  const stock = parseStock(input.stock);
  if (stock === null) {
    errors.stock = "أدخل عدداً صحيحاً غير سالب.";
  }

  if (errors.name || price_minor === null || wholesale_price_minor === null || stock === null) {
    return { value: null, errors };
  }

  return {
    value: { name, price_minor, wholesale_price_minor, stock },
    errors,
  };
}

export function incrementStock<T extends { id: string; stock: number; wholesale_price_minor?: number }>(
  products: T[],
  lines: Array<{ product_id: string; qty: number; unit_cost_minor?: number }>,
): T[] {
  const used = new Map<string, { qty: number; cost?: number }>();
  for (const line of lines) {
    if (line.qty <= 0) {
      continue;
    }
    const current = used.get(line.product_id) ?? { qty: 0, cost: undefined };
    current.qty += line.qty;
    if (typeof line.unit_cost_minor === "number") {
      current.cost = line.unit_cost_minor;
    }
    used.set(line.product_id, current);
  }
  return products.map((product) => {
    const change = used.get(product.id);
    if (!change) {
      return product;
    }
    const next = { ...product, stock: product.stock + change.qty };
    if (typeof change.cost === "number" && "wholesale_price_minor" in next) {
      next.wholesale_price_minor = change.cost;
    }
    return next;
  });
}

export function decrementStock<T extends { id: string; stock: number }>(
  products: T[],
  lines: Array<{ product_id: string; qty: number }>,
): T[] {
  const used = new Map<string, number>();
  for (const line of lines) {
    if (line.qty <= 0) {
      continue;
    }
    used.set(line.product_id, (used.get(line.product_id) ?? 0) + line.qty);
  }
  return products.map((product) => {
    const qty = used.get(product.id);
    if (!qty) {
      return product;
    }
    return { ...product, stock: Math.max(0, product.stock - qty) };
  });
}

export function stockTone(stock: number): "ok" | "low" | "empty" {
  if (stock <= 0) {
    return "empty";
  }
  if (stock <= 5) {
    return "low";
  }
  return "ok";
}
