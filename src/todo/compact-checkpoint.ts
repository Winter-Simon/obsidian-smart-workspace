import { allNodes, completionFacts } from './domain';
import { canonical, TODO_FIELDS, validateTodo, type Todo } from './model';
import { writeText, type TodoState } from './transactions';
import type { Persisted, Retry, Snapshot, TodoBase } from './checkpoint';
import { historyList, partitionTodos, readHistory, type HistoryList, type TodoHistory } from './archive';

// A numeric writer refers to its exact current value. Where a prior writer
// has a different value (e.g. merged list order), retain the original bytes.
// Event identities, competing heads and ABA evidence are never dropped.
type Writer = number | [number, string];
type PackedState = Omit<Snapshot, 'todos' | 'heads' | 'writes'> & {
  todos: [number, Todo][];
  heads: [string, number[]][];
  writes: [string, Writer[]][];
};
type TodoRetry = { id: string; input: string; todoId: string; patch: Partial<Todo>; absent: string[] };
export type Compact = Omit<Persisted, 'format' | 'state' | 'retries'> & {
  format: 2;
  history: HistoryList;
  events: string[];
  state: PackedState;
  retries: (Retry | TodoRetry)[];
};
function requireValue(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid Todo snapshot reference');
}

export function cellValue(t: TodoState, values: ReadonlyMap<string, string>, key: string): string | undefined {
  const direct = values.get(key);
  if (direct !== undefined) return direct;
  const pos = key.indexOf('\0');
  const scope = key.slice(0, pos),
    field = key.slice(pos + 1);
  const id = scope.slice(scope.indexOf(':') + 1);
  if (field === 'order') {
    const ids = t.orders.get(scope.startsWith('date:') ? id : scope);
    if (ids) return JSON.stringify(ids);
  }
  if (scope.startsWith('todo:')) {
    const root = t.todos.get(id);
    if (!root) return;
    if (field === 'birth') {
      const birth = t.births.get(id);
      return birth && canonical(birth);
    }
    if (field === 'location') return canonical([root.scheduledDate, root.projectId]);
    if (field === 'occurrence-result' && root.occurrence)
      return canonical({ facts: completionFacts(root, true), skippedAt: root.occurrence.skippedAt });
    if ((TODO_FIELDS as readonly string[]).includes(field)) return canonical(root[field as keyof Todo] ?? null);
  }
  if (field === 'definition') {
    const definition = scope.startsWith('series:')
      ? t.series.get(id)
      : scope.startsWith('metric:')
        ? t.metrics.get(id)?.definition
        : undefined;
    if (definition) return canonical(definition);
  }
  if (scope.startsWith('time-block:') && ['startMinute', 'endMinute', 'timeZone', 'updatedAt'].includes(field)) {
    const block = t.timeBlocks.get(id);
    return canonical(block?.[field as keyof typeof block] ?? null);
  }
}

// A retry is tied to the immutable state at this exact cut. A later cut
// recomputes the diff, so saved returns never follow a future edit.
export function packRetry(row: Retry, todos: ReadonlyMap<string, Todo>): Retry | TodoRetry {
  const receipt = row.receipt;
  if (!receipt || !('todo' in receipt)) return row;
  const current = todos.get(receipt.todoId);
  if (!current) return row;
  if (current === receipt.todo) return { id: row.id, input: row.input, todoId: receipt.todoId, patch: {}, absent: [] };
  const patch: Partial<Todo> = {},
    absent: string[] = [];
  for (const field of TODO_FIELDS) {
    const prior = receipt.todo[field],
      value = current[field];
    if (prior === value) continue;
    if (prior === undefined) absent.push(field);
    else if (value === undefined || canonical(value) !== canonical(prior)) Object.assign(patch, { [field]: prior });
  }
  return { id: row.id, input: row.input, todoId: receipt.todoId, patch, absent };
}
export function expandRetry(row: Retry | TodoRetry, todos: ReadonlyMap<string, Todo>): Retry {
  if (!('todoId' in row)) {
    requireValue(
      Object.keys(row).every(key => ['id', 'input', 'receipt', 'project'].includes(key)) &&
        (!row.receipt || !('todo' in row.receipt)) &&
        (!row.project || (Object.keys(row.project).length === 2 && !row.receipt))
    );
    return row;
  }
  const { id, input, todoId, patch, absent } = row;
  const current = todos.get(todoId);
  requireValue(
    current &&
      Object.keys(row).length === 5 &&
      patch &&
      typeof patch === 'object' &&
      !Array.isArray(patch) &&
      Array.isArray(absent)
  );
  const keys = [...Object.keys(patch), ...absent];
  requireValue(
    new Set(keys).size === keys.length &&
      keys.every(k => (TODO_FIELDS as readonly string[]).includes(k) && k !== 'todoId')
  );
  const todo = Object.keys(patch).length || absent.length ? { ...current, ...patch } : current;
  for (const key of absent) delete todo[key as keyof Todo];
  if (keys.length) validateTodo(todo);
  return { id, input, receipt: { eventId: id, todoId, todo } };
}

export function packCheckpoint(
  base: TodoBase,
  previous: TodoHistory,
  today: string,
  observations: Map<string, string>
) {
  const t = base.state;
  const { active, archived, history } = partitionTodos(t, previous, today);
  const refs = new Map<string, number>();
  const ref = (event: string) => {
    let n = refs.get(event);
    if (n === undefined) {
      n = refs.size;
      refs.set(event, n);
    }
    return n;
  };
  const heads: PackedState['heads'] = [];
  for (const [scope, ids] of t.heads) {
    if (scope.startsWith('todo:') && archived.has(scope.slice(5))) continue;
    heads.push([scope, ids.map(ref)]);
  }
  const writes: PackedState['writes'] = [];
  for (const [key, rows] of t.writes) {
    writes.push([
      key,
      [...rows].map(([writer, raw]) => {
        if (typeof raw !== 'string' && t.todos.get(raw.root.todoId) === raw.root) return ref(writer);
        const value = writeText(raw);
        return cellValue(t, observations, key) === value ? ref(writer) : [ref(writer), value];
      }),
    ]);
  }
  // Active and archived roots already reserve their own ids and descendants.
  // Detached identities still have to remain unavailable to new tasks.
  const ownership = new Map(t.ownership);
  for (const root of t.todos.values())
    for (const node of allNodes(root)) {
      requireValue(ownership.get(node.todoId) === root.todoId);
      ownership.delete(node.todoId);
    }
  const state: PackedState = {
    todos: active,
    series: [...t.series],
    seriesVersions: [...t.seriesVersions],
    occurrences: [...t.occurrences],
    births: [...t.births].filter(([id]) => !archived.has(id)),
    orders: [...t.orders],
    deletedOrders: [...t.deletedOrders],
    timeBlocks: [...t.timeBlocks].filter(([id]) => !archived.has(id)),
    metrics: [...t.metrics],
    deletedTimeBlocks: [...t.deletedTimeBlocks],
    deletedChildren: [...t.deletedChildren].filter(([, row]) => !archived.has(row.rootId)),
    heads,
    ownership: [...ownership],
    writes,
  };
  const data: Compact = {
    format: 2,
    count: base.count,
    through: base.through,
    history: historyList(history),
    events: [...refs.keys()],
    state,
    warnings: base.warnings.snapshot(),
    rules: base.rules,
    anchors: [...base.anchors],
    retries: [...base.retries.values()].map(row => packRetry(row, t.todos)),
  };
  return { data, history };
}

export function unpackCheckpoint(data: Compact, history: TodoHistory): Persisted {
  requireValue(JSON.stringify(historyList(history)) === JSON.stringify(data.history));
  const { events, state: s } = data;
  const pairs = (value: unknown) => Array.isArray(value) && value.every(row => Array.isArray(row) && row.length === 2);
  requireValue(
    Object.keys(data).length === 10 &&
      Array.isArray(events) &&
      new Set(events).size === events.length &&
      pairs(s.heads) &&
      pairs(s.writes) &&
      pairs(s.todos) &&
      Array.isArray(data.retries)
  );
  const seen = new Set<number>();
  const ref = (i: number) => {
    requireValue(Number.isSafeInteger(i) && i >= 0 && i < events.length);
    if (!seen.has(i)) {
      requireValue(i === seen.size);
      seen.add(i);
    }
    return events[i];
  };
  const heads: Snapshot['heads'] = s.heads.map(([key, ids]) => [key, ids.map(ref)]);
  const writes: Snapshot['writes'] = s.writes.map(([key, rows]) => [
    key,
    rows.map(item => {
      if (typeof item === 'number') return [ref(item), null];
      requireValue(Array.isArray(item) && item.length === 2 && typeof item[1] === 'string');
      return [ref(item[0]), item[1]];
    }),
  ]);
  requireValue(seen.size === events.length);
  let last = -1;
  for (const [position] of s.todos) {
    requireValue(Number.isSafeInteger(position) && position > last);
    last = position;
  }
  const byPosition = new Map<number, Todo>(s.todos);
  requireValue(byPosition.size === s.todos.length);
  for (const [path, bytes] of history) {
    for (const row of readHistory(path, bytes)) {
      const { todo, position, birth, removed, block, revision } = row;
      requireValue(!byPosition.has(position));
      byPosition.set(position, todo);
      heads.push(['todo:' + todo.todoId, revision]);
      if (birth) s.births.push([todo.todoId, birth]);
      if (block) s.timeBlocks.push([todo.todoId, block]);
      if (removed) for (const item of removed) s.deletedChildren.push([item.child.todoId, item]);
    }
  }
  const todos: Snapshot['todos'] = [];
  for (let i = 0; i < byPosition.size; i++) {
    const todo = byPosition.get(i);
    requireValue(todo);
    todos.push([todo.todoId, todo]);
    for (const node of allNodes(todo)) s.ownership.push([node.todoId, todo.todoId]);
  }
  const lookup = new Map(todos);
  return {
    format: 1,
    count: data.count,
    through: data.through,
    state: { ...s, todos, heads, writes },
    warnings: data.warnings,
    rules: data.rules,
    anchors: data.anchors,
    retries: data.retries.map(row => expandRetry(row, lookup)),
  };
}
