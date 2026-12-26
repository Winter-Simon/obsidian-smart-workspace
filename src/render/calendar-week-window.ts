import { addDateOnlyDays, dateOnlyOrdinal, startOfDateOnlyWeek } from "../utils/date";

export const WEEK_SCROLL_ROWS = 2080;
export const WEEK_SCROLL_CENTER = WEEK_SCROLL_ROWS / 2;
export const WEEK_BUFFER_ROWS = 2;

export function calendarWeekGeometry(height: number, preferredRowHeight = 160) {
  const rows = Math.max(3, Math.min(6, Math.floor(height / preferredRowHeight)));
  return { rows, rowHeight: Math.max(1, height / rows) };
}

export function calendarWeekAt(origin: string, index: number): string {
  return addDateOnlyDays(origin, index * 7)!;
}

export function calendarWeekIndex(origin: string, date: string): number {
  return (dateOnlyOrdinal(startOfDateOnlyWeek(date)!) - dateOnlyOrdinal(origin)) / 7;
}

/** Equal-width columns give each date its visible row height as weight.
 * Work only on the clipped weeks, independently of task counts and overscan. */
export function calendarVisibleMonth(origin: string, top: number, height: number, rowHeight: number, previous: string): string {
  if (!(height > 0 && rowHeight > 0)) return previous;
  const bottom = top + height;
  const weights = new Map<string, number>();
  const add = (month: string, area: number) => weights.set(month, (weights.get(month) ?? 0) + area);
  for (let i = Math.max(0, Math.floor(top / rowHeight)); i < Math.ceil(bottom / rowHeight); i++) {
    const visible = Math.min(bottom, (i + 1) * rowHeight) - Math.max(top, i * rowHeight);
    const start = calendarWeekAt(origin, i);
    const end = addDateOnlyDays(start, 6)!;
    const spill = start.slice(0, 7) === end.slice(0, 7) ? 0 : Number(end.slice(8));
    add(start.slice(0, 7), visible * (7 - spill));
    if (spill) add(end.slice(0, 7), visible * spill);
  }
  let winner = previous;
  for (const [month, weight] of weights) {
    if (weight > (weights.get(winner) ?? 0) + 1e-6) winner = month;
  }
  return winner;
}

export function calendarWeekWindow(scrollTop: number, height: number, rowHeight: number) {
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  return {
    start: Math.max(0, first - WEEK_BUFFER_ROWS),
    end: Math.min(WEEK_SCROLL_ROWS, Math.ceil((scrollTop + height) / rowHeight) + WEEK_BUFFER_ROWS)
  };
}

export function calendarMonthNavigationWeek(date: string): string {
  return startOfDateOnlyWeek(date.slice(0, 7) + '-01')!;
}

/** Explicit jumps include the target day even when its week straddles two months. */
export function calendarRevealWeek(date: string, rows: number): string {
  const first = calendarMonthNavigationWeek(date);
  const offset = Math.max(0, calendarWeekIndex(first, date) - rows + 1);
  return calendarWeekAt(first, offset);
}
