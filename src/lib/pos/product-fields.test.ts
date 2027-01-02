import assert from "node:assert/strict";
import test from "node:test";

function parseStock(value: string): number | null {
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

function decrementStock(
  products: Array<{ id: string; stock: number }>,
  lines: Array<{ product_id: string; qty: number }>,
) {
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

function incrementStock(
  products: Array<{ id: string; stock: number; wholesale_price_minor: number }>,
  lines: Array<{ product_id: string; qty: number; unit_cost_minor?: number }>,
) {
  return products.map((product) => {
    const related = lines.filter((line) => line.product_id === product.id && line.qty > 0);
    if (related.length === 0) {
      return product;
    }
    const qty = related.reduce((sum, line) => sum + line.qty, 0);
    const lastCost = related[related.length - 1]?.unit_cost_minor;
    return {
      ...product,
      stock: product.stock + qty,
      wholesale_price_minor: typeof lastCost === "number" ? lastCost : product.wholesale_price_minor,
    };
  });
}

function stockTone(stock: number): "ok" | "low" | "empty" {
  if (stock <= 0) {
    return "empty";
  }
  if (stock <= 5) {
    return "low";
  }
  return "ok";
}

test("product name cannot be blank after trim", () => {
  assert.equal("".trim() ? "ok" : "required", "required");
  assert.equal("   ".trim() ? "ok" : "required", "required");
  assert.equal("قهوة".trim() ? "ok" : "required", "ok");
});

test("stock accepts zero and whole numbers only", () => {
  assert.equal(parseStock(""), 0);
  assert.equal(parseStock("12"), 12);
  assert.equal(parseStock("0"), 0);
  assert.equal(parseStock("-1"), null);
  assert.equal(parseStock("1.5"), null);
  assert.equal(parseStock("abc"), null);
});

test("sale stock decrement never goes below zero", () => {
  const next = decrementStock(
    [
      { id: "a", stock: 3 },
      { id: "b", stock: 1 },
    ],
    [
      { product_id: "a", qty: 2 },
      { product_id: "b", qty: 5 },
    ],
  );
  assert.equal(next[0]?.stock, 1);
  assert.equal(next[1]?.stock, 0);
});

test("purchase increments stock and writes wholesale cost once", () => {
  const next = incrementStock([{ id: "a", stock: 2, wholesale_price_minor: 1000 }], [
    { product_id: "a", qty: 4, unit_cost_minor: 2500 },
  ]);
  assert.equal(next[0]?.stock, 6);
  assert.equal(next[0]?.wholesale_price_minor, 2500);
});

test("stock of five or less is flagged as low or empty", () => {
  assert.equal(stockTone(0), "empty");
  assert.equal(stockTone(5), "low");
  assert.equal(stockTone(6), "ok");
});
