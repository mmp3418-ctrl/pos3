import type { CartItem, PosProduct } from "@/lib/pos/types";

export type PriceFloorWarning = {
  product_id: string;
  name: string;
  belowWholesale: boolean;
  belowCost: boolean;
};

export function collectPriceFloorWarnings(
  items: CartItem[],
  products: PosProduct[],
  discountMinor: number,
  subtotalMinor: number,
): PriceFloorWarning[] {
  const byId = new Map(products.map((product) => [product.id, product]));

  return items.flatMap((item) => {
    const product = byId.get(item.product_id);
    if (!product) {
      return [];
    }

    const lineMinor = item.unit_price_minor * item.qty;
    const allocatedDiscount =
      subtotalMinor > 0 && discountMinor > 0
        ? Math.trunc((lineMinor * discountMinor) / subtotalMinor)
        : 0;
    const effectiveUnit =
      item.qty > 0 ? Math.trunc((lineMinor - allocatedDiscount) / item.qty) : item.unit_price_minor;

    const belowWholesale =
      product.wholesale_price_minor > 0 && effectiveUnit < product.wholesale_price_minor;
    const belowCost = product.cost_price_minor > 0 && effectiveUnit < product.cost_price_minor;

    if (!belowWholesale && !belowCost) {
      return [];
    }

    return [
      {
        product_id: item.product_id,
        name: item.name,
        belowWholesale,
        belowCost,
      },
    ];
  });
}

export function formatPriceFloorWarning(warnings: PriceFloorWarning[]): string | null {
  if (warnings.length === 0) {
    return null;
  }

  const names = warnings.map((warning) => warning.name).join("، ");
  const belowWholesale = warnings.some((warning) => warning.belowWholesale);
  const belowCost = warnings.some((warning) => warning.belowCost);

  if (belowWholesale && belowCost) {
    return `تنبيه: البيع أقل من سعر الجملة أو التكلفة: ${names}`;
  }

  if (belowWholesale) {
    return `تنبيه: البيع أقل من سعر الجملة: ${names}`;
  }

  return `تنبيه: البيع أقل من سعر التكلفة: ${names}`;
}
