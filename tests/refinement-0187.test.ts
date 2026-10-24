import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  calculateStreakStatus,
  getStreakDayState,
  isStreakQualified,
  resolveStreakRuleState,
  streakRuleVersionForDate,
  type StreakDayFact
} from "../src/feedback/streak.ts";
import {
  buildRollingAverage,
  trendDateTickIndices,
  trendPlotY,
  TREND_PLOT_HEIGHT,
  TREND_PLOT_TOP,
  TREND_VIEW_HEIGHT,
  type MonthTrendPoint
} from "../src/data/statistics.ts";
import {
  cloneDefaultSettings,
  migrateSettingsData,
  normalizeCalendarWeekCardWidth,
  SETTINGS_SCHEMA_VERSION
} from "../src/settings/model.ts";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../src/data/workspace.ts", import.meta.url), "utf8");
const diary = readFileSync(new URL("../src/data/diary.ts", import.meta.url), "utf8");
const calendar = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const statistics = readFileSync(new URL("../src/render/statistics.ts", import.meta.url), "utf8");

function legacy(date: string, qualified: boolean, progress: number): StreakDayFact {
  return { date, progress, journalComplete: true, finalized: true, ruleVersion: "legacy-guard", legacyQualified: qualified };
}

function v2(date: string, progress: number, journalComplete: boolean, finalized: boolean): StreakDayFact {
  return { date, progress, journalComplete, finalized, ruleVersion: "grade-v2" };
}

test("0.18.7 keeps grade-v2 at journal complete and 65 percent", () => {
  assert.equal(isStreakQualified(65, true), true);
  assert.equal(isStreakQualified(64.999, true), false);
  assert.equal(isStreakQualified(100, false), false);
});

test("streak migration chooses the first unsettled date and remains stable after restart", () => {
  const unsettled = resolveStreakRuleState({ version: "grade-v2", effectiveFrom: "" }, "2026-09-13", false);
  const settled = resolveStreakRuleState({ version: "grade-v2", effectiveFrom: "" }, "2026-09-13", true);
  assert.deepEqual(unsettled, { version: "grade-v2", effectiveFrom: "2026-09-13" });
  assert.deepEqual(settled, { version: "grade-v2", effectiveFrom: "2026-09-14" });
  assert.deepEqual(resolveStreakRuleState(unsettled, "2026-10-01", false), unsettled);
  assert.equal(streakRuleVersionForDate(unsettled, "2026-09-12"), "legacy-guard");
  assert.equal(streakRuleVersionForDate(unsettled, "2026-09-13"), "grade-v2");
});

test("legacy eligibility is frozen instead of being reinterpreted by progress", () => {
  assert.equal(getStreakDayState(legacy("2026-09-12", true, 53.06), "2026-09-13"), "qualified");
  assert.equal(getStreakDayState(legacy("2026-09-11", false, 80), "2026-09-13"), "failed");
});

test("real 9/11-9/13 migration regression preserves one legacy day through pending today", () => {
  const prior = [
    legacy("2026-09-11", false, 16.28),
    legacy("2026-09-12", true, 53.06)
  ];
  const pending = calculateStreakStatus([...prior, v2("2026-09-13", 0, false, false)], "2026-09-13");
  assert.equal(pending.current, 1);
  assert.equal(pending.start, "2026-09-12");
  assert.equal(pending.todayState, "pending");

  const qualified = calculateStreakStatus([...prior, v2("2026-09-13", 65, true, true)], "2026-09-13");
  assert.equal(qualified.current, 2);
  assert.equal(qualified.todayState, "qualified");

  const failed = calculateStreakStatus([...prior, v2("2026-09-13", 64, true, true)], "2026-09-13");
  assert.equal(failed.current, 0);
  assert.equal(failed.todayState, "failed");
});

test("supplemental close recomputes rather than caching a failed streak", () => {
  const before = calculateStreakStatus([legacy("2026-09-12", true, 53.06), v2("2026-09-13", 20, false, true)], "2026-09-13");
  const after = calculateStreakStatus([legacy("2026-09-12", true, 53.06), v2("2026-09-13", 72, true, true)], "2026-09-13");
  assert.equal(before.current, 0);
  assert.equal(after.current, 2);
  assert.equal(after.best, 2);
  assert.match(workspace, /historyByDate\.get\(fact\.date\)\?\.guardConfirmed/);
  assert.doesNotMatch(readFileSync(new URL("../src/feedback/streak.ts", import.meta.url), "utf8"), /appendJourney|writeJourney/);
});

test("closed-day correction separates historical facts from frozen Streak credit", () => {
  assert.match(workspace, /historical\.streakProgress \?\? historical\.progress/);
  assert.match(workspace, /historical\.streakJournalComplete \?\? historical\.journalComplete === true/);
  assert.match(diary, /const recomputeClosedFacts = options\.recomputeClosedDate === dateText/);
  assert.match(diary, /const progress = recomputeClosedFacts[\s\S]*?derivedProgress/);
  assert.match(diary, /streakProgress: sidecar\?\.streakCredit\?\.progress \?\? progress/);
  assert.match(diary, /streakJournalComplete: sidecar\?\.streakCredit\?\.journalComplete \?\? journalComplete/);
});

test("0.19.7 preserves retired Week settings while migrating the schema", () => {
  assert.ok(SETTINGS_SCHEMA_VERSION >= 33);
  assert.equal(cloneDefaultSettings().calendarWeekCardWidth, 360);
  assert.equal(normalizeCalendarWeekCardWidth(299), 300);
  assert.equal(normalizeCalendarWeekCardWidth(527), 520);
  assert.equal(normalizeCalendarWeekCardWidth("broken"), 360);
  assert.equal(normalizeCalendarWeekCardWidth(363), 360);
  const migrated = migrateSettingsData({ schemaVersion: 21 });
  assert.equal(migrated.calendarWeekCardWidth, 360);
  assert.deepEqual(migrated.streakRule, { version: "grade-v2", effectiveFrom: "" });
});

test("Week removes 14-day tracks and keeps one natural-week rhythm", () => {
  assert.match(calendar, /calendarWeekDates\(plugin\.calendarAnchorDate\)/);
  assert.match(calendar, /sws-weekly-execution-workspace/);
  assert.doesNotMatch(calendar, /calendarWeekScrollLeft|calendarWeekDays === 14/);
  assert.match(styles, /\.sws-week-workbench-side/);
  assert.doesNotMatch(styles, /data-week-days="14"|sws-calendar-week-record/);
});

test("Trend keeps a true 0-100 axis with a 300px effective plot", () => {
  assert.equal(TREND_PLOT_TOP, 24);
  assert.equal(TREND_PLOT_HEIGHT, 300);
  assert.equal(TREND_VIEW_HEIGHT, 360);
  assert.equal(trendPlotY(100), 24);
  assert.equal(trendPlotY(65), 129);
  assert.equal(trendPlotY(0), 324);
});

test("7-day moving average omits missing values instead of treating them as zero", () => {
  const points = [70, null, 90, null, null, 50, 100].map((progress, index) => ({
    date: `2026-09-${String(index + 1).padStart(2, "0")}`,
    progress,
    exists: progress !== null,
    future: false,
    closed: true
  })) satisfies MonthTrendPoint[];
  const average = buildRollingAverage(points, 7);
  assert.equal(average[1].progress, 70);
  assert.equal(average[6].progress, 77.5);
});

test("Trend renders a quiet raw layer, primary 7-day MA and readable ticks", () => {
  assert.equal(trendDateTickIndices(30).length, 5);
  assert.equal(trendDateTickIndices(90).length, 7);
  assert.equal(trendDateTickIndices(366).length, 9);
  assert.match(statistics, /buildRollingAverage\(points, 7\)/);
  assert.doesNotMatch(statistics.slice(statistics.indexOf("function renderTrendChart"), statistics.indexOf("function renderGradeDistribution")), /B− · Streak 65%/);
  assert.match(statistics, /sws-statistics-trend-raw-hit/);
  assert.match(statistics, /sws-statistics-trend-average-line/);
  assert.doesNotMatch(statistics.slice(statistics.indexOf("function renderTrendChart"), statistics.indexOf("function renderGradeDistribution")), /\[0, 25, 50, 75, 100\]/);
  assert.match(styles, /\.sws-statistics-trend-svg[^}]*aspect-ratio:\s*2\.7/);
  assert.doesNotMatch(styles, /\.sws-statistics-trend-raw-line\s*\{/);
  assert.match(styles, /\.sws-statistics-trend-raw-stem/);
  assert.match(styles, /\.sws-statistics-trend-average-line[^}]*stroke-width:\s*3/);
  assert.match(styles, /\.sws-statistics-trend-raw-marker[^}]*opacity:\s*\.18/);
});
