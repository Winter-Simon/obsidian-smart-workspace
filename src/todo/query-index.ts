import { copy, nodeProgress, type Todo, type TodoChild } from './model';
import { orderKey } from './order';

export interface TodoFilter { date?: string | null; projectId?: string | null; includeCompleted?: boolean; includeSkipped?: boolean; }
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
  private projects = new Map<string | null, Set<string>>();
  private nodes = new Map<string, IndexedNode>();
  private progress = new Map<string, number>();
  private ranks = new Map<string, Map<string, number>>();

  private addRoot(root: Todo): void {
    this.roots.set(root.todoId, root);
    this.progress.set(root.todoId, nodeProgress(root));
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
      add(index.projects, todo.projectId, todo.todoId);
    }
    for (const [scope, ids] of orders)
      index.ranks.set(scope, new Map(ids.map((id, i) => [id, i])));
    return index;
  }

  withChange(before: Todo | null, after: Todo | null, orders: readonly { key: string; after: string[] }[]): TodoQueryIndex {
    const next = new TodoQueryIndex();
    next.roots = new Map(this.roots); next.dates = new Map(this.dates); next.projects = new Map(this.projects);
    next.nodes = new Map(this.nodes); next.progress = new Map(this.progress); next.ranks = new Map(this.ranks);
    const bucket = (map: Map<string | null, Set<string>>, key: string | null, id: string, add: boolean): void => {
      const set = new Set(map.get(key)); if (add) set.add(id); else set.delete(id);
      if (set.size) map.set(key, set); else map.delete(key);
    };
    const removeNodes = (node: TodoChild): void => { next.nodes.delete(node.todoId); node.children.forEach(removeNodes); };
    if (before && !before.deleted) {
      next.roots.delete(before.todoId); next.progress.delete(before.todoId); removeNodes(before);
      bucket(next.dates, before.scheduledDate, before.todoId, false); bucket(next.projects, before.projectId, before.todoId, false);
    }
    if (after && !after.deleted) {
      next.addRoot(after);
      bucket(next.dates, after.scheduledDate, after.todoId, true); bucket(next.projects, after.projectId, after.todoId, true);
    }
    for (const order of orders) next.ranks.set(order.key, new Map(order.after.map((id, i) => [id, i])));
    return next;
  }
  private selected(filter: TodoFilter): Todo[] {
    const date = filter.date === undefined ? null : this.dates.get(filter.date) ?? new Set<string>();
    const project = filter.projectId === undefined ? null : this.projects.get(filter.projectId) ?? new Set<string>();
    const ids = date && project ? (date.size <= project.size ? date : project) : date ?? project ?? this.roots.keys();
    const result: Todo[] = [];
    for (const id of ids) {
      if (date && !date.has(id) || project && !project.has(id)) continue;
      const todo = this.roots.get(id)!;
      if (todo.occurrence?.skippedAt && filter.includeSkipped !== true) continue;
      if (filter.includeCompleted !== false || !todo.completed) result.push(todo);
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
