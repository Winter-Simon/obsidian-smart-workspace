import test from "node:test";
import assert from "node:assert/strict";
import { formatDate, lastNDates } from "../src/utils/date.ts";
import { reduceWeekOverviewState, resolveWeekOverviewEndDate } from "../src/data/week-overview.ts";

test("周览 offset=0 时最后一天落在今天", () => {
  const now = new Date("2026-08-20T09:15:00");
  const endDate = resolveWeekOverviewEndDate(3, 0, now);
  const dates = lastNDates(3, endDate).map((date) => formatDate(date));
  assert.deepEqual(dates, ["2026-08-18", "2026-08-19", "2026-08-20"]);
});

test("周览 offset=-1 时定位到前一个完整窗口", () => {
  const now = new Date("2026-08-20T09:15:00");
  const endDate = resolveWeekOverviewEndDate(5, -1, now);
  const dates = lastNDates(5, endDate).map((date) => formatDate(date));
  assert.deepEqual(dates, ["2026-08-11", "2026-08-12", "2026-08-13", "2026-08-14", "2026-08-15"]);
});

test("切换周览天数回到今天窗口", () => {
  assert.deepEqual(reduceWeekOverviewState({ days: 7, offset: -2 }, { type: "set-days", days: 3 }), { days: 3, offset: 0 });
  assert.deepEqual(reduceWeekOverviewState({ days: 3, offset: -1 }, { type: "set-days", days: 5 }), { days: 5, offset: 0 });
});

test("今天和上一窗口只改变周览状态", () => {
  const department = { search: "保留筛选", filter: "active" };
  const previous = reduceWeekOverviewState({ days: 5, offset: 0 }, { type: "move", delta: -1 });
  const today = reduceWeekOverviewState(previous, { type: "today" });
  assert.deepEqual(previous, { days: 5, offset: -1 });
  assert.deepEqual(today, { days: 5, offset: 0 });
  assert.deepEqual(department, { search: "保留筛选", filter: "active" });
});
