import test from "node:test";
import assert from "node:assert/strict";
import { clampSplitRatio, splitBounds } from "../src/render/split.ts";

const calendarSplit = { minRatio: 0, maxRatio: 1, minLeftPx: 320, minRightPx: 400, dividerPx: 9 };

test("日历分隔线按容器像素保护左右最小宽度", () => {
  const bounds = splitBounds(1200, calendarSplit);
  assert.equal(bounds.stacked, false);
  assert.equal(Math.round(bounds.lo * 1200), 320);
  assert.equal(Math.round((1 - bounds.hi) * 1200), 409);
  assert.equal(clampSplitRatio(0.38, 1200, calendarSplit), 0.38);
  assert.equal(clampSplitRatio(0.1, 1200, calendarSplit), bounds.lo);
  assert.equal(clampSplitRatio(0.9, 1200, calendarSplit), bounds.hi);
});

test("容器不足左右最小宽度与分隔线总和时进入堆叠状态", () => {
  assert.equal(splitBounds(728, calendarSplit).stacked, true);
  assert.equal(splitBounds(729, calendarSplit).stacked, false);
  assert.equal(splitBounds(1200, calendarSplit).stacked, false);
});
