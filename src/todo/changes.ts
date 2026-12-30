import { createHash } from 'node:crypto';
import { hasArchiveChanges, type TodoHistory, type TodoSnapshot } from './archive';
import { expandRetry, packRetry } from './compact-checkpoint';
import type { TodoBase, Retry } from './checkpoint';
import { canonical, TODO_FIELDS, validateTodo, validId, type Todo } from './model';
import { forkTable } from './snapshot-map';
import { effectScopes, equal, implicitProjectScopes, writeText, type TodoEffect } from './transactions';

// One replaceable first line of todos.jsonl. Never a chain of changes.
// It references the original todos.json, with the same immutable history.
// Only edits which cannot affect other roots or tables can use this form.
export const CHANGE_HEADER = '{"changes":1,';
export const MAX_CHANGE_BYTES = 96 * 1024;
const MAX_ROOTS = 128;
const editable = new Set<string>([
  'title',
  'description',
  'important',
  'estimatedMinutes',
  'reminderAt',
  'weight',
  'completed',
  'completedAt',
  'manualActualMinutes',
]);
type Change = {
  todoId: string;
  fields: Partial<Todo>;
  absent: string[];
  revision: string;
  writers: [string, string][];
};
type Changes = {
  changes: 1;
  base: string;
  count: number;
  through: string;
  roots: Change[];
  retries: ReturnType<typeof packRetry>[];
};
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const original = new WeakMap<TodoBase, { base: TodoBase; ids: string[] }>();
const digests = new WeakMap<TodoBase, { raw: string; digest: string }>();
function digest(base: TodoBase, raw: string) {
  const previous = digests.get(base);
  if (previous?.raw === raw) return previous.digest;
  const digest = hash(raw);
  digests.set(base, { raw, digest });
  return digest;
}
function seal(body: Changes) {
  const text = JSON.stringify(body);
  return text.slice(0, -1) + ',"checksum":"' + hash(text) + '"}\n';
}
function simple(todo?: Todo | null): todo is Todo {
  return !!todo && !todo.deleted && !todo.occurrence && !todo.quantity && !todo.completionUndo && !todo.children.length;
}

export function foldChanges(
  raw: string,
  previous: TodoBase,
  next: TodoBase,
  events: Iterable<TodoEffect>,
  history: TodoHistory,
  today: string
): TodoSnapshot | undefined {
  if (!raw.startsWith('{"format":2,') || Buffer.byteLength(raw) < 1024 * 1024) return;
  const known = original.get(previous);
  const base = known?.base ?? previous;
  const ids = new Set(known?.ids);
  for (const effect of events) {
    if (
      !effect.todoId ||
      !simple(effect.before) ||
      !simple(effect.after) ||
      effect.orders.length ||
      effect.timeBlock ||
      effect.todoScopes ||
      effect.metric ||
      effect.series ||
      effect.occurrenceMetrics ||
      effect.smartFocusCleanup ||
      effectScopes(effect).length !== 1 ||
      implicitProjectScopes(effect).length
    )
      return;
    for (const field of TODO_FIELDS)
      if (!editable.has(field) && !equal(effect.before[field] ?? null, effect.after[field] ?? null)) return;
    ids.add(effect.todoId);
  }
  if (!ids.size || ids.size > MAX_ROOTS || hasArchiveChanges(base.state, next.state, today)) return;
  const roots: Change[] = [];
  for (const todoId of ids) {
    const before = base.state.todos.get(todoId),
      after = next.state.todos.get(todoId);
    const heads = next.state.heads.get('todo:' + todoId);
    if (!simple(before) || !simple(after) || heads?.length !== 1) return;
    const fields: Partial<Todo> = {},
      absent: string[] = [],
      writers: Change['writers'] = [];
    for (const field of TODO_FIELDS) {
      if (!editable.has(field)) continue;
      const key = 'todo:' + todoId + '\0' + field;
      const rows = next.state.writes.get(key),
        prior = base.state.writes.get(key);
      const changed = !Object.is(before[field], after[field]);
      if (!changed && rows === prior) continue;
      if (rows?.size !== 1) return;
      const [writer, value] = rows.entries().next().value!;
      if (writeText(value) !== canonical(after[field] ?? null)) return;
      writers.push([field, writer]);
      if (changed) {
        if (after[field] === undefined) absent.push(field);
        else Object.assign(fields, { [field]: after[field] });
      }
    }
    roots.push({ todoId, fields, absent, revision: heads[0], writers });
  }
  const delta = seal({
    changes: 1,
    base: digest(base, raw),
    count: next.count,
    through: next.through,
    roots,
    retries: [...next.retries.values()].map(row => packRetry(row, next.state.todos)),
  });
  if (Buffer.byteLength(delta) > MAX_CHANGE_BYTES) return;
  return { raw, history, delta };
}
function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid Todo changes');
}
const event = (id: string) => typeof id === 'string' && /^[A-Za-z0-9._-]{1,200}\/[A-Za-z0-9._-]{1,200}$/.test(id);
export function restoreChanges(base: TodoBase, raw: string, delta: string): TodoBase {
  check(
    raw.startsWith('{"format":2,') && delta.startsWith(CHANGE_HEADER) && Buffer.byteLength(delta) <= MAX_CHANGE_BYTES
  );
  const { checksum, ...body } = JSON.parse(delta) as Changes & { checksum: string };
  check(
    typeof checksum === 'string' &&
      seal(body) === delta &&
      Object.keys(body).length === 6 &&
      body.changes === 1 &&
      body.base === digest(base, raw) &&
      Number.isSafeInteger(body.count) &&
      body.count > base.count &&
      typeof body.through === 'string' &&
      /^[0-9a-f]{64}$/.test(body.through) &&
      Array.isArray(body.roots) &&
      body.roots.length &&
      body.roots.length <= MAX_ROOTS
  );
  const state = {
    ...base.state,
    todos: forkTable(base.state.todos),
    heads: forkTable(base.state.heads),
    writes: forkTable(base.state.writes),
  };
  const ids = new Set<string>();
  for (const change of body.roots) {
    const { todoId, fields, absent, revision, writers } = change;
    validId(todoId);
    const before = base.state.todos.get(todoId);
    check(
      Object.keys(change).length === 5 &&
        !ids.has(todoId) &&
        simple(before) &&
        event(revision) &&
        fields &&
        typeof fields === 'object' &&
        !Array.isArray(fields) &&
        Array.isArray(absent) &&
        Array.isArray(writers)
    );
    ids.add(todoId);
    const updated = { ...before, ...fields };
    const edited = [...Object.keys(fields), ...absent];
    check(new Set(edited).size === edited.length && edited.every(key => editable.has(key)));
    for (const key of absent) delete updated[key as keyof Todo];
    validateTodo(updated);
    const seen = new Set<string>();
    for (const row of writers) {
      check(Array.isArray(row) && row.length === 2);
      const [key, id] = row;
      check(editable.has(key) && !seen.has(key) && event(id));
      seen.add(key);
      state.writes.set('todo:' + todoId + '\0' + key, new Map([[id, canonical(updated[key as keyof Todo] ?? null)]]));
    }
    check(edited.every(key => seen.has(key)));
    state.todos.set(todoId, updated);
    state.heads.set('todo:' + todoId, [revision]);
  }
  check(Array.isArray(body.retries) && body.retries.length <= 128);
  const retries = new Map<string, Retry>();
  for (const row of body.retries) {
    const r = expandRetry(row, state.todos);
    check(
      !retries.has(r.id) &&
        event(r.id) &&
        typeof r.input === 'string' &&
        /^[0-9a-f]{64}$/.test(r.input) &&
        (!r.receipt || r.receipt.eventId === r.id)
    );
    if (r.project || (r.receipt && !('todo' in r.receipt))) {
      const previous = base.retries.get(r.id);
      check(previous && equal(r, previous));
    }
    retries.set(r.id, r);
  }
  const result = { ...base, count: body.count, through: body.through, state, retries };
  original.set(result, { base, ids: [...ids] });
  return result;
}
