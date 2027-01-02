import assert from "node:assert/strict";
import test from "node:test";

function deltaPercent(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Math.round(((current - previous) * 100) / previous);
}

function previousRange(from: string, to: string): { from: string; to: string } {
  function start(iso: string) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, (m ?? 1) - 1, d ?? 1).getTime();
  }
  function addDays(iso: string, days: number) {
    const [y, m, d] = iso.split("-").map(Number);
    const date = new Date(y, (m ?? 1) - 1, (d ?? 1) + days);
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${mm}-${dd}`;
  }
  const days = Math.trunc((start(to) - start(from)) / 86400000) + 1;
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(days - 1)), to: prevTo };
}

function sharePercents(parts: number[]): number[] {
  const total = parts.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return parts.map(() => 0);
  const exact = parts.map((value) => Math.trunc((value * 100) / total));
  let remaining = 100 - exact.reduce((sum, value) => sum + value, 0);
  const order = parts
    .map((value, index) => ({ index, remainder: (value * 100) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const next = [...exact];
  for (const item of order) {
    if (remaining <= 0) break;
    next[item.index] += 1;
    remaining -= 1;
  }
  return next;
}

test("delta percent stays in whole numbers", () => {
  assert.equal(deltaPercent(13000, 10000), 30);
  assert.equal(deltaPercent(8000, 10000), -20);
  assert.equal(deltaPercent(0, 0), 0);
  assert.equal(deltaPercent(5000, 0), null);
});

test("previous range for a single day is yesterday", () => {
  assert.deepEqual(previousRange("2027-01-02", "2027-01-02"), { from: "2027-01-01", to: "2027-01-01" });
});

test("category percents are integers that sum to 100", () => {
  const percents = sharePercents([6500, 3500, 2000]);
  assert.equal(percents.every((value) => Number.isInteger(value)), true);
  assert.equal(percents.reduce((sum, value) => sum + value, 0), 100);
});
