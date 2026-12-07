import { addDateOnlyDays, parseDateOnly } from "../utils/date";

/** R1/A1: one current planned date per task. Views only reference source facts. */
export function planningWeekDates(anchor: string): string[] {
  if (!parseDateOnly(anchor)) throw new Error("Invalid planning anchor");
  // SP planning begins on the selected day, usually today, not the previous Monday.
  return Array.from({ length: 7 }, (_, index) => addDateOnlyDays(anchor, index)!);
}

export interface PlanningDay<T extends { stableId?: string }> {
  date: string;
  tasks: readonly T[];
}

/** Detect (rather than silently deduplicate) legacy collisions across dates. */
export function conflictingPlanningIds<T extends { stableId?: string }>(days: readonly PlanningDay<T>[]): Set<string> {
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const day of days) {
    for (const task of day.tasks) {
      const id = task.stableId?.trim();
      if (!id) continue;
      if (seen.has(id)) duplicate.add(id);
      seen.add(id);
    }
  }
  return duplicate;
}

/** Overdue is a derived projection, never a second queue or automatic reschedule. */
export function pendingReplan<T extends { completed: boolean }>(
  days: readonly { date: string; tasks: readonly T[] }[],
  today: string
): Array<{ date: string; task: T }> {
  if (!parseDateOnly(today)) throw new Error("Invalid today");
  return days.filter(day => day.date < today)
    .flatMap(day => day.tasks.filter(task => !task.completed).map(task => ({ date: day.date, task })));
}
