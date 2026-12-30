import { activeProject, implicitProjectScopes, type TodoEffect, TodoConflictError } from './transactions';

export const PROJECT_MEMBERSHIP_VERSION = 13;
type Recorded = TodoEffect & { version: number; eventId: string; parents: string[] };

function hasOrder(event: Recorded, project: string): boolean {
  return event.orders.some(o => 'project' in o && o.project === project);
}

/** Pre-v13 joins were appended at execution time, but were independent in
 * the DAG. A later verified project order records their exact input order.
 * Use that only as a tie-break between implicit arrivals in the same causal
 * past, never as a parent or a substitute for checking the signed effect. */
export function legacyOrderConstraints(events: ReadonlyMap<string, Recorded>, pending: readonly Recorded[]) {
  const required = new Map<string, Set<string>>();
  if (!pending.some(e => e.version < PROJECT_MEMBERSHIP_VERSION && implicitProjectScopes(e).length)) return required;
  for (const event of pending) for (const order of event.orders) {
    if (!('project' in order) || !Array.isArray(order.before) || order.before.length < 2) continue;
    const project = order.project;
    const arrivals = new Map<string, string[]>();
    const covered = new Set<string>();
    const visited = new Set<string>();
    const scan = (parents: string[], seen: Set<string>, visit?: (e: Recorded) => void) => {
      const todo = parents.slice();
      while (todo.length) {
        const id = todo.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const ancestor = events.get(id);
        if (!ancestor) throw new TodoConflictError('Missing Todo command parents');
        visit?.(ancestor);
        todo.push(...ancestor.parents);
      }
    };
    scan(event.parents, visited, ancestor => {
      // Entries already ordered in a previous snapshot cannot be constrained
      // again by a later drag. A departure cancels only that item's old join.
      if (hasOrder(ancestor, project)) scan(ancestor.parents, covered);
      else if (ancestor.version < PROJECT_MEMBERSHIP_VERSION && ancestor.todoId &&
          activeProject(ancestor.after) === project && activeProject(ancestor.before) !== project) {
        const ids = arrivals.get(ancestor.todoId) ?? [];
        ids.push(ancestor.eventId);
        arrivals.set(ancestor.todoId, ids);
      }
    });
    let previous: string | undefined;
    for (const id of order.before) {
      const candidates = (arrivals.get(id) ?? []).filter(e => !covered.has(e));
      if (!candidates.length) continue;
      const older = new Set<string>();
      if (candidates.length > 1) for (const e of candidates) scan(events.get(e)!.parents, older);
      const latest = candidates.filter(e => !older.has(e));
      if (latest.length !== 1) throw new TodoConflictError('Ambiguous legacy Project membership history');
      const next = latest[0];
      if (previous) {
        const deps = required.get(next) ?? new Set<string>();
        deps.add(previous);
        required.set(next, deps);
      }
      previous = next;
    }
  }
  return required;
}

type Arrival = { eventId: string; independent: string[] };
type Entries = Map<string, Arrival>;
/** Remember only unresolved legacy arrivals. No timestamps, file order or
 * confirmation-array order are evidence of a user's original ordering. */
export class LegacyOrderWarnings {
  private readonly projects: Map<string, Entries>;
  constructor(previous?: LegacyOrderWarnings) {
    this.projects = new Map(previous?.projects);
  }
  snapshot() {
    return [...this.projects].filter(([, entries]) => entries.size).map(([project, entries]) =>
      [project, [...entries]] as const);
  }
  static restore(snapshot: ReturnType<LegacyOrderWarnings['snapshot']>, todos: ReadonlyMap<string, TodoEffect['after']>) {
    const result = new LegacyOrderWarnings();
    for (const [project, entries] of snapshot) {
      const arrivals = new Map(entries);
      if (!entries.length || arrivals.size !== entries.length || result.projects.has(project))
        throw new TodoConflictError('Invalid legacy project evidence');
      for (const [id, row] of arrivals) {
        if (activeProject(todos.get(id)) !== project || typeof row.eventId !== 'string' ||
            !Array.isArray(row.independent) || row.independent.some(v => typeof v !== 'string'))
          throw new TodoConflictError('Invalid legacy project arrival');
      }
      result.projects.set(project, arrivals);
    }
    return result;
  }
  observe(event: Recorded, ancestors?: ReadonlySet<string>): void {
    for (const order of event.orders) if ('project' in order && this.projects.has(order.project)) {
      const entries = new Map(this.projects.get(order.project));
      for (const [id, arrival] of entries) if (!ancestors || ancestors.has(arrival.eventId)) entries.delete(id);
      this.projects.set(order.project, entries);
    }
    if (!event.todoId || !implicitProjectScopes(event).length) return;
    const from = activeProject(event.before), to = activeProject(event.after);
    if (from && this.projects.has(from)) {
      const entries = new Map(this.projects.get(from));
      entries.delete(event.todoId);
      this.projects.set(from, entries);
    }
    if (!to || event.version >= PROJECT_MEMBERSHIP_VERSION) return;
    const entries = new Map(this.projects.get(to));
    const independent = [...entries.values()].filter(row => ancestors && !ancestors.has(row.eventId)).map(row => row.eventId);
    entries.set(event.todoId, { eventId: event.eventId, independent });
    this.projects.set(to, entries);
  }
  unresolved(): string[] {
    const ids: string[] = [];
    for (const [project, entries] of this.projects) {
      const present = new Set([...entries.values()].map(entry => entry.eventId));
      if ([...entries.values()].some(entry => entry.independent.some(id => present.has(id)))) ids.push(project);
    }
    return ids.sort();
  }
}
