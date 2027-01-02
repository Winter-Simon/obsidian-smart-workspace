import { type Projection, hash, HABITS, SETTINGS, WRITING, businessFile } from '../format';
import { emptyState } from '../../todo/transactions';
import { type TodoBase, decodeTodoBase, encodeTodoBase } from '../../todo/checkpoint';
import { LegacyOrderWarnings } from '../../todo/project-replay';
import { projectReplicaCommand, readCommand, type SealedCommand, type TodoCommandReceipt } from '../../todo/store';
import type { MetricDefinition } from '../../todo/metric-evaluator';
import {
  type Conflict,
  type Frontier,
  type Seed,
  type Entry,
  advance,
  digest,
  ordered,
  requireValid,
  visible,
  includes,
} from './protocol';
import { Decisions, decide } from './decisions';
import { mergeTodos, checkTodoEdit } from './todos';
import {
  addWritingCounts,
  checkFileEdit,
  mergeFiles,
  writingIds,
  type CheckedDocuments,
  type FileEdit,
} from './files';
import { validateOrigin } from './journals';

type View = { todos: TodoBase; files: Map<string, string>; conflicts: Conflict[]; noteIds: string[] };
type Writer = { actor: string; head: string; raw: string; noteIds: string[] };
export type Materialized = {
  state: Projection;
  conflicts: Conflict[];
  noteIds: string[];
  verifiedTip: string;
  writers: Writer[];
};
export type TodoEdit = {
  row: Entry;
  event: SealedCommand;
  rule?: MetricDefinition;
  receipt?: TodoCommandReceipt;
};
function start(seed: Seed): View {
  const todos: TodoBase = seed.todo
    ? decodeTodoBase(seed.todo)
    : {
        count: 0,
        through: '',
        state: emptyState(),
        warnings: new LegacyOrderWarnings(),
        rules: [],
        anchors: new Map(),
        retries: new Map(),
      };
  const files = new Map(seed.files);
  return { todos, files, conflicts: [], noteIds: writingIds([], files.get(WRITING)) };
}
function splice(input: string | undefined, row: Entry) {
  const c = row.change;
  requireValid(
    c.kind === 'file' &&
      (input === undefined ? null : hash(input)) === c.previous &&
      c.prefix + c.suffix <= (input?.length ?? 0)
  );
  const next = (input ?? '').slice(0, c.prefix) + c.insert + (c.suffix ? input!.slice(-c.suffix) : '');
  requireValid(next !== input);
  return next;
}
export const stateTip = (seed: Seed, seen: Frontier) => digest([seed.generation, seed.original, seen]);
export const resultId = (view: Materialized) =>
  digest([
    view.state.todoBase ?? null,
    [...view.state.files].sort(([a], [b]) => (a < b ? -1 : 1)),
    view.conflicts,
    view.noteIds,
  ]);

type Snapshot = { seen: Frontier; view: View };
type Recent = Snapshot & { writers: Writer[]; count: number; events: Set<string>; onlyCounts: boolean };
type Remembered = { snapshots: Map<string, Snapshot>; todos: WeakMap<Entry, TodoEdit>; latest?: Recent };
const recent = new WeakMap<Seed, Remembered>();
function memory(seed: Seed): Remembered {
  const cached = recent.get(seed);
  if (cached) return cached;
  const result: Remembered = { snapshots: new Map(), todos: new WeakMap() };
  recent.set(seed, result);
  return result;
}
function remember(cache: Remembered, seen: Frontier, view: View) {
  const key = digest(seen);
  cache.snapshots.delete(key);
  cache.snapshots.set(key, { seen, view });
  while (cache.snapshots.size > 6) cache.snapshots.delete(cache.snapshots.keys().next().value!);
}
function expose(seed: Seed, seen: Frontier, view: View, writers: Writer[]): Materialized {
  const tip = stateTip(seed, seen);
  // The live workspace mutates its own projection after local commits. Never
  // allow those writes to modify an earlier verified branch in this cache.
  const state: Projection = {
    id: seed.workspace,
    tip,
    legacy: null,
    bounded: true,
    revisions: new Set([tip]),
    files: new Map(view.files),
    byId: new Map(),
    commands: [],
    todoBase: view.todos.count ? encodeTodoBase(view.todos) : undefined,
    // The empty history also keys the existing checked checkpoint cache.
    // Inspection and final admission see the same immutable proposal.
    todoHistory: view.todos.count ? new Map() : undefined,
  };
  return {
    state,
    conflicts: structuredClone(view.conflicts),
    noteIds: view.noteIds,
    verifiedTip: tip,
    writers,
  };
}
export function cacheView(view: Materialized) {
  requireValid(view.verifiedTip === view.state.tip);
  const value = {
    version: 4,
    tip: view.state.tip,
    todo: view.state.todoBase ?? null,
    noteIds: view.noteIds,
    writers: view.writers,
    files: [...view.state.files],
    conflicts: view.conflicts,
  };
  return { value, checksum: digest(value) };
}
export function cachedView(
  seed: Seed,
  rows: Entry[],
  seen: Frontier,
  raw: ReturnType<typeof cacheView>
): Materialized {
  const { value, checksum } = raw;
  requireValid(
    value.version === 4 &&
      value.tip === stateTip(seed, seen) &&
      checksum === digest(value) &&
      Array.isArray(value.writers) &&
      value.writers.length <= 6 &&
      value.writers.every((w) => typeof w.raw === 'string' && Array.isArray(w.noteIds)) &&
      Array.isArray(value.noteIds) &&
      value.noteIds.every((k) => typeof k === 'string') &&
      new Set(value.noteIds).size === value.noteIds.length &&
      value.files.every(([path, data]) => businessFile(path) && typeof data === 'string') &&
      Array.isArray(value.conflicts)
  );
  const view: View = {
    todos: value.todo ? decodeTodoBase(value.todo) : start(seed).todos,
    files: new Map(value.files),
    conflicts: value.conflicts,
    noteIds: value.noteIds,
  };
  requireValid(writingIds(value.noteIds, view.files.get(WRITING)).length === value.noteIds.length);
  // Original checksums and complete predecessor chains were read before
  // this optional cache. Never mark unrelated or uncommitted rows verified.
  const cache = memory(seed);
  const events = new Set<string>();
  for (const row of rows)
    if (row.change.kind === 'todo') {
      const event = readCommand(row.change.raw);
      events.add(event.eventId);
      if (!event.observationBase) cache.todos.set(row, { row, event });
    }
  remember(cache, seen, view);
  cache.latest = {
    seen,
    view,
    writers: value.writers,
    count: rows.length,
    events,
    onlyCounts: rows.every(isCount),
  };
  return expose(seed, seen, view, value.writers);
}

const isCount = (e: Entry) => e.change.kind === 'file' && e.change.path === WRITING;
function track(writers: Writer[], row: Entry, head: string, raw: string, noteIds: string[]) {
  const old = writers.findIndex((x) => x.actor === row.actor);
  if (old >= 0) writers.splice(old, 1);
  if (raw.length <= 512 * 1024) writers.push({ actor: row.actor, head, raw, noteIds });
  if (writers.length > 6) writers.shift();
}
function applyFile(
  seed: Seed,
  source: View,
  row: Entry,
  head: string,
  writers: Writer[],
  checked: CheckedDocuments
) {
  const c = row.change;
  requireValid(c.kind === 'file');
  const before = source.files.get(c.path),
    after = splice(before, row);
  // The checks below already parse and validate the complete shape of these
  // two mutable snapshots. Other paths still need their origin constraints.
  if (c.path !== WRITING && c.path !== HABITS) validateOrigin(c.path, after, source.files);
  if (c.path === SETTINGS && before) {
    const old = JSON.parse(before).reminders,
      now = JSON.parse(after).reminders;
    requireValid(digest(old.systemDeliveries) === digest(now.systemDeliveries));
    if (row.actor !== seed.owner) requireValid(digest(old.deliveries) === digest(now.deliveries));
  }
  const writing = checkFileEdit(c.path, before, after, source.conflicts, checked, c.projection === undefined);
  const next = { ...source, files: new Map(source.files) };
  next.files.set(c.path, after);
  if (c.path === WRITING) {
    next.noteIds = writingIds(source.noteIds, writing);
    if (!source.conflicts.length) track(writers, row, head, after, next.noteIds);
  }
  return next;
}

// Fast-forward an exact verified prefix. Arrival order only affects the
// choice of optimization. The immutable chain determines admissibility.
function extend(seed: Seed, entries: readonly Entry[], frontier: Frontier, cache: Remembered) {
  const saved = cache.latest;
  if (!saved || saved.count > entries.length || saved.view.conflicts.length) return;
  for (let i = 0; i < saved.count; i++) {
    const e = entries[i],
      last = saved.seen[e.actor];
    if (!last || e.seq > last[0] || (e.seq === last[0] && e.digest !== last[1])) return;
  }
  let { view, seen, onlyCounts } = saved;
  const checked: CheckedDocuments = {};
  let writingHeads: Map<string, number> | undefined;
  const writers = saved.writers.slice(),
    extra = new Set<string>();
  for (let i = saved.count; i < entries.length; i++) {
    const row = entries[i],
      c = row.change,
      source = digest(row.seen),
      head = digest(advance(row.seen, row));
    onlyCounts &&= isCount(row);
    if (c.kind === 'decision' || (c.projection === undefined && Object.keys(row.seen).length > 1)) return;
    if (source === digest(seen)) {
      if (c.kind === 'file') view = applyFile(seed, view, row, head, writers, checked);
      else {
        const event = readCommand(c.raw);
        requireValid(
          !saved.events.has(event.eventId) && !extra.has(event.eventId) && !view.todos.retries.has(event.eventId),
          'fork'
        );
        extra.add(event.eventId);
        view = { ...view, todos: projectReplicaCommand(view.todos, event, event.request, true) };
      }
    } else {
      if (!isCount(row)) return;
      const writer = writers.find((w) => w.head === source),
        current = view.files.get(WRITING);
      if (!writer || !current || digest(writer.noteIds) !== digest(view.noteIds)) return;
      if (!onlyCounts) {
        // An independent task or habit must not force replay of years of
        // history for one counter. With mixed data, require the exact same
        // writing input AND every earlier writing event in the sender's view.
        if (writer.raw !== current) return;
        if (!writingHeads) {
          writingHeads = new Map();
          for (let j = 0; j < i; j++) {
            const earlier = entries[j];
            if (earlier.change.kind === 'decision') return;
            if (isCount(earlier)) writingHeads.set(earlier.actor, earlier.seq);
          }
        }
        for (const [actor, n] of writingHeads) if ((row.seen[actor]?.[0] ?? 0) < n) return;
      }
      const after = splice(writer.raw, row);
      checkFileEdit(WRITING, writer.raw, after, [], checked);
      const merged = addWritingCounts(current, writer.raw, after);
      if (!merged || (!onlyCounts && merged !== after)) return;
      track(writers, row, head, after, writer.noteIds);
      view = { ...view, files: new Map(view.files).set(WRITING, merged) };
    }
    if (isCount(row)) writingHeads?.set(row.actor, row.seq);
    seen = advance(seen, row);
  }
  if (digest(seen) !== digest(frontier)) return;
  const events = extra.size ? new Set([...saved.events, ...extra]) : saved.events;
  cache.latest = { seen, view, events, onlyCounts, writers, count: entries.length };
  remember(cache, seen, view);
  return expose(seed, seen, view, writers);
}

// Replay each checked command against its declared input first. A memoized
// command is keyed by the immutable, verified local object and its seed, never
// by an incoming filename, actor, timestamp or sequence number alone.
export function derive(seed: Seed, entries: readonly Entry[], frontier: Frontier): Materialized {
  return project(seed, entries, frontier, false);
}

// A pre-fix invitation may legitimately describe the old presentation. Only
// use this isolated replay to verify its checksum, never as a writable view.
export function previewResultId(seed: Seed, entries: readonly Entry[], frontier: Frontier) {
  requireValid(entries.every((e) => e.change.projection === undefined));
  return resultId(project({ ...seed }, entries, frontier, true));
}

function project(seed: Seed, entries: readonly Entry[], frontier: Frontier, previewResult: boolean): Materialized {
  const cache = memory(seed);
  const appended = extend(seed, entries, frontier, cache);
  if (appended) return appended;
  const rows = ordered(entries),
    writers: Writer[] = [];
  const checked: CheckedDocuments = {};
  const root = start(seed),
    todo = new Map<string, TodoEdit>(),
    files = new Map<string, FileEdit>();
  const ids = new Set<string>();
  const scopes = new Map<string, string>();
  const combine = (items: Entry[], preview: boolean): View => {
    const changes: TodoEdit[] = [],
      docs: FileEdit[] = [],
      choices: Entry[] = [];
    for (const e of items) {
      if (e.change.kind === 'todo') changes.push(todo.get(e.digest)!);
      else if (e.change.kind === 'file') docs.push(files.get(e.digest)!);
      else choices.push(e);
    }
    const votes = new Decisions(choices, scopes);
    let baseline = root.todos,
      offset = 0;
    // A previously merged, conflict-free prefix can be reused when every
    // subsequent write explicitly observed it. Keep nontrivial transactions
    // and late branches on the complete replay path.
    if (
      !preview &&
      !choices.length &&
      !docs.length &&
      changes.every(
        (e) =>
          e.event.request.kind === 'create' ||
          (e.event.request.kind === 'patch' &&
            Object.keys(e.event.request.patch).every((k) => ['title', 'description', 'important'].includes(k)))
      )
    ) {
      for (const { seen, view } of cache.snapshots.values()) {
        const size = Object.values(seen).reduce((n, [count]) => n + count, 0);
        if (size <= offset || size > items.length || view.conflicts.length) continue;
        if (!items.slice(0, size).every((e) => includes(seen, e))) continue;
        // Position equality alone does not establish prefix identity.
        if (!Object.values(seen).every(([, hash]) => todo.has(hash))) continue;
        if (
          !items
            .slice(size)
            .every((e) => Object.entries(seen).every(([actor, [n]]) => (e.seen[actor]?.[0] ?? 0) >= n))
        )
          continue;
        baseline = view.todos;
        offset = size;
      }
    }
    const todos = mergeTodos(baseline, changes.slice(offset), votes, preview);
    const documents = mergeFiles(root.files, docs, votes, preview);
    return { todos, ...documents, conflicts: votes.conflicts.sort((a, b) => (a.id < b.id ? -1 : 1)) };
  };
  const prior: Entry[] = [];
  const previous = new Map<string, View>();
  const origins = new Map<string, string>();
  const empty: View = { ...root, files: new Map(root.files) };
  previous.set(digest({}), empty);
  for (const [key, snapshot] of cache.snapshots) previous.set(key, snapshot.view);
  const byEnd = new Map<string, Entry>();
  // An original command references its writer's exact prior view, including
  // old file hashes and carried reminder dates. Never reuse such a multi-PC
  // snapshot as the corrected result, or vice versa. Single-PC prefixes agree.
  const viewKey = (seen: Frontier, preview: boolean) =>
    (preview && Object.keys(seen).length > 1 ? 'preview:' : '') + digest(seen);
  const materialize = (seen: Frontier, preview: boolean): View => {
    const key = viewKey(seen, preview),
      known = previous.get(key);
    if (known) return known;
    // A cold or evicted linear view needs its exact order. Walk back to a
    // cached predecessor or a real branch join before replaying the suffix.
    let cursor = seen;
    const suffix: TodoEdit[] = [];
    while (!previous.has(viewKey(cursor, preview))) {
      const row = byEnd.get(digest(cursor));
      if (!row || row.change.kind !== 'todo') break;
      if ((row.change.projection === undefined) !== preview && Object.keys(row.seen).length > 1) break;
      const fact = todo.get(row.digest);
      if (!fact) break;
      suffix.push(fact);
      cursor = row.seen;
    }
    let view = previous.get(viewKey(cursor, preview)) ?? combine(visible(prior, cursor), preview);
    for (const { event } of suffix.reverse())
      view = { ...view, todos: projectReplicaCommand(view.todos, event, event.request, true) };
    if (!preview) remember(cache, seen, view);
    return view;
  };
  for (const row of rows) {
    const c = row.change;
    const seen = advance(row.seen, row);
    const head = digest(seen);
    byEnd.set(head, row);
    const known = cache.todos.get(row);
    if (known) {
      requireValid(!ids.has(known.event.eventId), 'fork');
      ids.add(known.event.eventId);
      todo.set(row.digest, known);
      prior.push(row);
      continue;
    }
    const preview = c.projection === undefined;
    const source = materialize(row.seen, preview);
    let next: View = { ...source };
    if (c.kind === 'todo') {
      const event = readCommand(c.raw);
      checkTodoEdit(event, source.conflicts, preview);
      requireValid(!ids.has(event.eventId) && !root.todos.retries.has(event.eventId), 'fork');
      ids.add(event.eventId);
      next.todos = projectReplicaCommand(source.todos, event, event.request, true);
      const edit: TodoEdit = { row, event };
      if (event.observationBase && event.request.kind === 'metric-observe') {
        edit.rule = source.todos.state.metrics.get(event.request.metricId)!.definition;
        edit.receipt = next.todos.retries.get(event.eventId)?.receipt;
      }
      todo.set(row.digest, edit);
      cache.todos.set(row, edit);
    } else if (c.kind === 'file') {
      next = applyFile(seed, source, row, head, writers, checked);
      const before = source.files.get(c.path),
        after = next.files.get(c.path)!;
      files.set(row.digest, {
        path: c.path,
        before,
        after,
        row,
        unresolved: !!source.conflicts.length,
        noteIds: c.path === WRITING ? next.noteIds : undefined,
      });
    } else {
      scopes.set(row.digest, decide(source.conflicts, row));
      next = combine([...visible(prior, row.seen), row], preview);
    }
    const old = origins.get(row.actor);
    if (old) previous.delete(old);
    const viewId = viewKey(seen, preview);
    origins.set(row.actor, viewId);
    previous.set(viewId, next);
    prior.push(row);
  }
  const final = materialize(frontier, previewResult);
  remember(cache, frontier, final);
  cache.latest = {
    seen: frontier,
    view: final,
    writers,
    count: rows.length,
    events: ids,
    onlyCounts: rows.every(isCount),
  };
  return expose(seed, frontier, final, writers);
}
