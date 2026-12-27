import { addDateOnlyDays, differenceInCalendarDays, parseDateOnly, startOfDateOnlyWeek } from '../utils/date';
import type { indexWriting } from '../notes/writing-history';
import type { indexStatisticsTasks, indexStatisticsFocus } from './v1-insights';

export type Period = { start: string; end: string };
export type Category = 'tasks' | 'focus' | 'notes';
export type Metric = 'tasks' | 'focus' | 'characters' | 'documents';
export const daysIn = ({ start, end }: Period) => differenceInCalendarDays(start, end) + 1;
export const shift = (date: string, offset: number) => addDateOnlyDays(date, offset)!;
export const validPeriod = ({ start, end }: Period, today: string) =>
  start >= '1000-01-01' && start <= end && end <= today && !!parseDateOnly(start) && !!parseDateOnly(end);
export type RangeSelection = { range: Period; year: number; rolling: boolean };
export function rangeToRestore(current: RangeSelection, previous?: RangeSelection): RangeSelection {
  return current.range.start === current.range.end && previous ? previous : current;
}
export function previousPeriod(period: Period): Period | undefined {
  if (period.start === period.end) return;
  const start = shift(period.start, -daysIn(period));
  // Both ranges must fit the same four-digit calendar as the date picker.
  if (!parseDateOnly(start) || start < '1000-01-01') return;
  return { start, end: shift(period.start, -1) };
}
export const samePeriod = (a: Period, b: Period) => a.start === b.start && a.end === b.end;
export const monthOf = (date: string) => date.slice(0, 7) + '-01';
export const yearOf = (date: string) => date.slice(0, 4) + '-01-01';
export function statisticsShortcuts(today: string): Period[] {
  const start = monthOf(today), last = shift(start, -1);
  return [
    { start: startOfDateOnlyWeek(today)!, end: today },
    { start, end: today },
    { start: monthOf(last), end: last },
    { start: yearOf(today), end: today },
  ];
}

/** Only recorded days need to be indexed. Calendar days still form the
 * denominator, even for long empty ranges. Unknown dates contribute neither. */
function series(metric: Metric, dates: Iterable<string>, valueAt: (date: string) => number | null,
  from?: string, distinct?: (period: Period) => number) {
  const ordered = [...dates].sort();
  const cumulative = [0];
  for (const day of ordered) cumulative.push(cumulative[cumulative.length - 1] + (valueAt(day) ?? 0));
  function lowerBound(date: string, inclusive: boolean) {
    let lo = 0, hi = ordered.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ordered[mid] < date || (inclusive && ordered[mid] === date)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function measure({ start, end }: Period) {
    if (from && from > start) start = from;
    if (start > end) return { days: 0, total: null, average: null };
    const total = cumulative[lowerBound(end, true)] - cumulative[lowerBound(start, false)];
    const days = daysIn({ start, end });
    return { days, total, average: total / days };
  }
  const summary = (period: Period) => {
    const result = measure(period);
    return distinct && result.days ? { ...result, total: distinct(period) } : result;
  };
  // Daily values stay independent of screen width, binning and period-wide file deduplication.
  function dailyPeak({ start, end }: Period) {
    if (from && from > start) start = from;
    if (start > end) return null;
    let peak = 0;
    const limit = lowerBound(end, true);
    for (let i = lowerBound(start, false); i < limit; i++)
      peak = Math.max(peak, cumulative[i + 1] - cumulative[i]);
    return peak;
  }
  return { metric, from, valueAt, measure, summary, dailyPeak, ordered };
}

export function taskSeries(index: ReturnType<typeof indexStatisticsTasks>) {
  return { ...series('tasks', index.completedByDay.keys(), index.valueAt), tasks: index.completedByDay };
}
export function focusSeries(index: ReturnType<typeof indexStatisticsFocus>) {
  return { ...series('focus', index.days.keys(), index.valueAt), sessions: index.recordsByDay };
}
export function writingSeries(index: ReturnType<typeof indexWriting>, books: boolean) {
  return { ...series(books ? 'documents' : 'characters', index.dates(),
    date => index.valueAt(date, books), index.from, books ? period => index.documents(period).length : undefined),
    documents: (range: Period) => index.documents(range) };
}
export type ReviewSeries = ReturnType<typeof taskSeries | typeof focusSeries | typeof writingSeries>;

export type TrendBin = Period & { value: number | null; prior: number | null; covered: number };
export type Trend = ReturnType<typeof statisticsTrendBins>;

export function statisticsTrendBins(data: ReviewSeries, range: Period, width: number, compare: boolean) {
  const days = daysIn(range);
  const grain = days > 3660 ? 'year' : days > 140 ? 'month'
    : days > Math.max(36, Math.floor(width / 14)) ? 'week' : 'day';
  const yearStep = Math.ceil(days / (100 * 365));
  const bins: TrendBin[] = [];
  for (let start = range.start; start <= range.end;) {
    let end = start;
    if (grain === 'month') end = shift(monthOf(shift(monthOf(start), 32)), -1);
    if (grain === 'week') end = shift(start, 6);
    if (grain === 'year') end = (Number(start.slice(0, 4)) + yearStep - 1) + '-12-31';
    if (end > range.end) end = range.end;
    const { average, days: covered } = data.measure({ start, end });
    const prior = compare ? data.measure({ start: shift(start, -days), end: shift(end, -days) }).average : null;
    bins.push({ start, end, value: average, prior, covered });
    start = shift(end, 1);
  }
  return { bins, grain, yearStep };
}
