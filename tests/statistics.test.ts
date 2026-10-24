import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildMonthTrend, eligibleRecordedDays, gapStatisticsSummary, literalRecordExcerpt, mondayFirstMonthLeading, yearHeatmapLevel } from "../src/data/statistics.ts";
import { monthDayCount } from "../src/data/diary.ts";

test("Statistics 一级视图提供执行、专注、年、习惯 Workspace Tabs", () => {
  const source = readFileSync(new URL("../src/render/statistics.ts", import.meta.url), "utf8");
  assert.match(source, /createWorkspaceTabs\(shell/);
  assert.match(source, /createWorkspaceHeader\(shell/);
  assert.match(source, /\{ id: "trend", label: "执行" \}[\s\S]*\{ id: "focus", label: "专注" \}[\s\S]*\{ id: "year", label: "年" \}[\s\S]*\{ id: "habits", label: "习惯" \}/);
  assert.doesNotMatch(source, /\{ id: "month", label:/);
  assert.doesNotMatch(source, /\["overview"|\["week"|\["finance"/);
});

test("专注统计独立于执行页，并只展示事实指标、近7日趋势与本周去向", () => {
  const source = readFileSync(new URL("../src/render/statistics.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(source, /buildFocusStatisticsSummary\(/);
  assert.match(source, /plugin\.statisticsTab === "focus" && data\.focusSessions\) renderFocusStatistics\(body, data\.focusSessions, data\.focusMainline \?\? null\)/);
  assert.doesNotMatch(source, /function renderTrend\([^\n]*focusSessions/);
  assert.match(source, /今日有效专注/);
  assert.match(source, /今日轮次/);
  assert.match(source, /今日 Session/);
  assert.match(source, /最长连续专注/);
  assert.match(source, /本周有效专注/);
  assert.match(source, /本周轮次/);
  assert.match(source, /深度工作/);
  assert.match(source, /60min\+ 深度块/);
  assert.match(source, /90min\+ 深度块/);
  assert.match(source, /主线专注占比/);
  assert.match(source, /主题切换/);
  assert.match(source, /最长同主题投入/);
  assert.match(source, /近 7 日/);
  assert.match(source, /本周投入去向/);
  assert.doesNotMatch(source, /馆藏奖励|兑换综合发现箱|兑换馆区研究箱/, "馆藏经济应从专注统计中分离");
  assert.doesNotMatch(source, /估计校准|实际 \/ 预计|较上一同长度周期|专注评分|专注完成率|效率分|质量分/);
  const report = readFileSync(new URL("../src/render/focus-report.ts", import.meta.url), "utf8");
  assert.match(source, /renderFocusBars\(trend, stats.last7Days/);
  assert.match(report, /sws-focus-week-value/);
  assert.match(report, /focusDuration\(day\.effectiveSeconds\)/);
  assert.match(styles, /sws-focus-week-bars/);
  assert.match(styles, /\.sws-focus-week-value\.is-zero/);
  assert.match(styles, /\.sws-focus-deep-work/);
  assert.match(styles, /\.sws-focus-week-bar::before/);
  assert.match(styles, /\.sws-focus-week-bar::after/);
});

test("执行统计使用趋势与诊断工作面并保留轻量七日节奏语法", () => {
  const source = readFileSync(new URL("../src/render/statistics.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  for (const label of ["执行趋势", "近 7 日", "关键因子"]) assert.match(source, new RegExp(label));
  assert.match(source, /sws-execution-report/);
  assert.match(source, /sws-execution-rhythm/);
  assert.match(source, /sws-execution-diagnostic-strip/);
  assert.doesNotMatch(source, /sws-execution-records/);
  assert.doesNotMatch(source, /focusSectionHeading\(overview, "执行概览"/);
  assert.doesNotMatch(source, /focusSectionHeading\(structure, "执行推进结构"/);
  assert.match(source, /sws-execution-trend-grid/);
  assert.match(source, /renderTrendChart\(longTrend/);
  assert.match(source, /void plugin\.setStatisticsTrendRange\(value\)/);
  assert.doesNotMatch(source, /plugin\.statisticsTrendRange = value;/);
  assert.doesNotMatch(source, /literalRecordText\(day\)\.trim\(\)\.length > 0/);
  assert.match(styles, /\.sws-execution-report/);
  assert.match(styles, /\.sws-execution-trend-grid/);
  assert.match(styles, /\.sws-execution-diagnostic-strip/);
  assert.match(styles, /\.sws-execution-report \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(styles, /\.sws-execution-report > \.sws-statistics-module \{[^}]*grid-area:\s*auto !important/);
  assert.doesNotMatch(styles, /\n\.sws-statistics-execution-comparison \{ grid-area: comparison; \}/);
  assert.doesNotMatch(styles, /\n\.sws-execution-records \{ grid-area: records;/);
  assert.doesNotMatch(styles.slice(styles.lastIndexOf("Statistics Execution Modernization")), /max-height:\s*39rem/);
});

test("缺口统计只计算已过去的 Gap 快照，并给出兑现率、未回应率与连续无推进", () => {
  const gap = (dayState: string, total: number, completed: number, unresolved: number) => ({
    version: 1, updatedAt: "2026-10-06T23:00:00.000Z", finalized: true, dayState,
    commitments: { total, completed, deferred: 0, abandoned: 0, unresolved },
    projects: { expected: dayState === "no-commitment" ? 0 : 1, advanced: dayState === "progressed" ? 1 : 0, unadvanced: dayState === "no-progress" ? 1 : 0 },
    records: { count: 0 }
  });
  const days = [
    { date: "2026-10-02", dayState: "normal", gapSnapshot: gap("progressed", 2, 2, 0) },
    { date: "2026-10-03", dayState: "normal", gapSnapshot: gap("no-commitment", 0, 0, 0) },
    { date: "2026-10-04", dayState: "normal", gapSnapshot: gap("no-progress", 2, 0, 2) },
    { date: "2026-10-05", dayState: "normal", gapSnapshot: gap("no-progress", 1, 0, 1) },
    { date: "2026-10-06", dayState: "normal", gapSnapshot: gap("no-progress", 1, 0, 1) },
    { date: "2026-10-07", dayState: "normal", gapSnapshot: gap("no-progress", 9, 0, 9) }
  ] as any;
  const summary = gapStatisticsSummary(days, "2026-10-07");
  assert.equal(summary.sampleDays, 5);
  assert.equal(summary.commitmentTotal, 6);
  assert.equal(Math.round(summary.fulfillment ?? -1), 33);
  assert.equal(Math.round(summary.unresolvedRate ?? -1), 67);
  assert.equal(summary.noProgressStreak, 3);

  const source = readFileSync(new URL("../src/render/statistics.ts", import.meta.url), "utf8");
  for (const label of ["缺口观察", "兑现率", "未回应率", "连续无推进"]) assert.match(source, new RegExp(label));
});

test("Month 使用趋势图、轻量日期地图与完整字面实录详情", () => {
  const source = readFileSync(new URL("../src/render/statistics.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(source, /buildMonthTrend\(/);
  assert.match(source, /sws-statistics-trend-svg/);
  assert.match(source, /sws-statistics-date-map/);
  assert.match(source, /literalRecordText\(day\)/);
  assert.doesNotMatch(source, /sws-statistics-day-ring/);
  assert.doesNotMatch(source, /literalRecordExcerpt/);
  assert.match(styles, /sws-statistics-trend-line/);
  assert.match(styles, /sws-statistics-date-map-day/);
});

test("literal record excerpt ignores only structural noise and does not summarize", () => {
  assert.equal(literalRecordExcerpt({ record: ["", "<!-- machine -->", "今天沿河走了很久。", "第二行"], recordRaw: "" }), "今天沿河走了很久。");
  assert.equal(literalRecordExcerpt({ record: [], recordRaw: "# 1 实录\n\n原句保持不改" }), "原句保持不改");
  assert.equal(literalRecordExcerpt({ record: [], recordRaw: "\n<!-- only -->\n" }), "");
});

test("缺失日不参与统计，正式 0% 日仍保留", () => {
  const days = [
    { date: "2026-09-01", exists: false, progress: null },
    { date: "2026-09-02", exists: true, progress: 0 },
    { date: "2026-09-03", exists: true, progress: 80 }
  ] as any;
  assert.deepEqual(eligibleRecordedDays(days, "2026-09-03").map((day: any) => day.date), ["2026-09-02", "2026-09-03"]);
  const zero = yearHeatmapLevel({ date: "2026-09-02", exists: true, progress: 0 }, "2026-09-03");
  const missing = yearHeatmapLevel({ date: "2026-09-01", exists: false, progress: 0 }, "2026-09-03");
  const high = yearHeatmapLevel({ date: "2026-09-03", exists: true, progress: 80 }, "2026-09-03");
  assert.notEqual(zero, missing);
  assert.ok(high > zero);
});

test("请假日不进入执行统计分母、趋势线和年热力图", () => {
  const days = [
    { date: "2026-09-01", exists: true, progress: 80, dayState: "normal" },
    { date: "2026-09-02", exists: true, progress: 0, dayState: "leave" },
    { date: "2026-09-03", exists: true, progress: 60, dayState: "normal" }
  ] as any;
  assert.deepEqual(eligibleRecordedDays(days, "2026-09-03").map((day: any) => day.date), ["2026-09-01", "2026-09-03"]);
  assert.deepEqual(buildMonthTrend(days, "2026-09-03").map((point) => point.progress), [80, null, 60]);
  assert.equal(yearHeatmapLevel({ date: "2026-09-02", exists: true, progress: 100, dayState: "leave" }, "2026-09-03"), 0);
});

test("Month trend distinguishes missing and future gaps from real zero", () => {
  const points = buildMonthTrend([
    { date: "2026-09-01", exists: true, progress: 0 },
    { date: "2026-09-02", exists: false, progress: 0 },
    { date: "2026-09-03", exists: true, progress: 80 }
  ] as any, "2026-09-02");
  assert.deepEqual(points.map((point) => point.progress), [0, null, null]);
  assert.equal(points[1].exists, false);
  assert.equal(points[2].future, true);
});

test("Month covers 28/29/30/31-day months and Monday-first leading offsets", () => {
  assert.deepEqual([
    monthDayCount(new Date("2025-02-01T12:00:00")),
    monthDayCount(new Date("2024-02-01T12:00:00")),
    monthDayCount(new Date("2026-04-01T12:00:00")),
    monthDayCount(new Date("2026-03-01T12:00:00"))
  ], [28, 29, 30, 31]);
  assert.equal(mondayFirstMonthLeading("2026-06-15"), 0);
  assert.equal(mondayFirstMonthLeading("2026-02-15"), 6);
});

test("Year 与 Habit 保留跨日热力和连续统计", () => {
  const source = readFileSync(new URL("../src/render/statistics.ts", import.meta.url), "utf8");
  assert.match(source, /sws-statistics-year-heatmap/);
  assert.match(source, /calculateHabitStreak/);
  assert.match(source, /calculateBestHabitStreak/);
  assert.match(source, /habitDayStatus/);
});
