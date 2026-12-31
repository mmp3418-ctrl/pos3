import assert from "node:assert/strict";
import test from "node:test";

import {
  isDateRangeInvalid,
  matchesStoreDateRange,
  toStoreCalendarDate,
} from "./dates";

test("store calendar date uses the store timezone", () => {
  assert.equal(
    toStoreCalendarDate("2026-12-29T22:30:00.000Z", "Africa/Tripoli"),
    "2026-12-30",
  );
});

test("date range is inclusive and rejects inverted bounds", () => {
  assert.equal(
    matchesStoreDateRange(
      "2026-12-30T08:00:00.000Z",
      "2026-12-30",
      "2026-12-30",
      "Africa/Tripoli",
    ),
    true,
  );
  assert.equal(isDateRangeInvalid("2026-12-31", "2026-12-01"), true);
  assert.equal(isDateRangeInvalid("2026-12-01", "2026-12-31"), false);
});
