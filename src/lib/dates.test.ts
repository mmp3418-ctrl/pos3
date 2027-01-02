import assert from "node:assert/strict";
import test from "node:test";

import {
  cafeToday,
  hourBucket,
  inRange,
  rangeForPreset,
  toCafeDate,
} from "./dates.ts";

test("morning EET invoices stay inside cafe today not the UTC date", () => {
  const morning = "2027-01-01T22:30:00.000Z";
  assert.equal(toCafeDate(morning), "2027-01-02");
  assert.equal(cafeToday(Date.parse(morning)), "2027-01-02");
  assert.equal(inRange(morning, "2027-01-02", "2027-01-02"), true);
  assert.equal(inRange(morning, "2027-01-01", "2027-01-01"), false);
});

test("UTC midnight before EET midnight is still the previous cafe day", () => {
  const before = "2027-01-01T21:59:59.000Z";
  assert.equal(toCafeDate(before), "2027-01-01");
  assert.equal(inRange(before, "2027-01-01", "2027-01-01"), true);
  assert.equal(inRange(before, "2027-01-02", "2027-01-02"), false);
});

test("hour buckets use Africa/Tripoli not the host timezone", () => {
  assert.equal(hourBucket("2027-01-01T22:30:00.000Z"), 0);
  assert.equal(hourBucket("2027-01-02T05:32:00.000Z"), 7);
});

test("today last7 and month presets are cafe-calendar dates", () => {
  const now = Date.parse("2027-01-02T00:30:00.000+02:00");
  assert.deepEqual(rangeForPreset("today", "", "", now), { from: "2027-01-02", to: "2027-01-02" });
  assert.deepEqual(rangeForPreset("last7", "", "", now), { from: "2026-12-27", to: "2027-01-02" });
  assert.deepEqual(rangeForPreset("month", "", "", now), { from: "2027-01-01", to: "2027-01-02" });
});

test("date-only expense days are compared in Africa/Tripoli", () => {
  assert.equal(inRange("2027-01-02", "2027-01-02", "2027-01-02"), true);
  assert.equal(inRange("2027-01-01", "2027-01-02", "2027-01-02"), false);
});
