import { buildFocusDailySummary } from '../focus/statistics';
import type { ConfirmedFocusHistory } from '../focus/workspace-bridge';
import type { TodoOverview, TodoStore } from '../todo/store';
import { formatDate } from '../utils/date';

type Task = { id: string; title: string; projectId: string | null; at: number };
type Session = { id: string; todoId?: string; title: string; note: string; seconds: number; at: number };
type ReviewTask = Task & { seconds: number; sessions: Session[] };
type Group = { id: string | null; name: string; tasks: ReviewTask[]; focus: Session[]; seconds: number };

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
    if (!day) this.days.set(date, day = new Map<string, Task>());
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
  // Join against today's verified completions before grouping. A title or an
  // old project snapshot cannot establish ownership of a session.
  const completed = new Map<string, ReviewTask>();
  for (const task of tasks) {
    if (completed.has(task.id)) continue;
    const row: ReviewTask = { ...task, seconds: 0, sessions: [] };
    group(task.projectId).tasks.push(row);
    completed.set(task.id, row);
  }
  let seconds: number | null = null;
  if (history.status === 'ready') {
    const summary = buildFocusDailySummary(history.sessions, date, date);
    seconds = summary.days.get(date) ?? 0;
    for (const { session, seconds: duration } of summary.records) {
      if (!duration) continue;
      const { source } = session;
      const todoId = source.kind === 'todo' && source.todoId || undefined;
      const match = todoId ? completed.get(todoId) : undefined;
      const current = group(match ? match.projectId : source.projectId ?? null);
      if (current.id && current.id === source.projectId) current.name ||= source.projectNameSnapshot ?? '';
      current.seconds += duration;
      const detail: Session = { id: session.id, todoId, title: session.subject || source.todoTitleSnapshot || source.projectNameSnapshot || '',
        note: session.note?.trim() ?? '', seconds: duration, at: session.startedAt };
      if (match) {
        match.seconds += duration;
        match.sessions.push(detail);
      } else current.focus.push(detail);
    }
  }
  return { completed: completed.size, seconds, groups: [...groups.values()].sort((a, b) => Number(!a.id) - Number(!b.id)) };
}
