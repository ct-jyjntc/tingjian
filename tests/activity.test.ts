import { test } from "node:test";
import assert from "node:assert/strict";
import { practiceStats, starCount, HEAT_DAYS } from "../wechat/utils/activity";

const at = (y: number, m: number, d: number, h = 10) =>
  new Date(y, m - 1, d, h).getTime();

test("streak counts back from today, or from yesterday when today is empty", () => {
  const records = [
    { started: at(2026, 10, 9), count: 5 },
    { started: at(2026, 10, 10), count: 5 },
    { started: at(2026, 10, 11), count: 5 },
    { started: at(2026, 10, 6), count: 5 },
  ];
  assert.equal(practiceStats(records, at(2026, 10, 11, 20)).streak, 3);
  assert.equal(practiceStats(records, at(2026, 10, 12, 20)).streak, 3);
  assert.equal(practiceStats(records, at(2026, 10, 13, 20)).streak, 0);
});

test("week runs Monday to Sunday and sums items", () => {
  // 2026-10-12 is a Monday.
  const stats = practiceStats(
    [
      { started: at(2026, 10, 12, 8), count: 4 },
      { started: at(2026, 10, 12, 18), count: 6 },
      { started: at(2026, 10, 14), count: 3 },
      { started: at(2026, 10, 11), count: 9 },
    ],
    at(2026, 10, 14, 21),
  );
  assert.deepEqual(
    stats.week.map((day) => [day.label, day.done, day.today, day.future]),
    [
      ["一", true, false, false],
      ["二", false, false, false],
      ["三", true, true, false],
      ["四", false, false, true],
      ["五", false, false, true],
      ["六", false, false, true],
      ["日", false, false, true],
    ],
  );
  assert.equal(stats.weekItems, 13);
  assert.equal(stats.monthDays, 3);
});

test("heat map covers 75 days, oldest first, with levels by item count", () => {
  const now = at(2026, 10, 12, 12);
  const stats = practiceStats(
    [
      { started: at(2026, 10, 12), count: 30 },
      { started: at(2026, 10, 11), count: 12 },
      { started: at(2026, 10, 10), count: 2 },
      { started: at(2026, 1, 1), count: 50 },
      { started: now + 1000, count: 99 },
    ],
    now,
  );
  assert.equal(stats.heat.length, HEAT_DAYS);
  assert.deepEqual(stats.heat.slice(-4), [0, 1, 2, 3]);
  assert.equal(stats.heat.filter(Boolean).length, 3);
});

test("stars follow the documented accuracy thresholds", () => {
  assert.equal(starCount(0, 0), 0);
  assert.equal(starCount(9, 10), 3);
  assert.equal(starCount(6, 10), 2);
  assert.equal(starCount(5, 10), 1);
});
