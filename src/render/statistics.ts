import { setIcon } from "obsidian";
import { focusTimeline } from "../focus/report";
import { focusSectionHeading, renderFocusBars, renderFocusTimeline } from "./focus-report";
import type SmartHomepagePlugin from "../main";
import type { StatisticsTab, StatisticsTrendRange } from "../main";
import type { WeekDiaryDay } from "../data/diary";
import type { HabitDashboardItem, HabitExecution } from "../data/habits";
import { calculateBestHabitStreak, calculateHabitStreak, habitDayStatus, habitStreakUnit } from "../data/habits";
import { buildMonthTrend, buildRollingAverage, eligibleRecordedDays, hasRecordedHistory, executionComparison, gapStatisticsSummary, habitTooltipLines, literalRecordText, mondayFirstMonthLeading, splitExecutionWindows, trendDateTickIndices, trendPlotY, TREND_PLOT_HEIGHT, TREND_PLOT_TOP, TREND_VIEW_HEIGHT, yearHeatmapLevel, yearTooltipLines, type GapStatisticsSummary, type MonthTrendPoint } from "../data/statistics";
import { addDays, formatDate } from "../utils/date";
import { bindStatisticsTooltip, StatisticsTooltipController } from "./statistics-tooltip";
import { calculateStreakStatus, resolveStreakFact, resolveStreakRuleState, streakRuleVersionForDate } from "../feedback/streak";
import { gradeForScore } from "../feedback/daily-outcome";
import { gradeLabel } from "../feedback/presentation";
import type { WeeklyPlan } from "../data/weekly-focus";
import type { FocusSession } from "../focus/types";
import { buildFocusStatisticsSummary, type FocusMainlineIdentity } from "../focus/statistics";
import { createButton, createToolbar, createWorkspaceHeader, createWorkspaceTabs } from "../ui/primitives";

const statisticsTooltipControllers = new WeakMap<Element, StatisticsTooltipController>();

export interface StatisticsData {
  habits?: HabitDashboardItem[];
  trend?: WeekDiaryDay[];
  /** Retained for old callers; the primary Statistics route no longer loads it eagerly. */
  month?: WeekDiaryDay[];
  year?: WeekDiaryDay[];
  habitExecutions?: HabitExecution[];
  weeklyPlans?: WeeklyPlan[];
  focusSessions?: FocusSession[];
  focusMainline?: FocusMainlineIdentity | null;
}

export function renderStatistics(plugin: SmartHomepagePlugin, parent: HTMLElement, data: StatisticsData): void {
  const shell = parent.createDiv("sws-statistics-workspace sws-statistics-013");
  const heading = createWorkspaceHeader(shell, {
    title: "统计",
    description: "以真实记录观察执行、专注与习惯变化",
    className: "sws-statistics-heading"
  });
  const titleLine = heading.copy.createDiv("sws-editorial-title-line");
  heading.copy.insertBefore(titleLine, heading.title);
  titleLine.appendChild(heading.title);
  if (plugin.statisticsTab === "month") plugin.statisticsTab = "trend";
  if (!(["trend", "focus", "year", "habits"] as StatisticsTab[]).includes(plugin.statisticsTab)) plugin.statisticsTab = "trend";
  const tabs = createWorkspaceTabs(shell, {
    label: "统计视图",
    className: "sws-statistics-tabs sws-editorial-tabs",
    active: plugin.statisticsTab,
    items: [
      { id: "trend", label: "执行" },
      { id: "focus", label: "专注" },
      { id: "year", label: "年" },
      { id: "habits", label: "旧习惯档案" }
    ] satisfies Array<{ id: StatisticsTab; label: string }>,
    onChange: (id) => plugin.setStatisticsTab(id)
  });
  titleLine.appendChild(tabs);
  const body = shell.createDiv("sws-statistics-body");
  renderBody(plugin, body, data);
}

function renderBody(plugin: SmartHomepagePlugin, body: HTMLElement, data: StatisticsData): void {
  disposeStatisticsTooltips(body);
  body.empty();
  if (plugin.statisticsTab === "year" && data.year) renderYear(plugin, body, data.year);
  else if (plugin.statisticsTab === "habits" && data.habits && data.habitExecutions) renderHabits(plugin, body, data as Required<Pick<StatisticsData, "habits" | "habitExecutions">>);
  else if (plugin.statisticsTab === "focus" && data.focusSessions) renderFocusStatistics(body, data.focusSessions, data.focusMainline ?? null);
  else if (plugin.statisticsTab === "trend" && data.trend) renderTrend(plugin, body, data.trend);
  else renderStatisticsLoading(body);
}

export function renderStatisticsLoading(parent: HTMLElement): void {
  const loading = parent.createDiv("sws-statistics-loading smart-homepage-empty");
  loading.setAttr("role", "status");
  loading.setAttr("aria-live", "polite");
  loading.setText("正在加载当前统计切片…");
}

function renderTrend(plugin: SmartHomepagePlugin, parent: HTMLElement, days: WeekDiaryDay[]): void {
  const today = formatDate(new Date());
  const allDays = days.slice().sort((a, b) => a.date.localeCompare(b.date));
  let range = normalizeTrendRange(plugin.statisticsTrendRange);
  let selectedMetric: TrendMetric = "completion";

  const report = parent.createDiv("sws-execution-report");
  const gapPanel = report.createDiv("sws-statistics-module sws-gap-statistics");
  const trends = report.createDiv("sws-statistics-module sws-execution-trends");
  const trendHeader = trends.createDiv("sws-execution-trend-header");
  const titleCopy = trendHeader.createDiv("sws-execution-trend-title");
  titleCopy.createEl("h3", { text: "执行趋势" });
  titleCopy.createDiv({ text: "短周期看节奏，长周期看方向。", cls: "smart-homepage-muted" });
  const selector = trendHeader.createDiv("sws-statistics-metric-selector");
  const trendGrid = trends.createDiv("sws-execution-trend-grid");
  const shortTrend = trendGrid.createDiv("sws-execution-trend-short");
  const longTrend = trendGrid.createDiv("sws-execution-trend-long");
  const diagnosis = report.createDiv("sws-statistics-module sws-statistics-execution-comparison sws-execution-diagnostic-strip");

  const renderTrendPanels = () => {
    const visible = selectTrendDays(allDays, range, today);
    renderGapStatistics(gapPanel, gapStatisticsSummary(visible, today), range);
    selector.empty();
    trendMetricOptions.forEach(([metric, label]) => {
      createButton(selector, {
        text: label,
        className: selectedMetric === metric ? "is-active" : undefined,
        pressed: selectedMetric === metric,
        onClick: () => {
          selectedMetric = metric;
          renderTrendPanels();
        }
      });
    });

    shortTrend.empty();
    const shortHeading = shortTrend.createDiv("sws-execution-subheading");
    shortHeading.createEl("h4", { text: "近 7 日" });
    shortHeading.createSpan({ text: trendMetricLabel(selectedMetric), cls: "smart-homepage-muted" });
    const daysByDate = new Map(buildMetricTrend(allDays, selectedMetric, today).map(day => [day.date, day]));
    const rhythm = shortTrend.createDiv("sws-execution-rhythm");
    for (let index = 6; index >= 0; index--) {
      const date = formatDate(addDays(new Date(`${today}T12:00:00`), -index));
      const point = daysByDate.get(date);
      const value = point?.progress ?? null;
      const item = rhythm.createDiv(`sws-execution-rhythm-day${date === today ? " is-today" : ""}${value === null ? " is-missing" : value === 0 ? " is-zero" : ""}`);
      item.createSpan({ text: percent(value), cls: "sws-focus-week-value" });
      const stem = item.createDiv("sws-focus-week-bar");
      stem.style.setProperty("--sws-focus-day-ratio", `${value ?? 0}%`);
      stem.setAttr("role", "img");
      stem.setAttr("aria-label", `${date} · ${trendMetricLabel(selectedMetric)} · ${value === null ? "暂无记录" : percent(value)}`);
      item.createSpan({ text: date.slice(5), cls: "sws-focus-week-date" });
    }

    longTrend.empty();
    const longHeading = longTrend.createDiv("sws-execution-subheading sws-execution-long-heading");
    const longTitle = longHeading.createDiv();
    longTitle.createEl("h4", { text: range === "year" ? "本年趋势" : `近 ${range} 日趋势` });
    longTitle.createSpan({ text: trendMetricLabel(selectedMetric), cls: "smart-homepage-muted" });
    const rangeControls = longHeading.createDiv("sws-statistics-trend-ranges");
    ([["30", "30日"], ["90", "90日"], ["year", "本年"]] as Array<[StatisticsTrendRange, string]>).forEach(([value, label]) => {
      createButton(rangeControls, {
        text: label,
        className: range === value ? "is-active" : undefined,
        pressed: range === value,
        onClick: () => {
          if (range === value) return;
          // Changing the long-range window changes the backing Statistics slice.
          // Route through the plugin setter so 30/90/year each load their own
          // dataset instead of re-filtering whichever slice happened to render first.
          void plugin.setStatisticsTrendRange(value);
        }
      });
    });
    renderTrendChart(longTrend, buildMetricTrend(visible, selectedMetric, today), today, plugin, trendMetricLabel(selectedMetric));
    diagnosis.empty();
    const windows = splitExecutionWindows(allDays, visible.length || 1, today);
    renderExecutionComparison(diagnosis, executionComparison(windows.current, windows.previous));
  };
  renderTrendPanels();
}

function renderGapStatistics(parent: HTMLElement, summary: GapStatisticsSummary, range: StatisticsTrendRange): void {
  parent.empty();
  const head = parent.createDiv("sws-gap-statistics-head");
  const copy = head.createDiv();
  copy.createEl("h3", { text: "缺口观察" });
  copy.createDiv({ text: "只统计已经结束并留下 Gap 快照的日期。", cls: "smart-homepage-muted" });
  head.createSpan({ text: summary.sampleDays ? `${summary.sampleDays} 个有效日` : "暂无样本", cls: "sws-gap-statistics-sample" });
  const metrics = parent.createDiv("sws-gap-statistics-metrics");
  gapStatisticMetric(metrics, summary.fulfillment === null ? "—" : `${Math.round(summary.fulfillment)}%`, "兑现率", summary.commitmentTotal ? `${summary.completed}/${summary.commitmentTotal} 项完成` : "暂无承诺样本");
  gapStatisticMetric(metrics, summary.unresolvedRate === null ? "—" : `${Math.round(summary.unresolvedRate)}%`, "未回应率", summary.commitmentTotal ? `${summary.unresolved}/${summary.commitmentTotal} 项未回应` : "暂无承诺样本");
  gapStatisticMetric(metrics, `${summary.noProgressStreak} 日`, "连续无推进", summary.noProgressStreak ? "按最近存在推进预期的日期计算" : "最近没有连续无推进");
  parent.dataset.range = range;
}

function gapStatisticMetric(parent: HTMLElement, value: string, label: string, note: string): void {
  const metric = parent.createDiv("sws-gap-statistics-metric");
  metric.createEl("strong", { text: value });
  metric.createSpan({ text: label, cls: "sws-gap-statistics-label" });
  metric.createSpan({ text: note, cls: "sws-gap-statistics-note" });
}

function renderFocusStatistics(parent: HTMLElement, sessions: FocusSession[], mainline: FocusMainlineIdentity | null): void {
  const stats = buildFocusStatisticsSummary(sessions, formatDate(new Date()), mainline);
  const section = parent.createDiv("sws-focus-investment sws-focus-module-grid");
  const overview = section.createDiv("sws-focus-module sws-focus-overview");
  const headline = overview.createDiv("sws-focus-headline");
  focusSectionHeading(headline, "今日有效专注", "timer");
  headline.createEl("strong", { text: formatFocusDuration(stats.today.effectiveSeconds) });
  const summary = overview.createDiv("sws-focus-investment-summary");
  [
    [`${stats.today.pomodoroRounds}轮`, "今日轮次"],
    [`${stats.today.sessionCount}次`, "今日 Session"],
    [formatFocusDuration(stats.today.longestContinuousSeconds), "最长连续专注"],
    [formatFocusDuration(stats.week.effectiveSeconds), "本周有效专注"],
    [`${stats.week.pomodoroRounds}轮`, "本周轮次"]
  ].forEach(([value, label]) => summaryMetric(summary, value, label));

  const trend = section.createDiv("sws-focus-module sws-focus-week-trend");
  focusSectionHeading(trend, "近 7 日节奏", "chart-no-axes-column");
  renderFocusBars(trend, stats.last7Days, formatDate(new Date()));

  const distribution = section.createDiv("sws-focus-module sws-focus-project-distribution");
  focusSectionHeading(distribution, "本周投入去向", "folder");
  if (!stats.weekSources.length) {
    distribution.createDiv({ text: "本周暂无已保存专注。", cls: "smart-homepage-muted" });
  } else {
    stats.weekSources.slice(0, 8).forEach((item) => {
      const row = distribution.createDiv("sws-focus-project-row");
      const label = row.createDiv("sws-focus-project-label");
      setIcon(label.createSpan({ attr: { "aria-hidden": "true" } }), item.kind === "project" ? "folder" : item.kind === "todo" ? "list-todo" : "timer");
      label.createSpan({ text: item.label });
      label.createSpan({ text: focusSourceKindLabel(item.kind), cls: "smart-homepage-muted" });
      row.createEl("strong", { text: formatFocusDuration(item.effectiveSeconds) });
      const track = row.createDiv("sws-focus-source-track");
      track.createSpan().style.width = `${Math.round(item.effectiveSeconds / Math.max(1, stats.week.effectiveSeconds) * 100)}%`;
    });
  }

  const deep = section.createDiv("sws-focus-module sws-focus-deep-work");
  focusSectionHeading(deep, "深度工作诊断", "activity");
  const diagnosticGroups = deep.createDiv("sws-focus-diagnostic-groups");
  const depth = diagnosticGroups.createDiv("sws-focus-diagnostic-group");
  depth.createEl("h5", { text: "深度" });
  const depthSummary = depth.createDiv("sws-focus-investment-summary sws-focus-deep-summary");
  [
    [`${stats.deepWork.deep60Count}块`, "60min+ 深度块"],
    [`${stats.deepWork.deep90Count}块`, "90min+ 深度块"]
  ].forEach(([value, label]) => summaryMetric(depthSummary, value, label));
  const continuity = diagnosticGroups.createDiv("sws-focus-diagnostic-group");
  continuity.createEl("h5", { text: "连续性" });
  const continuitySummary = continuity.createDiv("sws-focus-investment-summary sws-focus-deep-summary");
  [
    [stats.deepWork.mainlineShare === null ? "—" : `${Math.round(stats.deepWork.mainlineShare * 100)}%`, "主线专注占比"],
    [`${stats.deepWork.themeSwitchCount}次`, "主题切换"],
    [formatFocusDuration(stats.deepWork.longestSameThemeSeconds), "最长同主题投入"]
  ].forEach(([value, label]) => summaryMetric(continuitySummary, value, label));
  if (stats.deepWork.longestSameThemeLabel) {
    continuity.createDiv({ text: `最长连续主题 · ${stats.deepWork.longestSameThemeLabel}`, cls: "smart-homepage-muted sws-focus-deep-caption" });
  }

  const timeline = section.createDiv("sws-focus-module sws-focus-today-timeline");
  focusSectionHeading(timeline, "今日 Focus 时间轴", "clock");
  const timelineItems = focusTimeline(sessions, formatDate(new Date()));
  renderFocusTimeline(timeline, timelineItems.slice(0, 5));
  if (timelineItems.length > 5) {
    const more = timeline.createEl("details", { cls: "sws-statistics-more-records" });
    more.createEl("summary", { text: `更早 ${timelineItems.length - 5} 次` });
    renderFocusTimeline(more, timelineItems.slice(5));
  }
}

function focusSourceKindLabel(kind: "project" | "todo" | "weekly-focus" | "free"): string {
  return kind === "project" ? "项目" : kind === "todo" ? "待办" : kind === "weekly-focus" ? "本周" : "自由";
}

function formatFocusDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return whole >= 3600 ? `${Math.floor(whole / 3600)}h ${Math.round((whole % 3600) / 60)}m` : `${Math.round(whole / 60)}m`;
}

function percent(value: number | null): string { return value === null ? "—" : `${Math.round(value)}%`; }

function renderExecutionComparison(section: HTMLElement, items: ReturnType<typeof executionComparison>): void {
  section.createEl("h3", { text: "关键因子" });
  const tracks = section.createDiv("sws-statistics-comparison-tracks");
  items.forEach((item) => {
    const row = tracks.createDiv("sws-statistics-comparison-track");
    row.createDiv({ text: item.label, cls: "sws-statistics-comparison-label" });
    const bars = row.createDiv("sws-statistics-comparison-bars");
    const current = bars.createDiv("is-current"); current.style.setProperty("--sws-comparison-value", `${item.current ?? 0}%`);
    if (item.previous !== null) {
      const previous = bars.createDiv("is-previous");
      previous.style.setProperty("--sws-comparison-value", `${item.previous}%`);
    }
    row.createDiv({ text: item.delta === null ? "无可比样本" : `${percent(item.current)} · ${item.delta >= 0 ? "+" : ""}${Math.round(item.delta)}%`, cls: `sws-statistics-comparison-value${item.delta !== null && item.delta < -5 ? " is-negative" : item.delta !== null && item.delta > 5 ? " is-positive" : ""}` });
  });
  const declines = items.filter((item) => item.delta !== null && item.delta < -5).sort((a, b) => a.delta! - b.delta!);
  const gains = items.filter((item) => item.delta !== null && item.delta > 5).sort((a, b) => b.delta! - a.delta!);
  const insight = [declines[0] ? `最大下降：${declines[0].label} ${Math.round(declines[0].delta!)}%。` : "没有超过 5% 的下降项。", gains[0] ? `积极变化：${gains[0].label} +${Math.round(gains[0].delta!)}%。` : "没有超过 5% 的积极变化。"].join(" ");
  section.createDiv({ text: insight, cls: "sws-statistics-diagnostic" });
}

type TrendMetric = "completion" | "important" | "projects" | "todos" | "habits" | "closure";
const trendMetricOptions: Array<[TrendMetric, string]> = [["completion", "综合"], ["important", "要事"], ["projects", "项目"], ["todos", "待办"], ["habits", "习惯"], ["closure", "收卷"]];
function trendMetricLabel(metric: TrendMetric): string { return trendMetricOptions.find(([key]) => key === metric)![1]; }
function buildMetricTrend(days: WeekDiaryDay[], metric: TrendMetric, today: string): MonthTrendPoint[] {
  if (metric === "completion") return buildMonthTrend(days, today);
  const ratio = (done: number, total: number): number | null => total > 0 ? (done / total) * 100 : null;
  return days.map((day) => {
    const progress = !hasRecordedHistory(day) || day.date > today ? null : metric === "important" ? ratio(day.importantCompletedCount, day.importantTotalCount) : metric === "projects" ? ratio(day.projectCompletedCount, day.projectTotalCount) : metric === "todos" ? ratio(day.todoCompletedCount, day.todoTotalCount) : metric === "habits" ? ratio(day.habitCompletedCount, day.habitTotalCount) : day.closed && (day.journalComplete ?? day.recordQualified) ? 100 : 0;
    return { ...day, progress, future: day.date > today } as MonthTrendPoint;
  });
}

function normalizeTrendRange(value: StatisticsTrendRange | undefined): StatisticsTrendRange {
  return value === "90" || value === "year" ? value : "30";
}

function selectTrendDays(days: WeekDiaryDay[], range: StatisticsTrendRange, today: string): WeekDiaryDay[] {
  const past = days.filter((day) => day.date <= today);
  if (range === "year") return past.filter((day) => day.date.slice(0, 4) === today.slice(0, 4));
  return past.slice(-Number(range));
}

function summaryMetric(parent: HTMLElement, value: string, label: string): void {
  const item = parent.createDiv("sws-statistics-summary-rail-item");
  item.createEl("strong", { text: value });
  item.createSpan({ text: label });
}

function renderTrendChart(parent: HTMLElement, points: MonthTrendPoint[], today: string, plugin: SmartHomepagePlugin, metricLabel = "综合"): void {
  const frame = parent.createDiv("sws-statistics-trend-chart");
  const doc = frame.ownerDocument;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  // Keep the logical frame close to the displayed 2.5:1 ratio. The CSS
  // constrains the physical width/height together, so wide panes do not
  // flatten the data vertically through non-uniform scaling.
  const viewWidth = 900;
  svg.setAttribute("viewBox", `0 0 ${viewWidth} ${TREND_VIEW_HEIGHT}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `每日${metricLabel}趋势`);
  svg.classList.add("sws-statistics-trend-svg");
  const plotLeft = 54;
  const plotRight = 846;
  const xFor = (index: number) => points.length <= 1 ? (plotLeft + plotRight) / 2 : plotLeft + index * ((plotRight - plotLeft) / (points.length - 1));
  [100, 50, 0].forEach((value) => {
    const line = doc.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", String(plotLeft)); line.setAttribute("x2", String(plotRight)); line.setAttribute("y1", String(trendPlotY(value))); line.setAttribute("y2", String(trendPlotY(value)));
    line.classList.add("sws-statistics-trend-gridline");
    if (value === 50) line.classList.add("is-mid");
    svg.appendChild(line);
    const label = doc.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", "4"); label.setAttribute("y", String(trendPlotY(value) + 4)); label.textContent = `${value}%`; label.classList.add("sws-statistics-trend-axis"); svg.appendChild(label);
  });
  const appendSegments = (values: Array<{ progress: number | null }>, className: string): void => {
    let segment: number[] = [];
    const flush = (): void => {
      if (!segment.length) return;
      const path = doc.createElementNS("http://www.w3.org/2000/svg", "polyline");
      path.setAttribute("points", segment.map((index) => `${xFor(index)},${trendPlotY(values[index].progress!)}`).join(" "));
      path.classList.add(className); svg.appendChild(path); segment = [];
    };
    values.forEach((point, index) => { if (point.progress === null) flush(); else segment.push(index); });
    flush();
  };
  const movingAverage = buildRollingAverage(points, 7);
  appendSegments(movingAverage, "sws-statistics-trend-average-line");
  points.forEach((point, index) => {
    if (point.progress === null) return;
    const average = movingAverage[index].progress;
    // Raw values are discrete observations: a quiet stem/dot communicates
    // magnitude without inventing a day-to-day connecting path.
    const stem = doc.createElementNS("http://www.w3.org/2000/svg", "line");
    stem.setAttribute("x1", String(xFor(index))); stem.setAttribute("x2", String(xFor(index)));
    stem.setAttribute("y1", String(trendPlotY(0))); stem.setAttribute("y2", String(trendPlotY(point.progress)));
    stem.classList.add("sws-statistics-trend-raw-stem"); svg.appendChild(stem);
    const hit = doc.createElementNS("http://www.w3.org/2000/svg", "circle");
    hit.setAttribute("cx", String(xFor(index))); hit.setAttribute("cy", String(trendPlotY(point.progress))); hit.setAttribute("r", "9"); hit.classList.add("sws-statistics-trend-raw-hit"); hit.setAttribute("tabindex", "0"); hit.setAttribute("role", "button");
    const tooltip = `${point.date}；${metricLabel} ${Math.round(point.progress)}%${average === null ? "" : `；7日均值 ${Math.round(average)}%`}`;
    hit.setAttribute("aria-label", tooltip);
    hit.addEventListener("click", () => void plugin.openCalendarDiary(point.date));
    hit.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void plugin.openCalendarDiary(point.date); } });
    svg.appendChild(hit);
    const marker = doc.createElementNS("http://www.w3.org/2000/svg", "circle");
    marker.setAttribute("cx", String(xFor(index))); marker.setAttribute("cy", String(trendPlotY(point.progress))); marker.setAttribute("r", point.date === today ? "4" : "2.5"); marker.classList.add("sws-statistics-trend-raw-marker");
    if (point.date === today) marker.classList.add("is-today");
    svg.appendChild(marker);
  });
  const dateTickIndices = trendDateTickIndices(points.length);
  dateTickIndices.forEach((index, tickIndex) => {
    const label = doc.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", String(xFor(index))); label.setAttribute("y", String(TREND_PLOT_TOP + TREND_PLOT_HEIGHT + 25));
    label.setAttribute("text-anchor", index === 0 ? "start" : index === points.length - 1 ? "end" : "middle");
    const [, month, day] = points[index].date.split("-"); label.textContent = `${Number(month)}/${Number(day)}`; label.classList.add("sws-statistics-trend-x-label");
    if (tickIndex > 0 && tickIndex < dateTickIndices.length - 1) label.classList.add("is-intermediate");
    if (tickIndex % 2 === 1) label.classList.add("is-secondary");
    svg.appendChild(label);
  });
  frame.appendChild(svg);
}

function renderGradeDistribution(parent: HTMLElement, points: MonthTrendPoint[]): void {
  const section = parent.createDiv("sws-statistics-grade-distribution");
  section.createEl("h3", { text: "评级分布" });
  const counts = new Map<string, number>([["S", 0], ["A", 0], ["B", 0], ["C", 0], ["D", 0]]);
  points.forEach((point) => {
    if (point.progress === null) return;
    const grade = gradeForScore(point.progress);
    const bucket = grade === "S" ? "S" : grade[0];
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  });
  const row = section.createDiv("sws-statistics-grade-distribution-row");
  counts.forEach((count, grade) => {
    const item = row.createSpan({ cls: "sws-statistics-grade-distribution-item grade-" + grade.toLowerCase() });
    item.createEl("strong", { text: grade });
    item.createSpan({ text: " " + count });
  });
}

function renderMonth(plugin: SmartHomepagePlugin, parent: HTMLElement, days: WeekDiaryDay[]): void {
  const today = formatDate(new Date());
  const toolbar = createToolbar(parent, { label: "月统计导航", className: "sws-statistics-period" });
  createButton(toolbar, { text: "‹", label: "上个月", onClick: () => plugin.shiftStatisticsMonth(-1) });
  toolbar.createEl("strong", { text: monthTitle(plugin.statisticsMonthAnchor) });
  createButton(toolbar, {
    text: "›",
    label: "下个月",
    disabled: plugin.statisticsMonthAnchor.slice(0, 7) >= today.slice(0, 7),
    onClick: () => plugin.shiftStatisticsMonth(1)
  });
  createButton(toolbar, { text: "回到本月", className: "sws-statistics-return-current", onClick: () => plugin.resetStatisticsMonth() });
  const recorded = eligibleRecordedDays(days, today);
  renderSummary(parent, recorded.length, average(recorded.map((day) => day.progress)), recorded.filter((day) => day.closed).length);
  const monthDays = days.filter((day) => day.date.slice(0, 7) === plugin.statisticsMonthAnchor.slice(0, 7));
  const trend = buildMonthTrend(monthDays, today);
  const defaultDay = monthDays.find((day) => day.date === today) ?? monthDays.filter((day) => day.date <= today && hasRecordedHistory(day)).at(-1) ?? monthDays[0] ?? null;
  let selectedDate = defaultDay?.date ?? "";
  const report = parent.createDiv("sws-statistics-month-report");
  const trendHost = report.createDiv("sws-statistics-trend-host");
  const mapHost = report.createDiv("sws-statistics-date-map-host");
  const detailHost = report.createDiv("sws-statistics-day-detail-host");
  const updateSelection = (date: string) => {
    selectedDate = date;
    trendHost.empty();
    mapHost.empty();
    detailHost.empty();
    renderMonthTrend(trendHost, trend, selectedDate, updateSelection);
    renderMonthDateMap(plugin, mapHost, monthDays, today, selectedDate, updateSelection);
    renderSelectedMonthDay(detailHost, monthDays.find((day) => day.date === selectedDate) ?? null, today, plugin);
  };
  updateSelection(selectedDate);
}

function renderMonthTrend(parent: HTMLElement, points: MonthTrendPoint[], selectedDate: string, selectDate: (date: string) => void): void {
  const section = parent.createDiv("sws-statistics-trend");
  const heading = section.createDiv("sws-statistics-section-heading");
    heading.createEl("h3", { text: "月度完成度走势" });
  heading.createSpan({ text: "缺失日保留为空段", cls: "smart-homepage-muted" });
  const frame = section.createDiv("sws-statistics-trend-chart");
  const doc = frame.ownerDocument;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 900 ${TREND_VIEW_HEIGHT}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "当月每日进度趋势");
  svg.classList.add("sws-statistics-trend-svg");
  const xFor = (index: number) => points.length <= 1 ? 450 : 54 + index * (792 / (points.length - 1));
  const yFor = (progress: number) => trendPlotY(progress);
  [100, 50, 0].forEach((value) => {
    const line = doc.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", "54"); line.setAttribute("x2", "846"); line.setAttribute("y1", String(yFor(value))); line.setAttribute("y2", String(yFor(value)));
    line.classList.add("sws-statistics-trend-gridline");
    svg.appendChild(line);
    const label = doc.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", "4"); label.setAttribute("y", String(yFor(value) + 4)); label.textContent = `${value}%`; label.classList.add("sws-statistics-trend-axis");
    svg.appendChild(label);
  });
  const movingAverage = buildRollingAverage(points, 7);
  let segment: number[] = [];
  const flush = () => {
    if (!segment.length) return;
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "polyline");
    path.setAttribute("points", segment.map((index) => `${xFor(index)},${yFor(movingAverage[index].progress!)}`).join(" "));
    path.classList.add("sws-statistics-trend-average-line");
    svg.appendChild(path);
    segment = [];
  };
  movingAverage.forEach((point, index) => { if (point.progress === null) flush(); else segment.push(index); });
  flush();
  points.forEach((point, index) => {
    const x = xFor(index);
    if (point.progress === null) {
      return;
    }
    const stem = doc.createElementNS("http://www.w3.org/2000/svg", "line");
    stem.setAttribute("x1", String(x)); stem.setAttribute("x2", String(x)); stem.setAttribute("y1", String(yFor(0))); stem.setAttribute("y2", String(yFor(point.progress)));
    stem.classList.add("sws-statistics-trend-raw-stem"); svg.appendChild(stem);
    const pointEl = doc.createElementNS("http://www.w3.org/2000/svg", "circle");
    pointEl.setAttribute("cx", String(x)); pointEl.setAttribute("cy", String(yFor(point.progress))); pointEl.setAttribute("r", point.date === selectedDate ? "5" : "3.5");
    pointEl.setAttribute("tabindex", "0"); pointEl.setAttribute("role", "button"); pointEl.setAttribute("aria-label", `${point.date}；进度 ${Math.round(point.progress)}%${point.closed ? "；已收卷" : ""}`);
    pointEl.classList.add("sws-statistics-trend-point");
    if (point.date === selectedDate) pointEl.classList.add("is-selected");
    if (point.date === formatDate(new Date())) pointEl.classList.add("is-today");
    if (point.closed) pointEl.classList.add("is-closed");
    pointEl.addEventListener("click", () => selectDate(point.date));
    pointEl.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectDate(point.date); } });
    svg.appendChild(pointEl);
  });
  frame.appendChild(svg);
  const labels = section.createDiv("sws-statistics-trend-labels");
  trendDateTickIndices(points.length).forEach((index) => {
    const point = points[index];
    labels.createSpan({ text: `${Number(point.date.slice(5, 7))}/${Number(point.date.slice(8))}`, cls: point.date === selectedDate ? "is-selected" : "" });
  });
}

function renderMonthDateMap(plugin: SmartHomepagePlugin, parent: HTMLElement, days: WeekDiaryDay[], today: string, selectedDate: string, selectDate: (date: string) => void): void {
  const section = parent.createDiv("sws-statistics-date-map");
  section.createEl("h3", { text: "日期定位" });
  const grid = section.createDiv("sws-statistics-date-map-grid");
  ["一", "二", "三", "四", "五", "六", "日"].forEach((weekday) => grid.createDiv({ text: weekday, cls: "sws-statistics-date-map-weekday" }));
  for (let index = 0; index < mondayFirstMonthLeading(plugin.statisticsMonthAnchor); index++) grid.createDiv("sws-statistics-date-map-blank");
  days.forEach((day) => {
    const future = day.date > today;
    const progress = hasRecordedHistory(day) && !future ? Math.max(0, Math.min(100, day.progress)) : 0;
    const classes = ["sws-statistics-date-map-day", day.date === selectedDate ? "is-selected" : "", day.date === today ? "is-today" : "", !hasRecordedHistory(day) ? "is-missing" : "", future ? "is-future" : "", day.closed ? "is-closed" : ""].filter(Boolean).join(" ");
    const button = grid.createEl("button", { cls: classes, attr: { type: "button", "data-date": day.date, "aria-label": `${day.date}；${future ? "未来日期" : !hasRecordedHistory(day) ? "无日记数据" : `进度 ${Math.round(day.progress)}%`}` } });
    button.style.setProperty("--sws-day-progress", `${progress}%`);
    button.createSpan({ text: String(Number(day.date.slice(8))), cls: "sws-statistics-date-map-number" });
    button.addEventListener("click", () => selectDate(day.date));
  });
}

function renderSelectedMonthDay(parent: HTMLElement, day: WeekDiaryDay | null, today: string, plugin: SmartHomepagePlugin): void {
  const section = parent.createDiv("sws-statistics-day-detail");
  section.createEl("h3", { text: "所选日期" });
  if (!day) { section.createDiv({ text: "本月暂无日期数据。", cls: "smart-homepage-empty" }); return; }
  const future = day.date > today;
  const meta = section.createDiv("sws-statistics-day-detail-meta");
  meta.createEl("strong", { text: `${Number(day.date.slice(5, 7))}月${Number(day.date.slice(8, 10))}日` });
  meta.createSpan({ text: future ? "未来日期" : hasRecordedHistory(day) ? `${Math.round(day.progress)}% · ${gradeLabel(gradeForScore(day.progress))}` : "无日记数据" });
  if (!future && hasRecordedHistory(day)) meta.createSpan({ text: day.closed ? "已收卷" : "未收卷", cls: day.closed ? "is-closed" : "" });
  const record = literalRecordText(day);
  section.createDiv({ text: record || "暂无实录。", cls: record ? "sws-statistics-day-detail-record" : "sws-statistics-day-detail-empty" });
  if (!day.exists && day.hasFrozenHistory) section.createDiv({ text: "日记源暂不可用，显示已保存的收卷记录。", cls: "smart-homepage-muted" });
  if (day.exists && day.file) createButton(section, { text: "打开日记", onClick: () => plugin.openCalendarDiary(day.date) });
}

function renderYear(plugin: SmartHomepagePlugin, parent: HTMLElement, days: WeekDiaryDay[]): void {
  const today = formatDate(new Date());
  const toolbar = createToolbar(parent, { label: "年统计导航", className: "sws-statistics-period" });
  createButton(toolbar, { text: "‹", label: "上一年", onClick: () => plugin.shiftStatisticsHabitYear(-1) });
  toolbar.createEl("strong", { text: `${plugin.statisticsHabitYear} 年` });
  createButton(toolbar, {
    text: "›",
    label: "下一年",
    disabled: plugin.statisticsHabitYear >= new Date().getFullYear(),
    onClick: () => plugin.shiftStatisticsHabitYear(1)
  });
  const visible = days.filter((day) => Number(day.date.slice(0, 4)) === plugin.statisticsHabitYear);
  const recorded = eligibleRecordedDays(visible, today);
  renderSummary(parent, recorded.length, average(recorded.map((day) => day.progress)), recorded.filter((day) => day.closed).length);
  const heatmap = parent.createDiv("sws-statistics-year-heatmap");
  visible.forEach((day) => {
    const future = day.date > today;
    const tooltip = yearTooltipLines(day, future);
    const cell = heatmap.createEl("button", { cls: `sws-statistics-year-day level-${yearHeatmapLevel(day, today)}${hasRecordedHistory(day) ? " has-data" : " is-empty"}${future ? " is-future" : ""}${day.date === today ? " is-today" : ""}`, attr: { type: "button", title: tooltip.join("\n"), "aria-label": tooltip.join("；") } });
    cell.disabled = future;
    if (!future) cell.addEventListener("click", () => void plugin.openFile(`${plugin.settings.diaryFolder}/${day.date}.md`));
  });
}

function renderHabits(plugin: SmartHomepagePlugin, parent: HTMLElement, data: Required<Pick<StatisticsData, "habits" | "habitExecutions">>): void {
  const habits = data.habits.filter((habit) => habit.definition.status === "active");
  if (!habits.length) { parent.createDiv({ text: "尚未建立习惯。", cls: "smart-homepage-empty" }); return; }
  const grid = parent.createDiv("sws-statistics-habit-grid");
  habits.forEach((habit) => {
    const card = grid.createEl("article", { cls: "sws-statistics-habit-card" });
    const head = card.createDiv("sws-statistics-habit-head");
    head.createEl("strong", { text: habit.definition.currentName });
    const executions = data.habitExecutions.filter((item) => item.taskId === habit.definition.taskId);
    head.createSpan({ text: `连续 ${calculateHabitStreak(habit.definition, executions)} ${habitStreakUnit(habit.definition)} · 最佳 ${calculateBestHabitStreak(habit.definition, executions)}`, cls: "smart-homepage-muted" });
    const strip = card.createDiv("sws-statistics-habit-strip");
    Array.from({ length: 35 }, (_, index) => addDays(new Date(), index - 34)).forEach((date) => {
      const dateOnly = formatDate(date);
      const status = habitDayStatus(habit.definition, dateOnly, data.habitExecutions);
      strip.createDiv({ cls: `sws-statistics-habit-day is-${status}`, attr: { title: habitTooltipLines(dateOnly, habit.definition.currentName, status).join("\n") } });
    });
  });
}

function renderSummary(parent: HTMLElement, diaryDays: number, progress: number | null, closedDays: number): void {
  const summary = parent.createDiv("sws-statistics-summary");
  summaryValue(summary, "日记天数", String(diaryDays));
  summaryValue(summary, "平均完成度", progress === null ? "—" : `${Math.round(progress)}%`);
  summaryValue(summary, "收卷天数", String(closedDays));
}

function summaryValue(parent: HTMLElement, label: string, value: string): void {
  const item = parent.createDiv("sws-statistics-summary-item");
  item.createSpan({ text: label, cls: "smart-homepage-muted" });
  item.createEl("strong", { text: value });
}

function average(values: number[]): number | null { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
function monthTitle(value: string): string { const [year, month] = value.slice(0, 7).split("-"); return `${year} 年 ${Number(month)} 月`; }
export function disposeStatisticsTooltips(root: Element): void {
  const owners = [root, ...Array.from(root.querySelectorAll("[data-statistics-tooltip-owner]"))];
  owners.forEach((owner) => { statisticsTooltipControllers.get(owner)?.dispose(); statisticsTooltipControllers.delete(owner); });
}
