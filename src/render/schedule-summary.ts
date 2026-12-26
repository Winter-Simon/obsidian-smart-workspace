import type { Todo } from '../todo/model';
import type { CalendarProjectDeadline } from '../data/calendar-project-deadlines';
import { t } from '../i18n/messages';
import { calendarTodoMonthRowCapacity } from './calendar-layout';
import { calendarMonthNavigationWeek } from './calendar-week-window';

export type CalendarDayScheduleItem = { kind: 'todo'; todo: Todo } | { kind: 'deadline'; deadline: CalendarProjectDeadline };

/** Priority is a union. Within each group keep the source's task order. */
export function monthSchedule(tasks: readonly Todo[], deadlines: readonly CalendarProjectDeadline[], emphasisOnly: boolean) {
  const entries: CalendarDayScheduleItem[] = deadlines.map(deadline => ({ kind: 'deadline', deadline }));
  const ordinary: CalendarDayScheduleItem[] = [];
  for (const todo of tasks) {
    if (todo.completed || todo.deleted) continue;
    const group = todo.important || todo.reminderAt ? entries : ordinary;
    group.push({ kind: 'todo', todo });
  }
  if (!emphasisOnly) entries.push(...ordinary);
  return { entries, filtered: emphasisOnly ? ordinary.length : 0 };
}

export const calendarCellWidthMode = (width: number) => width < 490 ? 'compact' : width < 686 ? 'narrow' : 'wide';

export function calendarDayProjection(width: number, height: number, items: readonly CalendarDayScheduleItem[], occupied: number) {
  const mode = calendarCellWidthMode(width);
  const capacity = Math.max(0, calendarTodoMonthRowCapacity(height) - occupied);
  // The day header reserves space for +99. Move larger counts and narrow cells to a single footer row.
  const hidden = items.length - capacity;
  if (hidden <= 0 || (mode === 'wide' && hidden <= 99)) return { capacity, footer: false };
  return { capacity: Math.max(0, Math.floor((height - 55) / 25) - occupied), footer: true };
}

export function monthRemainder(entries: readonly CalendarDayScheduleItem[], shown: number) {
  const rest = entries.slice(shown);
  const deadlines = rest.filter(e => e.kind === 'deadline').length;
  const tasks = rest.length - deadlines;
  const label = [tasks ? t('calendar.remainingTasks', { count: tasks }) : '',
    deadlines ? t('calendar.remainingDeadlines', { count: deadlines }) : ''].filter(Boolean).join(' · ');
  return { display: rest.length ? '+' + rest.length : '', label };
}

export function calendarHoverSummary(entries: readonly CalendarDayScheduleItem[], shown: number) {
  const start = shown < entries.length ? shown : 0;
  const rows = entries.slice(start, start + 5);
  let completed = 0, deadlines = 0;
  for (const entry of entries) {
    if (entry.kind === 'deadline') deadlines++;
    else if (entry.todo.completed) completed++;
  }
  return { rows, remaining: entries.length - start - rows.length, open: entries.length - completed - deadlines, completed, deadlines };
}

export function adjacentCalendarMonth(anchor: string, delta: number) {
  const start = new Date(anchor + 'T00:00:00Z');
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() + delta);
  return calendarMonthNavigationWeek(start.toISOString().slice(0, 10));
}

const minutes = (value: number) => value >= 60
  ? Math.floor(value / 60) + 'h' + (value % 60 ? ' ' + value % 60 + 'm' : '') : value + 'min';

export function plannerSummary(daily: readonly Pick<Todo, 'estimatedMinutes'>[], capacity?: number) {
  const known = daily.reduce((sum, todo) => sum + (todo.estimatedMinutes ?? 0), 0);
  const unknown = daily.filter(todo => todo.estimatedMinutes == null).length;
  const count = daily.length === 1 ? t('planner.dayTask') : t('planner.dayTasks', { count: daily.length });
  const hasEstimates = daily.length > unknown;
  const scheduled = hasEstimates ? capacity === undefined ? t('planner.dayScheduled', { known: minutes(known) })
    : t('planner.capacityKnown', { known: minutes(known), capacity: minutes(capacity) })
    : capacity !== undefined ? t('planner.dayAvailable', { capacity: minutes(capacity) }) : '';
  const label = count + (scheduled ? ' · ' + scheduled : '')
    + (hasEstimates && unknown ? t('planner.unestimatedCount', { count: unknown }) : '');
  const over = capacity !== undefined && known > capacity;
  // Missing estimates are not spare capacity.
  const description = capacity === undefined || unknown || !hasEstimates ? label
    : label + ' · ' + t(over ? 'planner.overCapacity' : 'planner.remaining', { minutes: minutes(Math.abs(capacity - known)) });
  return { label, over, description };
}
