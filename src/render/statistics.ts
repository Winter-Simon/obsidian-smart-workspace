import { createDetachedSvg } from "../ui/create-detached-el";
import { setIcon } from "obsidian";
import { focusTimeline } from "../focus/report";
import { focusSectionHeading, renderFocusBars, renderFocusTimeline } from "./focus-report";
import type SmartHomepagePlugin from "../main";
import type { StatisticsTab, StatisticsTrendRange } from "../main";
import type { WeekDiaryDay } from "../data/diary";
import type { HabitDashboardItem, HabitExecution } from "../data/habits";
import { calculateBestHabitStreak, calculateHabitStreak, habitDayStatus, habitStreakUnit } from "../data/habits";
import { buildMonthTrend, buildRollingAverage, eligibleRecordedDays, hasRecordedHistory, executionComparison, gapStatisticsSummary, habitTooltipLines, splitExecutionWindows, trendDateTickIndices, trendPlotY, TREND_PLOT_HEIGHT, TREND_PLOT_TOP, TREND_VIEW_HEIGHT, yearHeatmapLevel, yearTooltipLines, type GapStatisticsSummary, type MonthTrendPoint } from "../data/statistics";
import { addDays, formatDate } from "../utils/date";
import { StatisticsTooltipController } from "./statistics-tooltip";
import type { WeeklyPlan } from "../data/weekly-focus";
import type { FocusSession } from "../focus/types";
import { buildFocusStatisticsSummary, type FocusMainlineIdentity } from "../focus/statistics";
import { createButton, createToolbar, createWorkspaceHeader, createWorkspaceTabs } from "../ui/primitives";
import { uiLanguage } from "../i18n/language";
import { t } from "../i18n/messages";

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
    title: t("stats.title"),
    description: t("stats.description"),
    className: "sws-statistics-heading"
  });
  const titleLine = heading.copy.createDiv("sws-editorial-title-line");
  heading.copy.insertBefore(titleLine, heading.title);
  titleLine.appendChild(heading.title);
  if (plugin.statisticsTab === "month") plugin.statisticsTab = "trend";
  if (!(["trend", "focus", "year", "habits"] as StatisticsTab[]).includes(plugin.statisticsTab)) plugin.statisticsTab = "trend";
  const tabs = createWorkspaceTabs(shell, {
    label: t("stats.tabs"),
    className: "sws-statistics-tabs sws-editorial-tabs",
    active: plugin.statisticsTab,
    items: [
      { id: "trend", label: t("stats.execution") },
      { id: "focus", label: t("stats.focus") },
      { id: "year", label: t("stats.year") },
      { id: "habits", label: t("stats.habitsArchive") }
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
  loading.setText(t("stats.loading"));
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
  titleCopy.createEl("h3", { text: t("stats.executionTrend") });
  titleCopy.createDiv({ text: t("stats.executionDescription"), cls: "smart-homepage-muted" });
  const selector = trendHeader.createDiv("sws-statistics-metric-selector");
  const trendGrid = trends.createDiv("sws-execution-trend-grid");
  const shortTrend = trendGrid.createDiv("sws-execution-trend-short");
  const longTrend = trendGrid.createDiv("sws-execution-trend-long");
  const diagnosis = report.createDiv("sws-statistics-module sws-statistics-execution-comparison sws-execution-diagnostic-strip");

  const renderTrendPanels = () => {
    const visible = selectTrendDays(allDays, range, today);
    renderGapStatistics(gapPanel, gapStatisticsSummary(visible, today), range);
    selector.empty();
    trendMetricOptions.forEach(([metric]) => {
      const label = trendMetricLabel(metric);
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
    shortHeading.createEl("h4", { text: t("stats.last7Days") });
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
      stem.setAttr("aria-label", `${date} · ${trendMetricLabel(selectedMetric)} · ${value === null ? t("stats.noRecord") : percent(value)}`);
      item.createSpan({ text: date.slice(5), cls: "sws-focus-week-date" });
    }

    longTrend.empty();
    const longHeading = longTrend.createDiv("sws-execution-subheading sws-execution-long-heading");
    const longTitle = longHeading.createDiv();
    longTitle.createEl("h4", { text: range === "year" ? t("stats.thisYearTrend") : t("stats.recentDaysTrend", { count: range }) });
    longTitle.createSpan({ text: trendMetricLabel(selectedMetric), cls: "smart-homepage-muted" });
    const rangeControls = longHeading.createDiv("sws-statistics-trend-ranges");
    ([["30", t("stats.days30")], ["90", t("stats.days90")], ["year", t("stats.year")]] as Array<[StatisticsTrendRange, string]>).forEach(([value, label]) => {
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
  copy.createEl("h3", { text: t("stats.gapReview") });
  copy.createDiv({ text: t("stats.gapDescription"), cls: "smart-homepage-muted" });
  head.createSpan({ text: summary.sampleDays ? t("stats.validDays", { count: summary.sampleDays }) : t("stats.noSamples"), cls: "sws-gap-statistics-sample" });
  const metrics = parent.createDiv("sws-gap-statistics-metrics");
  gapStatisticMetric(metrics, summary.fulfillment === null ? "—" : `${Math.round(summary.fulfillment)}%`, t("stats.fulfillment"), summary.commitmentTotal ? t("stats.completedCommitments", { completed: summary.completed, total: summary.commitmentTotal }) : t("stats.noCommitmentSamples"));
  gapStatisticMetric(metrics, summary.unresolvedRate === null ? "—" : `${Math.round(summary.unresolvedRate)}%`, t("stats.unresolvedRate"), summary.commitmentTotal ? t("stats.unresolvedCommitments", { count: summary.unresolved, total: summary.commitmentTotal }) : t("stats.noCommitmentSamples"));
  gapStatisticMetric(metrics, t("stats.days", { count: summary.noProgressStreak }), t("stats.noProgressStreak"), summary.noProgressStreak ? t("stats.noProgressBasis") : t("stats.noProgressNone"));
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
  focusSectionHeading(headline, t("stats.todayFocus"), "timer");
  headline.createEl("strong", { text: formatFocusDuration(stats.today.effectiveSeconds) });
  const summary = overview.createDiv("sws-focus-investment-summary");
  [
    [t("stats.rounds", { count: stats.today.pomodoroRounds }), t("stats.todayRounds")],
    [t("stats.sessions", { count: stats.today.sessionCount }), t("stats.todaySessions")],
    [formatFocusDuration(stats.today.longestContinuousSeconds), t("stats.longestFocus")],
    [formatFocusDuration(stats.week.effectiveSeconds), t("stats.weekFocus")],
    [t("stats.rounds", { count: stats.week.pomodoroRounds }), t("stats.weekRounds")]
  ].forEach(([value, label]) => summaryMetric(summary, value, label));

  const trend = section.createDiv("sws-focus-module sws-focus-week-trend");
  focusSectionHeading(trend, t("stats.focusRhythm"), "chart-no-axes-column");
  renderFocusBars(trend, stats.last7Days, formatDate(new Date()));

  const distribution = section.createDiv("sws-focus-module sws-focus-project-distribution");
  focusSectionHeading(distribution, t("stats.focusDistribution"), "folder");
  if (!stats.weekSources.length) {
    distribution.createDiv({ text: t("stats.noFocusThisWeek"), cls: "smart-homepage-muted" });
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
  focusSectionHeading(deep, t("stats.deepWork"), "activity");
  const diagnosticGroups = deep.createDiv("sws-focus-diagnostic-groups");
  const depth = diagnosticGroups.createDiv("sws-focus-diagnostic-group");
  depth.createEl("h5", { text: t("stats.depth") });
  const depthSummary = depth.createDiv("sws-focus-investment-summary sws-focus-deep-summary");
  [
    [t("stats.blocks", { count: stats.deepWork.deep60Count }), t("stats.deep60")],
    [t("stats.blocks", { count: stats.deepWork.deep90Count }), t("stats.deep90")]
  ].forEach(([value, label]) => summaryMetric(depthSummary, value, label));
  const continuity = diagnosticGroups.createDiv("sws-focus-diagnostic-group");
  continuity.createEl("h5", { text: t("stats.continuity") });
  const continuitySummary = continuity.createDiv("sws-focus-investment-summary sws-focus-deep-summary");
  [
    [stats.deepWork.mainlineShare === null ? "—" : `${Math.round(stats.deepWork.mainlineShare * 100)}%`, t("stats.mainlineShare")],
    [t("stats.switches", { count: stats.deepWork.themeSwitchCount }), t("stats.themeSwitches")],
    [formatFocusDuration(stats.deepWork.longestSameThemeSeconds), t("stats.longestTheme")]
  ].forEach(([value, label]) => summaryMetric(continuitySummary, value, label));
  if (stats.deepWork.longestSameThemeLabel) {
    continuity.createDiv({ text: t("stats.longestThemeLabel", { theme: stats.deepWork.longestSameThemeLabel }), cls: "smart-homepage-muted sws-focus-deep-caption" });
  }

  const timeline = section.createDiv("sws-focus-module sws-focus-today-timeline");
  focusSectionHeading(timeline, t("stats.todayTimeline"), "clock");
  const timelineItems = focusTimeline(sessions, formatDate(new Date()));
  renderFocusTimeline(timeline, timelineItems.slice(0, 5));
  if (timelineItems.length > 5) {
    const more = timeline.createEl("details", { cls: "sws-statistics-more-records" });
    more.createEl("summary", { text: t("stats.earlierSessions", { count: timelineItems.length - 5 }) });
    renderFocusTimeline(more, timelineItems.slice(5));
  }
}

function focusSourceKindLabel(kind: "project" | "todo" | "weekly-focus" | "free"): string {
  return t(kind === "project" ? "stats.project" : kind === "todo" ? "stats.task" : kind === "weekly-focus" ? "stats.thisWeek" : "stats.freeFocus");
}

function formatFocusDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return whole >= 3600 ? `${Math.floor(whole / 3600)}h ${Math.round((whole % 3600) / 60)}m` : `${Math.round(whole / 60)}m`;
}

function percent(value: number | null): string { return value === null ? "—" : `${Math.round(value)}%`; }

function renderExecutionComparison(section: HTMLElement, items: ReturnType<typeof executionComparison>): void {
  section.createEl("h3", { text: t("stats.keyFactors") });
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
    row.createDiv({ text: item.delta === null ? t("stats.noComparableSample") : `${percent(item.current)} · ${item.delta >= 0 ? "+" : ""}${Math.round(item.delta)}%`, cls: `sws-statistics-comparison-value${item.delta !== null && item.delta < -5 ? " is-negative" : item.delta !== null && item.delta > 5 ? " is-positive" : ""}` });
  });
  const declines = items.filter((item) => item.delta !== null && item.delta < -5).sort((a, b) => a.delta! - b.delta!);
  const gains = items.filter((item) => item.delta !== null && item.delta > 5).sort((a, b) => b.delta! - a.delta!);
  const insight = [declines[0] ? t("stats.largestDecline", { label: declines[0].label, percent: Math.round(declines[0].delta!) }) : t("stats.noLargeDecline"), gains[0] ? t("stats.positiveChange", { label: gains[0].label, percent: Math.round(gains[0].delta!) }) : t("stats.noLargeGain")].join(" ");
  section.createDiv({ text: insight, cls: "sws-statistics-diagnostic" });
}

type TrendMetric = "completion" | "important" | "projects" | "todos" | "habits" | "closure";
const trendMetricOptions: Array<[TrendMetric, string]> = [["completion", t("stats.metricOverall")], ["important", t("stats.metricImportant")], ["projects", t("stats.metricProjects")], ["todos", t("stats.metricTasks")], ["habits", t("stats.metricHabits")], ["closure", t("stats.metricClosure")]];
function trendMetricLabel(metric: TrendMetric): string { return t((({completion:"stats.metricOverall",important:"stats.metricImportant",projects:"stats.metricProjects",todos:"stats.metricTasks",habits:"stats.metricHabits",closure:"stats.metricClosure"}) as const)[metric]); }
function buildMetricTrend(days: WeekDiaryDay[], metric: TrendMetric, today: string): MonthTrendPoint[] {
  if (metric === "completion") return buildMonthTrend(days, today);
  const ratio = (done: number, total: number): number | null => total > 0 ? (done / total) * 100 : null;
  return days.map((day) => {
    const progress = !hasRecordedHistory(day) || day.date > today ? null : metric === "important" ? ratio(day.importantCompletedCount, day.importantTotalCount) : metric === "projects" ? ratio(day.projectCompletedCount, day.projectTotalCount) : metric === "todos" ? ratio(day.todoCompletedCount, day.todoTotalCount) : metric === "habits" ? ratio(day.habitCompletedCount, day.habitTotalCount) : day.closed && (day.journalComplete ?? day.recordQualified) ? 100 : 0;
    return { ...day, progress, future: day.date > today };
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
  const svg = createDetachedSvg(doc, "svg");
  // Keep the logical frame close to the displayed 2.5:1 ratio. The CSS
  // constrains the physical width/height together, so wide panes do not
  // flatten the data vertically through non-uniform scaling.
  const viewWidth = 900;
  svg.setAttribute("viewBox", `0 0 ${viewWidth} ${TREND_VIEW_HEIGHT}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t("stats.dailyTrend", { metric: metricLabel }));
  svg.classList.add("sws-statistics-trend-svg");
  const plotLeft = 54;
  const plotRight = 846;
  const xFor = (index: number) => points.length <= 1 ? (plotLeft + plotRight) / 2 : plotLeft + index * ((plotRight - plotLeft) / (points.length - 1));
  [100, 50, 0].forEach((value) => {
    const line = createDetachedSvg(doc, "line");
    line.setAttribute("x1", String(plotLeft)); line.setAttribute("x2", String(plotRight)); line.setAttribute("y1", String(trendPlotY(value))); line.setAttribute("y2", String(trendPlotY(value)));
    line.classList.add("sws-statistics-trend-gridline");
    if (value === 50) line.classList.add("is-mid");
    svg.appendChild(line);
    const label = createDetachedSvg(doc, "text");
    label.setAttribute("x", "4"); label.setAttribute("y", String(trendPlotY(value) + 4)); label.textContent = `${value}%`; label.classList.add("sws-statistics-trend-axis"); svg.appendChild(label);
  });
  const appendSegments = (values: Array<{ progress: number | null }>, className: string): void => {
    let segment: number[] = [];
    const flush = (): void => {
      if (!segment.length) return;
      const path = createDetachedSvg(doc, "polyline");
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
    const stem = createDetachedSvg(doc, "line");
    stem.setAttribute("x1", String(xFor(index))); stem.setAttribute("x2", String(xFor(index)));
    stem.setAttribute("y1", String(trendPlotY(0))); stem.setAttribute("y2", String(trendPlotY(point.progress)));
    stem.classList.add("sws-statistics-trend-raw-stem"); svg.appendChild(stem);
    const hit = createDetachedSvg(doc, "circle");
    hit.setAttribute("cx", String(xFor(index))); hit.setAttribute("cy", String(trendPlotY(point.progress))); hit.setAttribute("r", "9"); hit.classList.add("sws-statistics-trend-raw-hit"); hit.setAttribute("tabindex", "0"); hit.setAttribute("role", "button");
    const tooltip = t("stats.chartPoint", { date: point.date, metric: metricLabel, value: Math.round(point.progress), average: average === null ? "" : t("stats.chartAverage", { average: Math.round(average) }) });
    hit.setAttribute("aria-label", tooltip);
    hit.addEventListener("click", () => void plugin.openCalendarDiary(point.date));
    hit.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void plugin.openCalendarDiary(point.date); } });
    svg.appendChild(hit);
    const marker = createDetachedSvg(doc, "circle");
    marker.setAttribute("cx", String(xFor(index))); marker.setAttribute("cy", String(trendPlotY(point.progress))); marker.setAttribute("r", point.date === today ? "4" : "2.5"); marker.classList.add("sws-statistics-trend-raw-marker");
    if (point.date === today) marker.classList.add("is-today");
    svg.appendChild(marker);
  });
  const dateTickIndices = trendDateTickIndices(points.length);
  dateTickIndices.forEach((index, tickIndex) => {
    const label = createDetachedSvg(doc, "text");
    label.setAttribute("x", String(xFor(index))); label.setAttribute("y", String(TREND_PLOT_TOP + TREND_PLOT_HEIGHT + 25));
    label.setAttribute("text-anchor", index === 0 ? "start" : index === points.length - 1 ? "end" : "middle");
    const date = new Date(points[index].date + "T12:00:00");
    label.textContent = new Intl.DateTimeFormat(uiLanguage(), { month: "numeric", day: "numeric" }).format(date); label.classList.add("sws-statistics-trend-x-label");
    if (tickIndex > 0 && tickIndex < dateTickIndices.length - 1) label.classList.add("is-intermediate");
    if (tickIndex % 2 === 1) label.classList.add("is-secondary");
    svg.appendChild(label);
  });
  frame.appendChild(svg);
}






function renderYear(plugin: SmartHomepagePlugin, parent: HTMLElement, days: WeekDiaryDay[]): void {
  const today = formatDate(new Date());
  const toolbar = createToolbar(parent, { label: t("stats.yearNavigation"), className: "sws-statistics-period" });
  createButton(toolbar, { text: "‹", label: t("stats.previousYear"), onClick: () => plugin.shiftStatisticsHabitYear(-1) });
  toolbar.createEl("strong", { text: String(plugin.statisticsHabitYear) });
  createButton(toolbar, {
    text: "›",
    label: t("stats.nextYear"),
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
  if (!habits.length) { parent.createDiv({ text: t("stats.noHabits"), cls: "smart-homepage-empty" }); return; }
  const grid = parent.createDiv("sws-statistics-habit-grid");
  habits.forEach((habit) => {
    const card = grid.createEl("article", { cls: "sws-statistics-habit-card" });
    const head = card.createDiv("sws-statistics-habit-head");
    head.createEl("strong", { text: habit.definition.currentName });
    const executions = data.habitExecutions.filter((item) => item.taskId === habit.definition.taskId);
    head.createSpan({ text: t("stats.habitStreak", { current: calculateHabitStreak(habit.definition, executions), unit: t(habitStreakUnit(habit.definition) === "日" ? "stats.dayUnit" : "stats.occurrenceUnit"), best: calculateBestHabitStreak(habit.definition, executions) }), cls: "smart-homepage-muted" });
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
  summaryValue(summary, t("stats.journalDays"), String(diaryDays));
  summaryValue(summary, t("stats.averageCompletion"), progress === null ? "—" : `${Math.round(progress)}%`);
  summaryValue(summary, t("stats.closedDays"), String(closedDays));
}

function summaryValue(parent: HTMLElement, label: string, value: string): void {
  const item = parent.createDiv("sws-statistics-summary-item");
  item.createSpan({ text: label, cls: "smart-homepage-muted" });
  item.createEl("strong", { text: value });
}

function average(values: number[]): number | null { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
export function disposeStatisticsTooltips(root: Element): void {
  const owners = [root, ...Array.from(root.querySelectorAll("[data-statistics-tooltip-owner]"))];
  owners.forEach((owner) => { statisticsTooltipControllers.get(owner)?.dispose(); statisticsTooltipControllers.delete(owner); });
}
