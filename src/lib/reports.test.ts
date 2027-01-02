import assert from "node:assert/strict";
import test from "node:test";

function toMinor(value: string): number {
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 1000 + Number((fraction + "000").slice(0, 3));
}

function buildKpis(sales: number, returns: number, purchases: number, expenses: number) {
  const net = sales - returns;
  return { sales, returns, net_sales: net, purchases, expenses, profit: net - purchases - expenses };
}

test("report net sales and estimated profit stay in integer minor units", () => {
  const kpis = buildKpis(toMinor("20.000"), toMinor("2.500"), toMinor("5.000"), toMinor("3.250"));
  assert.equal(kpis.net_sales, 17500);
  assert.equal(kpis.profit, 9250);
});

test("estimated profit can be negative without using floats", () => {
  const kpis = buildKpis(1000, 0, 800, 400);
  assert.equal(kpis.profit, -200);
});
