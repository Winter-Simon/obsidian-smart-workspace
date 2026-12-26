import { projectChartWindow } from '../data/project-record-calendar';
import type { JourneyEvent } from '../feedback/types';
import { projectJourney, type V1JourneyOptions } from '../feedback/journey-projection';
import { buildFocusDailySummary, type FocusRangeRecord } from '../focus/statistics';
import type { ConfirmedFocusHistory, FocusHistoryWindow } from '../focus/workspace-bridge';
import type { MetricPeriodValue } from '../todo/metric-evaluator';
import type { Todo } from '../todo/model';
import { todoCompletion } from '../todo/completion-date';
import { addDateOnlyDays, formatDate } from '../utils/date';

export type V1StatisticsRange = Parameters<typeof projectChartWindow>[2];
export type StatisticsTask = { id: string; title: string; at: number };
export interface V1StatisticsOptions {
  now: Date;
  range: V1StatisticsRange;
  anchor?: string;
  history: ConfirmedFocusHistory;
}

export function buildV1StatisticsProjection(todos: readonly Todo[], options: V1StatisticsOptions) {
  const today = formatDate(options.now);
  const window = statisticsTrendWindow(today, options.range, options.anchor);
  const calendarStart = statisticsCalendarStart(today);
  const bounds = { start: window.start < calendarStart ? window.start : calendarStart, end: today };
  const execution = indexStatisticsTasks(todos, bounds);
  const focus = options.history.status === 'ready' ? indexStatisticsFocus(options.history.sessions, bounds) : null;
  return {
    today, ...window, calendarStart,
    execution: { ...execution, ...statisticsTrend(execution.valueAt, window) },
    focus: focus && { ...focus, ...statisticsTrend(focus.valueAt, window) },
  };
}

export function statisticsCalendarStart(today: string) {
  return today.slice(0, 4) + '-01-01';
}

export function statisticsTrendWindow(today: string, range: V1StatisticsRange, anchor?: string) {
  const { end, length } = projectChartWindow(anchor ?? today, today, range);
  return { start: addDateOnlyDays(end, 1 - length)!, end, length };
}

/** A range containing a single active date is a list, not a time series. */
export function executionOverview(days: ReadonlyMap<string, readonly StatisticsTask[]>, window: { start: string; end: string }) {
  const recorded = Array.from(days).filter(([, tasks]) => tasks.length > 0);
  if (!recorded.length) return { kind: 'empty' } as const;
  const visible = recorded.length === 1 ? recorded : recorded.filter(([day]) => day >= window.start && day <= window.end);
  if (!visible.length) return { kind: 'emptyRange' } as const;
  if (visible.length > 1) return { kind: 'trend' } as const;
  const [date, tasks] = visible[0];
  return { kind: 'one', date, count: tasks.length } as const;
}

export function indexStatisticsTasks(todos: readonly Todo[], bounds: FocusHistoryWindow) {
  const completedByDay = new Map<string, StatisticsTask[]>();
  const seen = new Set<string>();
  for (const todo of todos) {
    const completion = todoCompletion(todo);
    if (!completion || seen.has(todo.todoId)) continue;
    const { date, at } = completion;
    if (date < bounds.start || date > bounds.end) continue;
    seen.add(todo.todoId);
    const task = { id: todo.todoId, title: todo.title, at };
    const batch = completedByDay.get(date);
    if (batch) batch.push(task);
    else completedByDay.set(date, [task]);
  }
  const valueAt = (date: string) => completedByDay.get(date)?.length ?? 0;
  return { valueAt, heatmap: statisticsHeatmap(completedByDay.keys(), valueAt, bounds.end), completedByDay };
}

export function indexStatisticsFocus(sessions: Extract<ConfirmedFocusHistory, { status: 'ready' }>['sessions'], bounds: FocusHistoryWindow) {
  const { days, records } = buildFocusDailySummary(sessions, bounds.start, bounds.end);
  const recordsByDay = new Map<string, FocusRangeRecord[]>();
  for (const record of records) {
    for (const date of record.secondsByDate.keys()) {
      const batch = recordsByDay.get(date);
      if (batch) batch.push(record);
      else recordsByDay.set(date, [record]);
    }
  }
  const valueAt = (date: string) => days.get(date) ?? 0;
  return { valueAt, days, heatmap: statisticsHeatmap(days.keys(), valueAt, bounds.end), records, recordsByDay };
}

function statisticsHeatmap(dates: Iterable<string>, valueAt: (date: string) => number, today: string): MetricPeriodValue[] {
  const first = statisticsCalendarStart(today);
  return [...dates].filter(date => date >= first).sort()
    .map(date => ({ periodKey: date, value: valueAt(date), observationCount: 1 }));
}

export function statisticsTrend(valueAt: (date: string) => number, window: ReturnType<typeof statisticsTrendWindow>) {
  const trend: MetricPeriodValue[] = [];
  let total = 0;
  for (let date = window.start; date <= window.end; date = addDateOnlyDays(date, 1)!) {
    const value = valueAt(date);
    total += value;
    trend.push({ periodKey: date, value, observationCount: 1 });
  }
  return { total, trend };
}

export type { V1JourneyProject, V1JourneyOptions } from '../feedback/journey-projection';
/** Compatibility entry for existing insight consumers. Journey itself doesn't use Todo. */
export function buildV1JourneyProjection(_todos: readonly Todo[], events: readonly JourneyEvent[], options: V1JourneyOptions) {
  return projectJourney(events, options);
}
