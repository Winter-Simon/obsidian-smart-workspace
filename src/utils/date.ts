import { propertyText } from "./property-text";
export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatTime(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function daysBetween(from: Date, to: Date): number {
  return dateOnlyOrdinal(formatDate(to)) - dateOnlyOrdinal(formatDate(from));
}

export function parseDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  const raw = propertyText(value).trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Calendar-day ordinal. Date-only values never pass through local timezone arithmetic. */
export function dateOnlyOrdinal(value: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return Number.NaN;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000;
}

export function compareDateOnly(left: string, right: string): number {
  return dateOnlyOrdinal(left) - dateOnlyOrdinal(right);
}

export interface DateOnlyParts { year: number; month: number; day: number; }

export function parseDateOnly(value: string): DateOnlyParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const check = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return check.getUTCFullYear() === parts.year && check.getUTCMonth() === parts.month - 1 && check.getUTCDate() === parts.day ? parts : null;
}

export function formatDateOnly(value: DateOnlyParts): string {
  return `${String(value.year).padStart(4, "0")}-${pad2(value.month)}-${pad2(value.day)}`;
}

export function todayDateOnly(now = new Date()): string { return formatDate(now); }

export function addDateOnlyDays(value: string, days: number): string | null {
  const ordinal = dateOnlyOrdinal(value);
  if (!Number.isFinite(ordinal)) return null;
  const date = new Date((ordinal + days) * 86400000);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function differenceInCalendarDays(from: string, to: string): number {
  return dateOnlyOrdinal(to) - dateOnlyOrdinal(from);
}

export function startOfDateOnlyWeek(value: string): string | null {
  const ordinal = dateOnlyOrdinal(value);
  if (!Number.isFinite(ordinal)) return null;
  const weekday = new Date(ordinal * 86400000).getUTCDay();
  return addDateOnlyDays(value, -(weekday === 0 ? 6 : weekday - 1));
}

export function endOfDateOnlyWeek(value: string): string | null {
  const start = startOfDateOnlyWeek(value);
  return start ? addDateOnlyDays(start, 6) : null;
}

export function lastNDates(count: number, today = new Date()): Date[] {
  return Array.from({ length: count }, (_, index) => addDays(today, index - count + 1));
}

export function todayPath(folder: string, today = new Date()): string {
  return diaryDatePath(folder, formatDate(today));
}

export function diaryDatePath(folder: string, date: string): string {
  const directory = folder.replace(/\/+$/, "");
  return `${directory ? directory + "/" : ""}${date}.md`;
}
