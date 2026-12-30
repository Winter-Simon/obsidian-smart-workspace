import { copy, nodeProgress, type Todo, type TodoChild } from './model';
import { orderKey } from './order';

import { calendarTaskDate } from '../data/calendar-review';

export interface TodoFilter {
  date?: string | null;
  reviewDate?: string;
  projectId?: string | null;
  rootId?: string;
  includeCompleted?: boolean;
  includeSkipped?: boolean;
  /** Pending UI intents may move these roots into the requested date. */
  alsoRead?: readonly string[];
}
export function matchesTodo(todo: Todo, filter: TodoFilter): boolean {
  return !todo.deleted && (!todo.occurrence?.skippedAt || filter.includeSkipped === true) &&
    (filter.includeCompleted !== false || !todo.completed) &&
    (filter.date === undefined || todo.scheduledDate === filter.date) &&
    (filter.reviewDate === undefined || calendarTaskDate(todo,'review') === filter.reviewDate) &&
    (filter.projectId === undefined || todo.projectId === filter.projectId) &&
    (filter.rootId === undefined || todo.todoId === filter.rootId);
}
export interface TodoNodeProjection { node: TodoChild; rootId: string; parentId: string | null; projectId: string | null; scheduledDate: string | null; }
export interface TodoProgressSummary {
  counted: number;
  completed: number;
  totalWeight: number;
  completedWeight: number;
  progress: number;
}
interface IndexedNode { node: TodoChild; rootId: string; parentId: string | null; }
/** Rebuildable projection only. Private references point to verified immutable records. */
export class TodoQueryIndex {
  private roots = new Map<string, Todo>();
  private dates = new Map<string | null, Set<string>>();
  private review = new Map<string | null, Set<string>>();
  private projects = new Map<string | null, Set<string>>();
  private nodes = new Map<string, IndexedNode>();
  private progress = new Map<string, number>();
  private pending = new Set<string>();
  private ranks = new Map<string, Map<string, number>>();

  private addRoot(root: Todo): void {
    this.roots.set(root.todoId, root);
    this.progress.set(root.todoId, nodeProgress(root));
    if (!root.completed) this.pending.add(root.todoId);
    const add = (node: TodoChild, parentId: string | null): void => {
      this.nodes.set(node.todoId, { node, rootId: root.todoId, parentId });
      node.children.forEach(child => add(child, node.todoId));
    };
    add(root, null);
  }

  /** Intermediate query indexes are never observed during a batch replay. */
  static fromSnapshot(todos: Iterable<Todo>, orders: ReadonlyMap<string, string[]>): TodoQueryIndex {
    const index = new TodoQueryIndex();
    const add = (map: Map<string | null, Set<string>>, key: string | null, id: string) => {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key)!.add(id);
    };
    for (const todo of todos) {
      if (todo.deleted) continue;
      index.addRoot(todo);
      add(index.dates, todo.scheduledDate, todo.todoId);
      const day = calendarTaskDate(todo,'review');
      if (day) add(index.review, day, todo.todoId);
      add(index.projects, todo.projectId, todo.todoId);
    }
    for (const [scope, ids] of orders)
      index.ranks.set(scope, new Map(ids.map((id, i) => [id, i])));
    return index;
  }

  withChange(before: Todo | null, after: Todo | null, orders: readonly { key: string; after: string[] }[]): TodoQueryIndex {
    const next = new TodoQueryIndex();
    next.roots = new Map(this.roots); next.dates = new Map(this.dates); next.review = new Map(this.review); next.projects = new Map(this.projects);
    next.nodes = new Map(this.nodes); next.progress = new Map(this.progress); next.ranks = new Map(this.ranks);
    next.pending = new Set(this.pending);
    // Isolated callers may still own the preceding snapshot.
    for (const todo of [before,after]) {
      if (!todo || todo.deleted) continue;
      const day=calendarTaskDate(todo,'review');
      next.dates.set(todo.scheduledDate,new Set(next.dates.get(todo.scheduledDate)));
      next.projects.set(todo.projectId,new Set(next.projects.get(todo.projectId)));
      if(day) next.review.set(day,new Set(next.review.get(day)));
    }
    next.applyVerified(before,after,orders);
    return next;
  }

  /** Called only after validation and durable installation by the sole owner. */
  applyVerified(before:Todo|null, after:Todo|null, orders: readonly { key:string; after:string[] }[]): void {
    const bucket = (map: Map<string | null, Set<string>>, key: string | null, id: string, add: boolean): void => {
      const set = (map.get(key) ?? new Set()); if (add) set.add(id); else set.delete(id);
      if (set.size) map.set(key, set); else map.delete(key);
    };
    const removeNodes = (node: TodoChild): void => { this.nodes.delete(node.todoId); node.children.forEach(removeNodes); };
    if (before && !before.deleted) {
      this.pending.delete(before.todoId); this.roots.delete(before.todoId); this.progress.delete(before.todoId); removeNodes(before);
      bucket(this.dates, before.scheduledDate, before.todoId, false);
      const day = calendarTaskDate(before,'review');
      if (day) bucket(this.review, day, before.todoId, false);
      bucket(this.projects, before.projectId, before.todoId, false);
    }
    if (after && !after.deleted) {
      this.addRoot(after);
      bucket(this.dates, after.scheduledDate, after.todoId, true);
      const day = calendarTaskDate(after,'review');
      if (day) bucket(this.review, day, after.todoId, true);
      bucket(this.projects, after.projectId, after.todoId, true);
    }
    for (const order of orders) this.ranks.set(order.key, new Map(order.after.map((id, i) => [id, i])));
  }
  private selected(filter: TodoFilter): Todo[] {
    const candidates = [
      filter.includeCompleted === false ? this.pending : undefined,
      filter.rootId === undefined ? undefined : new Set([filter.rootId]),
      filter.date === undefined ? undefined : this.dates.get(filter.date) ?? new Set<string>(),
      filter.reviewDate === undefined ? undefined : this.review.get(filter.reviewDate) ?? new Set<string>(),
      filter.projectId === undefined ? undefined : this.projects.get(filter.projectId) ?? new Set<string>(),
    ].filter((ids): ids is Set<string> => !!ids).sort((a,b) => a.size - b.size);
    const result: Todo[] = [];
    const extra = filter.alsoRead?.length ? new Set(filter.alsoRead) : undefined;
    for (const id of candidates[0] ?? this.roots.keys()) {
      const todo = this.roots.get(id);
      if (todo && (matchesTodo(todo,filter) || extra?.has(id))) result.push(todo);
      extra?.delete(id);
    }
    if (extra) for (const id of extra) {
      const todo = this.roots.get(id);
      if (todo && !todo.occurrence?.skippedAt) result.push(todo);
    }
    return result;
  }
  read(filter: TodoFilter): Todo[] {
    return this.selected(filter).sort((a, b) => {
      if (a.scheduledDate === b.scheduledDate) {
        if (a.scheduledDate === null && a.projectId !== b.projectId) return (a.projectId ?? '') < (b.projectId ?? '') ? -1 : 1;
        const ranks = this.ranks.get(orderKey(a.scheduledDate === null ? { date: null, projectId: a.projectId } : { date: a.scheduledDate }));
        const left = ranks?.get(a.todoId), right = ranks?.get(b.todoId);
        if (left !== undefined && right !== undefined) return left - right;
        if (left !== undefined) return -1; if (right !== undefined) return 1;
        return a.todoId < b.todoId ? -1 : a.todoId > b.todoId ? 1 : 0;
      }
      if (a.scheduledDate === null) return 1;
      if (b.scheduledDate === null) return -1;
      return a.scheduledDate < b.scheduledDate ? -1 : 1;
    }).map(copy);
  }
  node(id: string): TodoNodeProjection | null {
    const value = this.nodes.get(id); if (!value) return null;
    const root = this.roots.get(value.rootId)!;
    return { node: copy(value.node), rootId: value.rootId, parentId: value.parentId, projectId: root.projectId, scheduledDate: root.scheduledDate };
  }
  summarize(filter: Pick<TodoFilter, 'date' | 'projectId'>): TodoProgressSummary {
    const roots = this.selected({ ...filter, includeCompleted: true });
    let completed = 0, totalWeight = 0, completedWeight = 0;
    for (const root of roots) {
      if (root.completed) completed++;
      totalWeight += root.weight;
      completedWeight += root.weight * this.progress.get(root.todoId)!;
    }
    return { counted: roots.length, completed, totalWeight, completedWeight, progress: totalWeight ? completedWeight / totalWeight : 0 };
  }
}
