import { TodoConflictError } from './transactions';

interface ReplayCommand {
  eventId: string;
  parents: readonly string[];
}

/** The store supplies unique commands in ascending event ID order. Project
 * constraints affect replay order only. They are never causal parents. */
export function replayOrder<T extends ReplayCommand>(
  byId: readonly T[],
  known: ReadonlySet<string>,
  constraints: ReadonlyMap<string, ReadonlySet<string>>
): readonly T[] {
  if (!byId.length) return byId;
  if (byId.length === 1 && !constraints.size) {
    if (!byId[0].parents.every(id => known.has(id))) throw new TodoConflictError('Missing or cyclic Todo command parents');
    return byId;
  }
  // A min-heap of positions preserves the original first-ready tie break,
  // even if releasing a child makes a lower ID eligible immediately.
  const ready: number[] = [];
  function offer(index: number): void {
    let pos = ready.length;
    while (pos > 0) {
      const parent = (pos - 1) >>> 1;
      if (ready[parent] <= index) break;
      ready[pos] = ready[parent];
      pos = parent;
    }
    ready[pos] = index;
  }
  function take(): number {
    const first = ready[0], last = ready.pop()!;
    if (!ready.length) return first;
    let pos = 0;
    while (2 * pos + 1 < ready.length) {
      let child = 2 * pos + 1;
      if (child + 1 < ready.length && ready[child + 1] < ready[child]) child++;
      if (last <= ready[child]) break;
      ready[pos] = ready[child];
      pos = child;
    }
    ready[pos] = last;
    return first;
  }

  const pending = new Uint32Array(byId.length);
  const dependents = new Map<string, number[]>();
  for (let i = 0; i < byId.length; i++) {
    const { eventId, parents } = byId[i];
    const extra = constraints.get(eventId);
    for (const parent of extra ? new Set([...parents, ...extra]) : parents) {
      if (known.has(parent)) continue;
      pending[i]++;
      const children = dependents.get(parent);
      if (children) children.push(i);
      else dependents.set(parent, [i]);
    }
    if (!pending[i]) offer(i);
  }
  const ordered: T[] = [];
  while (ready.length) {
    const event = byId[take()];
    ordered.push(event);
    for (const child of dependents.get(event.eventId) ?? []) {
      pending[child]--;
      if (!pending[child]) offer(child);
    }
  }
  if (ordered.length !== byId.length) throw new TodoConflictError('Missing or cyclic Todo command parents');
  return ordered;
}
