import type { MetricPeriodValue } from '../todo/metric-evaluator';
import { addDateOnlyDays, differenceInCalendarDays, startOfDateOnlyWeek } from '../utils/date';

export type RecordCalendarMode = 'month' | 'year';

export function shiftRecordCalendar(date: string, mode: RecordCalendarMode, step: number): string {
  const start = new Date(`${date.slice(0, mode === 'month' ? 7 : 4)}${mode === 'month' ? '-01' : '-01-01'}T00:00:00Z`);
  if (mode === 'month') start.setUTCMonth(start.getUTCMonth() + step);
  else start.setUTCFullYear(start.getUTCFullYear() + step);
  return start.toISOString().slice(0, 10);
}

/** Display windows end on the selected day; they do not change the metric's calculation window. */
export function projectChartWindow(date: string, today: string, period: 'week' | 'month') {
  return { end: date < today ? date : today, length: period === 'week' ? 7 : 30 };
}

/** Keep period navigation independent of the days actually shown on the strip. */
export function recordCalendarRange(date: string, mode: RecordCalendarMode, bounds?: { first: string; last: string }) {
  const start = shiftRecordCalendar(date, mode, 0);
  const end = shiftRecordCalendar(date, mode, 1); // exclusive
  const first = bounds && bounds.first > start ? bounds.first : start;
  const last = bounds && bounds.last < end ? addDateOnlyDays(bounds.last, 1)! : end;
  const inset = differenceInCalendarDays(startOfDateOnlyWeek(first)!, first);
  const days = Array.from({ length: Math.max(0, differenceInCalendarDays(first, last)) }, (_, index) => addDateOnlyDays(first, index)!);
  return { start, inset, days };
}

/** Shades indicate the magnitude of this source's raw values, not progress toward any goal. */
export function projectRecordCalendarData(series: readonly MetricPeriodValue[], today: string) {
  const readings = new Map<string, number>();
  let first: string | undefined;
  let peak = 0;
  for (const point of series) {
    const { periodKey: date, value, observationCount } = point;
    if (date > today || !observationCount || typeof value !== 'number' || !Number.isFinite(value)) continue;
    readings.set(date, value);
    if (first === undefined || date < first) first = date;
    peak = Math.max(peak, Math.abs(value));
  }
  return { first, readings, level(date: string) {
    const value = readings.get(date);
    if (value === undefined) return 0;
    const fraction = peak === 0 ? 0 : Math.abs(value) / peak;
    return fraction <= .20 ? 1 : fraction <= .45 ? 2 : fraction <= .75 ? 3 : 4;
  } };
}

/** The project heatmap places one month on each row, with days 1–31 in columns. */
export function recordCalendarNeighbor(day: string, key: string) {
  if (key === 'ArrowLeft' || key === 'ArrowRight') return addDateOnlyDays(day, key === 'ArrowLeft' ? -1 : 1);
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return null;
  const month = shiftRecordCalendar(day, 'month', key === 'ArrowUp' ? -1 : 1);
  const last = addDateOnlyDays(shiftRecordCalendar(month, 'month', 1), -1)!;
  const sameDay = month.slice(0, 8) + day.slice(8);
  return sameDay < last ? sameDay : last;
}
