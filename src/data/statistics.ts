import type { WeekDiaryDay } from "./diary";
import { addDateOnlyDays, formatDate, startOfDateOnlyWeek, todayDateOnly } from "../utils/date";
import { isHabitDueOn, type HabitDayStatus, type HabitDefinition, type HabitExecution } from "./habits";
import type { WeeklyPlan } from "./weekly-focus";
import { t } from "../i18n/messages";

export interface ExecutionRatio { key: string; label: string; current: number | null; previous: number | null; delta: number | null; }
export interface ExecutionSummary {
  meanCompletion: number | null;
  sampleDays: number;
  selectedDays: number;
  important: number | null;
  projects: number | null;
}
export interface WeeklyCommitmentSummary { done: number; carried: number; dropped: number; active: number; currentDone: number; fulfillment: number | null; carryProjects: Array<{ projectId: string; count: number }>; weeks: Array<{ weekStart: string; done: number; carried: number; dropped: number; active: number }>; }
export interface GapStatisticsSummary {
  sampleDays: number;
  commitmentTotal: number;
  completed: number;
  unresolved: number;
  fulfillment: number | null;
  unresolvedRate: number | null;
  noProgressStreak: number;
}

export function eligibleRecordedDays(days: WeekDiaryDay[], today = formatDate(new Date())): WeekDiaryDay[] {
  return days.filter((day) => hasRecordedHistory(day) && day.date <= today && day.dayState !== "leave");
}

export function hasRecordedHistory(day: Pick<WeekDiaryDay, 'exists' | 'hasFrozenHistory'>): boolean {
  return day.exists || day.hasFrozenHistory === true;
}

function aggregateRatio(days: WeekDiaryDay[], completed: (day: WeekDiaryDay) => number, total: (day: WeekDiaryDay) => number): number | null {
  const eligible = days.filter((day) => day.dayState !== "leave");
  const denominator = eligible.reduce((sum, day) => sum + Math.max(0, total(day) || 0), 0);
  if (!denominator) return null;
  const numerator = eligible.reduce((sum, day) => sum + Math.max(0, completed(day) || 0), 0);
  return (numerator / denominator) * 100;
}

export function executionSummary(days: WeekDiaryDay[], today = formatDate(new Date())): ExecutionSummary {
  const eligible = eligibleRecordedDays(days, today);
  const values = eligible.map((day) => day.progress).filter(Number.isFinite);
  return {
    meanCompletion: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    sampleDays: eligible.length,
    selectedDays: days.filter((day) => day.date <= today).length,
    important: aggregateRatio(eligible, (day) => day.importantCompletedCount, (day) => day.importantTotalCount),
    projects: aggregateRatio(eligible, (day) => day.projectCompletedCount, (day) => day.projectTotalCount)
  };
}

export function executionComparison(current: WeekDiaryDay[], previous: WeekDiaryDay[]): ExecutionRatio[] {
  const metrics: Array<[string, string, (day: WeekDiaryDay) => number, (day: WeekDiaryDay) => number]> = [
    ["important", t("stats.factor.important"), (day) => day.importantCompletedCount, (day) => day.importantTotalCount],
    ["projects", t("stats.factor.projects"), (day) => day.projectCompletedCount, (day) => day.projectTotalCount],
    ["todos", t("stats.factor.tasks"), (day) => day.todoCompletedCount, (day) => day.todoTotalCount],
    ["habits", t("stats.factor.habits"), (day) => day.habitCompletedCount, (day) => day.habitTotalCount],
    ["record-close", t("stats.factor.recordClose"), (day) => day.closed && (day.journalComplete ?? day.recordQualified) ? 1 : 0, (day) => hasRecordedHistory(day) ? 1 : 0]
  ];
  return metrics.map(([key, label, complete, total]) => {
    const now = aggregateRatio(current, complete, total);
    const before = aggregateRatio(previous, complete, total);
    return { key, label, current: now, previous: before, delta: now === null || before === null ? null : now - before };
  });
}

export function executionDriver(comparison: ExecutionRatio[], threshold = 5): ExecutionRatio | null {
  const meaningful = comparison.filter((item) => item.delta !== null && Math.abs(item.delta) >= threshold);
  if (!meaningful.length) return null;
  return meaningful.sort((left, right) => Math.abs(right.delta!) - Math.abs(left.delta!))[0];
}

export function splitExecutionWindows(days: WeekDiaryDay[], windowSize: number, today = formatDate(new Date())): { current: WeekDiaryDay[]; previous: WeekDiaryDay[] } {
  const past = days.filter((day) => day.date <= today).sort((left, right) => left.date.localeCompare(right.date));
  const size = Math.max(1, windowSize);
  return { current: past.slice(-size), previous: past.slice(-(size * 2), -size) };
}

export function gapStatisticsSummary(days: WeekDiaryDay[], today = formatDate(new Date())): GapStatisticsSummary {
  const observed = days
    .filter((day) => day.date < today && day.dayState !== "leave" && day.gapSnapshot)
    .sort((left, right) => left.date.localeCompare(right.date));
  const commitmentTotal = observed.reduce((sum, day) => sum + (day.gapSnapshot?.commitments.total ?? 0), 0);
  const completed = observed.reduce((sum, day) => sum + (day.gapSnapshot?.commitments.completed ?? 0), 0);
  const unresolved = observed.reduce((sum, day) => sum + (day.gapSnapshot?.commitments.unresolved ?? 0), 0);
  let noProgressStreak = 0;
  for (const day of observed.slice().reverse()) {
    const gap = day.gapSnapshot!;
    if (gap.dayState === "no-commitment") continue;
    if (gap.dayState === "no-progress") { noProgressStreak++; continue; }
    break;
  }
  return {
    sampleDays: observed.length,
    commitmentTotal,
    completed,
    unresolved,
    fulfillment: commitmentTotal > 0 ? (completed / commitmentTotal) * 100 : null,
    unresolvedRate: commitmentTotal > 0 ? (unresolved / commitmentTotal) * 100 : null,
    noProgressStreak
  };
}

export function weeklyCommitmentSummary(plans: WeeklyPlan[], currentDate = todayDateOnly()): WeeklyCommitmentSummary {
  const currentWeek = startOfDateOnlyWeek(currentDate) ?? currentDate;
  const history = plans.filter((plan) => plan.weekStart < currentWeek).sort((left, right) => right.weekStart.localeCompare(left.weekStart)).slice(0, 8);
  const entries = history.flatMap((plan) => plan.entries).filter((entry) => entry.state !== "active");
  const done = entries.filter((entry) => entry.state === "done").length;
  const carried = entries.filter((entry) => entry.state === "carried").length;
  const dropped = entries.filter((entry) => entry.state === "dropped").length;
  const carryCounts = new Map<string, number>();
  entries.filter((entry) => entry.state === "carried").forEach((entry) => carryCounts.set(entry.projectId, (carryCounts.get(entry.projectId) ?? 0) + 1));
  const current = plans.find((plan) => plan.weekStart === currentWeek)?.entries ?? [];
  const currentDone = current.filter((entry) => entry.state === "done").length;
  const currentActive = current.filter((entry) => entry.state === "active").length;
  return {
    done, carried, dropped, active: currentActive,
    fulfillment: done + carried + dropped ? (done / (done + carried + dropped)) * 100 : null,
    carryProjects: Array.from(carryCounts, ([projectId, count]) => ({ projectId, count })).filter((item) => item.count >= 2).sort((a, b) => b.count - a.count || a.projectId.localeCompare(b.projectId)),
    currentDone,
    weeks: Array.from({ length: 8 }, (_, index) => addDateOnlyDays(currentWeek, -7 * (8 - index))!).map((weekStart) => {
      const entries = plans.find((plan) => plan.weekStart === weekStart)?.entries ?? [];
      return {
        weekStart,
        done: entries.filter((entry) => entry.state === "done").length,
        carried: entries.filter((entry) => entry.state === "carried").length,
        dropped: entries.filter((entry) => entry.state === "dropped").length,
        active: entries.filter((entry) => entry.state === "active").length
      };
    })
  };
}

export function mondayFirstMonthLeading(date: string): number {
  const first = new Date(`${date.slice(0, 7)}-01T12:00:00`);
  const weekday = first.getDay();
  return weekday === 0 ? 6 : weekday - 1;
}

/** First literal human record line; only structural blanks/comments are ignored. */
export function literalRecordExcerpt(day: Pick<WeekDiaryDay, "record" | "recordRaw">): string {
  const lines = day.recordRaw.trim().length ? day.recordRaw.split(/\r?\n/) : day.record;
  return lines.map((line) => line.trim()).find((line) => line && !/^<!--.*-->$/.test(line) && !/^#{1,6}\s+/.test(line)) ?? "";
}

/**
 * Literal human record body used by Week and the Statistics day reader.
 * Prefer recordRaw so deliberate Markdown and line breaks survive the
 * projection.  The cleaned `record` array remains a compatibility fallback
 * for older callers/fixtures that do not carry raw section text.
 */
export function literalRecordText(day: Pick<WeekDiaryDay, "record" | "recordRaw">): string {
  const source = day.recordRaw.trim().length ? day.recordRaw : day.record.join("\n");
  return source
    .replace(/\r\n/g, "\n")
    // Machine merge comments and a duplicated heading are structural noise,
    // but all human line breaks/indentation remain intact for reading.
    .split("\n")
    .filter((line) => !/^\s*<!--.*-->\s*$/.test(line) && !/^\s*#{1,6}\s+/.test(line))
    .join("\n")
    .trim();
}

export interface LiveStatisticsDay {
  progress: number;
  grade: WeekDiaryDay["grade"];
  todoCompletedCount: number;
  todoTotalCount: number;
  habitCompletedCount: number;
  habitTotalCount: number;
}

/**
 * A month trend point keeps the distinction between a missing diary and a
 * recorded zero.  Renderers can use `progress === null` as a genuine gap and
 * must never coerce future/missing days into completed data.
 */
export interface MonthTrendPoint {
  date: string;
  progress: number | null;
  exists: boolean;
  future: boolean;
  closed: boolean;
  grade?: WeekDiaryDay["grade"];
  journalComplete?: boolean;
}

export interface TrendAveragePoint { date: string; progress: number | null; }

export const TREND_PLOT_TOP = 24;
export const TREND_PLOT_HEIGHT = 300;
export const TREND_VIEW_HEIGHT = 360;

export function trendPlotY(progress: number): number {
  return TREND_PLOT_TOP + (1 - Math.max(0, Math.min(100, progress)) / 100) * TREND_PLOT_HEIGHT;
}

/** Calendar-day rolling mean. Missing observations are omitted, never coerced to zero. */
export function buildRollingAverage(points: MonthTrendPoint[], windowDays = 7): TrendAveragePoint[] {
  return points.map((point, index) => {
    const values = points
      .slice(Math.max(0, index - Math.max(1, windowDays) + 1), index + 1)
      .map((item) => item.progress)
      .filter((value): value is number => value !== null && Number.isFinite(value));
    return { date: point.date, progress: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null };
  });
}

export function trendDateTickIndices(pointCount: number): number[] {
  if (pointCount <= 0) return [];
  const target = pointCount <= 35 ? 5 : pointCount <= 100 ? 7 : 9;
  const count = Math.min(pointCount, target);
  return [...new Set(Array.from({ length: count }, (_, index) => Math.round(index * (pointCount - 1) / Math.max(1, count - 1))))];
}

export function buildMonthTrend(days: WeekDiaryDay[], today = formatDate(new Date())): MonthTrendPoint[] {
  return days
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((day) => ({
      date: day.date,
      progress: hasRecordedHistory(day) && day.date <= today && day.dayState !== "leave" ? Math.max(0, Math.min(100, Number(day.progress) || 0)) : null,
      exists: day.exists,
      future: day.date > today,
      closed: Boolean(day.closed),
      grade: day.grade,
      journalComplete: day.journalComplete
    }));
}

export function applyLiveStatisticsDay(days: WeekDiaryDay[], date: string, live: LiveStatisticsDay, closed: boolean): void {
  if (closed) return;
  const day = days.find((item) => item.date === date);
  if (!day || day.closed) return;
  Object.assign(day, live);
}

export function yearHeatmapLevel(day: Pick<WeekDiaryDay, "date" | "exists" | "hasFrozenHistory" | "progress" | "dayState">, today = formatDate(new Date())): number {
  if (!hasRecordedHistory(day) || day.date > today || day.dayState === "leave") return 0;
  return day.progress <= 0 ? 1 : Math.min(5, Math.ceil(day.progress / 20));
}

export function shiftHabitYear(current: number, delta: number, latestYear = new Date().getFullYear()): number {
  return Math.min(latestYear, current + delta);
}

export function calendarTooltipLines(day: WeekDiaryDay, future = day.date > formatDate(new Date())): string[] {
  if (future) return [day.date, t("stats.futureDate")];
  return [
    day.date,
    hasRecordedHistory(day) ? `${t("stats.completion")} ${Math.round(day.progress)}%` : t("stats.noJournalData"),
    ...(!day.exists && day.hasFrozenHistory ? [t("stats.frozenHistory")] : []),
    `${t("stats.grade")} ${day.grade ?? "—"}`,
    `${t("stats.record")} ${t(day.recordQualified ? "stats.yes" : "stats.no")}`,
    `${t("stats.todos")} ${day.todoCompletedCount}/${day.todoTotalCount}`
  ];
}

export function yearTooltipLines(day: WeekDiaryDay, future = day.date > formatDate(new Date())): string[] {
  if (future) return [day.date, t("stats.futureDate")];
  return [
    day.date,
    hasRecordedHistory(day) ? `${t("stats.completion")} ${Math.round(day.progress)}%` : t("stats.noJournalData"),
    ...(!day.exists && day.hasFrozenHistory ? [t("stats.frozenHistory")] : []),
    `${t("stats.grade")} ${day.grade ?? "—"}`,
    `${t("stats.todos")} ${day.todoCompletedCount}/${day.todoTotalCount}`,
    `${t("stats.closed")} ${t(day.closed ? "stats.yes" : "stats.no")}`,
    ...(day.perfectClose ? [`${t("stats.perfectClose")} ${t("stats.yes")}`] : [])
  ];
}

export function habitTooltipLines(date: string, name: string, status: HabitDayStatus): string[] {
  const statusText: Record<HabitDayStatus, string> = {
      completed: t("stats.habitCompleted"),
      missed: t("stats.habitMissed"),
      pending: t("stats.habitPending"),
      future: t("stats.habitFuture"),
      inactive: t("stats.habitInactive"),
      "not-due": t("stats.habitNotDue")
  };
  return [date, name, `${t("stats.status")} ${statusText[status]}`];
}

export function applyHabitLifecycleStatistics(
  days: Array<Pick<WeekDiaryDay, "date" | "lockedStatistics" | "habitCompletedCount" | "habitTotalCount">>,
  definitions: HabitDefinition[],
  executions: HabitExecution[]
): void {
  const completed = new Set(executions.filter((item) => item.completed).map((item) => `${item.date}:${item.taskId}`));
  days.forEach((day) => {
    if (day.lockedStatistics) return;
    const active = definitions.filter((definition) => isHabitDueOn(definition, day.date));
    day.habitTotalCount = active.length;
    day.habitCompletedCount = active.filter((definition) => completed.has(`${day.date}:${definition.taskId}`)).length;
  });
}
