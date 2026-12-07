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

/** The first row with at least half its height visible owns the Header month. */
export function calendarMajorWeek(scrollTop: number, rowHeight: number): number {
  return Math.floor(Math.max(0, scrollTop) / rowHeight + 0.5);
}

export function calendarWeekWindow(scrollTop: number, height: number, rowHeight: number) {
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  return {
    start: Math.max(0, first - WEEK_BUFFER_ROWS),
    end: Math.min(WEEK_SCROLL_ROWS, Math.ceil((scrollTop + height) / rowHeight) + WEEK_BUFFER_ROWS)
  };
}

export function calendarWeekMonth(weekStart: string): string {
  return addDateOnlyDays(weekStart, 3)!.slice(0, 7);
}

/** A picked month must own the Header even when the retained day straddles it. */
export function calendarMonthNavigationWeek(date: string): string {
  const week = startOfDateOnlyWeek(date)!;
  const month = date.slice(0, 7);
  const weekMonth = calendarWeekMonth(week);
  return weekMonth === month ? week : addDateOnlyDays(week, weekMonth < month ? 7 : -7)!;
}
