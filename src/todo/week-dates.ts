import { validDate } from './model';

/** Pure calendar projection; browser UI must not import the Node-backed Store. */
export function todoWeekDates(anchor: string): string[] {
  validDate(anchor); const date = new Date(`${anchor}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return Array.from({ length: 7 }, (_, index) => { const day = new Date(date); day.setUTCDate(day.getUTCDate() + index); const value = day.toISOString().slice(0, 10); validDate(value); return value; });
}
