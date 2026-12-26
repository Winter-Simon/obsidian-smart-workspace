import { addDateOnlyDays } from '../utils/date';
import { habitRevisionOn, projectHabitCell, type HabitRecord, type HabitSnapshot } from './model';

export function habitWeeks(available: number): number {
  return available >= 725 ? 52 : available >= 550 ? 40 : available >= 425 ? 30 : 22;
}

/** One index per snapshot. Hiding inactive rows does not erase their history. */
export function habitDashboard(snapshot: HabitSnapshot, today: string) {
  const definitions = new Map(snapshot.definitions.map(h => [h.habitId, h]));
  const records = new Map<string, Map<string, HabitRecord>>();
  for (const record of snapshot.records) {
    let days = records.get(record.habitId);
    if (!days) records.set(record.habitId, days = new Map<string, HabitRecord>());
    days.set(record.date, record);
  }
  const cell = (id: string, date: string) =>
    projectHabitCell(definitions.get(id)!, date, today, records.get(id)?.get(date));
  const totals = new Map<string, { completed: number; due: number }>();
  const total = (date: string) => {
    const cached = totals.get(date);
    if (cached) return cached;
    const count = { completed: 0, due: 0 };
    if (date <= today) for (const habit of snapshot.definitions) {
      if (date < habit.revisions[0].from) continue;
      const status = cell(habit.habitId, date).status;
      if (status === 'not-due' || status === 'inactive') continue;
      count.due++;
      if (status === 'completed') count.completed++;
    }
    totals.set(date, count);
    return count;
  };
  const streak = (id: string, through: string) => {
    const habit = definitions.get(id)!;
    const end = through < today ? through : today;
    const rule = habitRevisionOn(habit, end)?.rule;
    const daily = rule?.kind === 'daily' || (rule?.interval === 1 &&
      (rule.kind === 'interval-days' || (rule.kind === 'weekly' && rule.weekdays.length === 7)));
    let count = 0;
    const dates = records.get(id);
    if (dates?.size) {
      for (let day = end; day >= habit.revisions[0].from && count < dates.size; day = addDateOnlyDays(day, -1)!) {
        const revision = habitRevisionOn(habit, day)!;
        if (revision.lifecycle !== 'active') {
          day = revision.from;
          continue;
        }
        if (revision.rule.activeUntil && day > revision.rule.activeUntil) {
          day = [revision.from, addDateOnlyDays(revision.rule.activeUntil, 1)!].sort()[1];
          continue;
        }
        const status = cell(id, day).status;
        if (status === 'completed') count++;
        else if (status !== 'not-due' && day !== today) break;
      }
    }
    return { count, daily };
  };
  return { today, cell, total, streak };
}

export type HabitDashboardData = ReturnType<typeof habitDashboard>;
