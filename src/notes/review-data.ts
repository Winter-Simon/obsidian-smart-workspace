import { buildFocusDailySummary } from '../focus/statistics';
import type { ConfirmedFocusHistory } from '../focus/workspace-bridge';
import type { TodoOverview, TodoStore } from '../todo/store';
import { formatDate } from '../utils/date';

type Task = { id: string; title: string; projectId: string | null; at: number };
type Session = { title: string; note: string; seconds: number; at: number };
type Group = { id: string | null; name: string; tasks: Task[]; focus: Session[]; seconds: number };

/** Disposable and lazy. Completion facts follow the same local-date and root
 * rules as indexStatisticsTasks. No dependency on a Todo's planned date. */
export class ReviewIndex {
  private days = new Map<string, Map<string, Task>>();
  private dates = new Map<string, string>();
  private off: () => void;
  constructor(store: TodoStore, notify: (date: string) => void) {
    store.visitRoots(todo => this.update(todo));
    this.off = store.onVerifiedRoot(todo => this.update(todo, notify));
  }
  private update(todo: TodoOverview, notify?: (date: string) => void) {
    const id = todo.todoId, previous = this.dates.get(id);
    const at = todo.completedAt ? Date.parse(todo.completedAt) : NaN;
    const date = todo.completed && !todo.deleted && Number.isFinite(at) ? formatDate(new Date(at)) : null;
    if (previous && date !== previous) {
      const day = this.days.get(previous);
      day?.delete(id);
      if (!day?.size) this.days.delete(previous);
      this.dates.delete(id);
      notify?.(previous);
    }
    if (!date) return;
    let day = this.days.get(date);
    if (!day) this.days.set(date, day = new Map());
    const last = day.get(id);
    if (last && last.at === at && last.title === todo.title && last.projectId === todo.projectId) return;
    day.set(id, { id, at, title: todo.title, projectId: todo.projectId });
    this.dates.set(id, date);
    notify?.(date);
  }
  tasks(date: string): Task[] {
    return Array.from(this.days.get(date)?.values() ?? []).sort((a, b) => b.at - a.at);
  }
  dispose(): void { this.off(); this.days.clear(); this.dates.clear(); }
}
export function reviewDay(tasks: Task[], history: ConfirmedFocusHistory, date: string) {
  const groups = new Map<string | null, Group>();
  const group = (id: string | null): Group => {
    let value = groups.get(id);
    if (!value) groups.set(id, value = { id, name: '', tasks: [], focus: [], seconds: 0 });
    return value;
  };
  for (const task of tasks) group(task.projectId).tasks.push(task);
  let seconds: number | null = null;
  if (history.status === 'ready') {
    const summary = buildFocusDailySummary(history.sessions, date, date);
    seconds = summary.days.get(date) ?? 0;
    for (const { session, seconds: duration } of summary.records) {
      if (!duration) continue;
      const { source } = session;
      const current = group(source.projectId ?? null);
      current.name ||= source.projectNameSnapshot ?? '';
      current.seconds += duration;
      current.focus.push({ title: session.subject || source.todoTitleSnapshot || source.projectNameSnapshot || '',
        note: session.note?.trim() ?? '', seconds: duration, at: session.startedAt });
    }
  }
  return { completed: tasks.length, seconds, groups: [...groups.values()].sort((a, b) => Number(!a.id) - Number(!b.id)) };
}
