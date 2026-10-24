import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { weeklyCommitmentSummary } from "../src/data/statistics.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Week nodes retain local expansion and the current copy/tail structure", () => {
  const calendar = source("../src/render/calendar.ts");
  const styles = source("../styles.css");
  assert.match(calendar, /sws-weekly-node-copy[\s\S]*sws-weekly-node-meta[\s\S]*sws-weekly-node-tail/);
  assert.match(calendar, /查看全部 \$\{nodeRows\.length\} 项[\s\S]*收起/);
  assert.match(calendar, /openCalendarMonthDetail\(node\.date\)/);
  assert.match(styles, /\.sws-weekly-node \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/);
  assert.match(styles, /\.sws-week-workbench-main \{[^}]*align-items:\s*start/);
});

test("Review due queue unifies materials, proposals, and decisions around one current item", () => {
  const review = source("../src/render/review.ts");
  const styles = source("../styles.css");
  assert.match(review, /sws-review-due-filterbar/);
  assert.match(review, /sws-review-unified-board/);
  assert.match(review, /sws-review-current-pane/);
  assert.match(review, /sws-review-unified-queue/);
  assert.match(review, /\.\.\.dueDecisions\.map[\s\S]*\.\.\.pendingProposals\.map[\s\S]*\.\.\.pendingMaterials\.map/);
  assert.match(review, /plugin\.reviewDueFilter === "all"/);
  assert.doesNotMatch(review, /项目审议/);
  assert.match(styles, /\.sws-review-unified-board[\s\S]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(360px, 400px\)/);
  assert.match(styles, /@container smart-homepage-page \(max-width: 980px\)[\s\S]*\.sws-review-unified-board[\s\S]*grid-template-columns:\s*minmax\(0, 1fr\)/);
});

test("0.19.10 Execution is metric-selectable, track-based, and exposes recent commitment tokens", () => {
  const statistics = source("../src/render/statistics.ts");
  assert.match(statistics, /trendMetricOptions[\s\S]*"completion"[\s\S]*"closure"/);
  assert.match(statistics, /sws-execution-report/);
  assert.match(statistics, /sws-statistics-module sws-execution-trends/);
  assert.match(statistics, /sws-execution-diagnostic-strip/);
  assert.doesNotMatch(statistics, /sws-execution-records/);
  assert.match(statistics, /sws-statistics-comparison-tracks/);
  assert.doesNotMatch(statistics.slice(statistics.indexOf("function renderExecutionComparison"), statistics.indexOf("function renderWeeklyCommitmentHistory")), /createEl\("table"/);
  assert.doesNotMatch(statistics.slice(statistics.indexOf("function renderTrendChart"), statistics.indexOf("function renderGradeDistribution")), /B−|Streak 65|评级/);
  const summary = weeklyCommitmentSummary([{ weekStart: "2026-09-07", entries: [{ projectId: "a", outcome: "x", state: "done", createdAt: "", updatedAt: "" }] }], "2026-09-14");
  assert.equal(summary.weeks.length, 8);
  assert.deepEqual(summary.weeks.at(-1), { weekStart: "2026-09-07", done: 1, carried: 0, dropped: 0, active: 0 });
});
