import { t } from '../i18n/messages';
import { uiLanguage } from '../i18n/language';
import type { Todo, TodoChild } from '../todo/model';
import type { TodoRecurrenceInfo } from '../todo/workspace-recurrence';
import { differenceInCalendarDays, parseDateOnly, startOfDateOnlyWeek } from '../utils/date';

export const projectTodoGroups = ['overdue', 'today', 'upcoming', 'unscheduled', 'completed'] as const;
export type ProjectTodoGroup = typeof projectTodoGroups[number];
type RecurrenceInfo = Pick<TodoRecurrenceInfo, 'seriesId' | 'nextDate'>;
export interface ProjectTodoRow {
  todo: Todo;
  group: ProjectTodoGroup;
  date: string | null;
  preview: boolean;
  previewSeriesId?: string;
  /** A future slot may be represented by an existing, already executed Todo. */
  historyPreview?: boolean;
  waiting: boolean;
  detail: string;
}
const scheduled = (todo: Todo) => todo.scheduledDate ?? todo.occurrence?.originScheduledDate ?? null;
const ascending = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '');

/** Resolve a single navigation intent in plan order, even for nested legacy
 * children. Never fall back to a title, a different occurrence or a sibling. */
export function projectTodoTargets(todos: readonly Todo[], ids: readonly string[]) {
  const wanted = new Set(ids);
  const roots = new Map<string, string>();
  function visit(node: TodoChild, rootId: string) {
    if (wanted.delete(node.todoId)) roots.set(node.todoId, rootId);
    for (const child of node.children) {
      if (!wanted.size) break;
      visit(child, rootId);
    }
  }
  for (const root of todos) {
    if (!wanted.size) break;
    if (!root.deleted) visit(root, root.todoId);
  }
  return ids.flatMap(id => {
    const rootId = roots.get(id);
    return rootId ? [{ rootId, id }] : [];
  });
}

export function projectTodoRows(todos: readonly Todo[], today: string,
  infoFor: (id: string) => RecurrenceInfo | null, firstTodoId?: (seriesId: string) => string | undefined,
  reveal?: ReadonlySet<string>): ProjectTodoRow[] {
  const rows: ProjectTodoRow[] = [];
  const series = new Map<string, { items: Todo[]; info: RecurrenceInfo | null }>();
  const rowFor = (todo: Todo, date = scheduled(todo)): ProjectTodoRow => ({
    todo, date, group: todo.completed ? 'completed' : date === null ? 'unscheduled' :
      date < today ? 'overdue' : date === today ? 'today' : 'upcoming',
    preview: false, waiting: false, detail: '',
  });
  for (const todo of todos) {
    if (todo.deleted) continue;
    const prior = todo.occurrence && series.get(todo.occurrence.seriesId)?.info;
    const info = prior || infoFor(todo.todoId);
    const seriesId = todo.occurrence?.seriesId ?? info?.seriesId;
    if (!seriesId) { rows.push(rowFor(todo)); continue; }
    const group = series.get(seriesId) ?? { items: [], info: null };
    group.items.push(todo);
    group.info ??= info;
    series.set(seriesId, group);
  }
  for (const [seriesId, { items, info }] of series) {
    const dated = [...items].sort((a, b) => ascending(scheduled(b), scheduled(a)));
    const pending = dated.filter(todo => {
      const date = scheduled(todo);
      return !todo.completed && !todo.occurrence?.skippedAt && date !== null &&
        (date >= today || !todo.occurrence || todo.occurrence.carryover);
    });
    const now = pending.find(todo => scheduled(todo) === today);
    const overdue = pending.find(todo => scheduled(todo)! < today);
    const future = pending.filter(todo => scheduled(todo)! > today).at(-1);
    const nextDate = info?.nextDate ?? null;
    const preview = !now && !overdue && nextDate !== null && (!future || nextDate < scheduled(future)!);
    const unfinishedOriginal = items.find(todo => !todo.occurrence && !todo.completed && !scheduled(todo));
    const todo = now ?? overdue ?? (preview ? unfinishedOriginal ?? items.find(item => !item.occurrence) ?? dated[0] : future) ??
      unfinishedOriginal ?? dated.find(item => !item.occurrence && !item.completed) ?? dated[0];
    // The ordinary timeline uses a single representative per series. A close
    // blocker can name another real occurrence, including one scheduled later.
    const visible = reveal?.size ? [todo, ...items.filter(item => item !== todo && reveal.has(item.todoId))] : [todo];
    for (const item of visible) {
      const showPreview = item === todo && preview && !(reveal?.has(item.todoId) && scheduled(item));
      const row = rowFor(item, showPreview ? nextDate : scheduled(item));
      if (showPreview) {
        row.preview = true;
        row.previewSeriesId = seriesId;
        row.historyPreview = !!item.occurrence || item.completed || firstTodoId?.(seriesId) !== item.todoId;
        row.group = nextDate === today ? 'today' : 'upcoming';
      } else if (!pending.includes(item) && item.occurrence) row.group = 'completed';
      row.waiting = showPreview || row.group === 'upcoming';
      if (row.group === 'completed' && !item.completed) row.detail = t(item.occurrence?.skippedAt ? 'projects.timeline.skipped' : 'projects.timeline.missed');
      rows.push(row);
    }
  }
  // Recurring rows are collected separately. Restore the canonical project
  // order within each date, including ties between regular and recurring rows.
  const rank = new Map(todos.map((todo, index) => [todo.todoId, index]));
  return rows.sort((a, b) => {
    const groupOrder = projectTodoGroups.indexOf(a.group) - projectTodoGroups.indexOf(b.group);
    if (groupOrder) return groupOrder;
    if (a.group === 'completed') return ascending(b.todo.completedAt ?? b.date, a.todo.completedAt ?? a.date);
    const byDate = a.group === 'overdue' ? ascending(b.date, a.date) : ascending(a.date, b.date);
    return byDate || rank.get(a.todo.todoId)! - rank.get(b.todo.todoId)!;
  });
}

const weekdays = ['一', '二', '三', '四', '五', '六', '日'] as const;

export function projectTodoDateLabel(group: ProjectTodoGroup, date: string | null, today: string): string {
  if (date === null) return t('projects.timeline.unscheduled');
  if (group === 'today') return t('calendar.today');
  if (group === 'overdue') return t('projects.timeline.overdue', { date });
  if (differenceInCalendarDays(today, date) === 1) return t('calendar.tomorrow');

  const weekStart = startOfDateOnlyWeek(today);
  const weekdayOffset = weekStart ? differenceInCalendarDays(weekStart, date) : Number.NaN;
  if (uiLanguage() === 'en' && parseDateOnly(date)) {
    const day = new Date(date + 'T12:00:00');
    if (weekdayOffset >= 0 && weekdayOffset < 14) {
      const weekday = new Intl.DateTimeFormat('en', { weekday: 'short' }).format(day);
      return weekdayOffset < 7 ? weekday : t('projects.timeline.nextWeekday', { weekday });
    }
    return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(day);
  }
  if (weekdayOffset >= 0 && weekdayOffset < 14) {
    return `${weekdayOffset < 7 ? '周' : '下周'}${weekdays[weekdayOffset % 7]}`;
  }
  const parts = parseDateOnly(date);
  return parts ? `${parts.month} 月 ${parts.day} 日` : date;
}
