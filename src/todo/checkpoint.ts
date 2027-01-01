import { restoreChanges } from './changes';
import { createHash } from 'node:crypto';
import { cellValue, packCheckpoint, unpackCheckpoint, type Compact } from './compact-checkpoint';
import { historyList, isIndexedTodo, type TodoHistory, type TodoSnapshot } from './archive';
import { allNodes } from './domain';
import { validateMetricDefinition, type MetricDefinition } from './metric-evaluator';
import { canonical, copy, validId, validateTodo } from './model';
import { LegacyOrderWarnings } from './project-replay';
import { occurrenceKey, seriesVersion, validateSeries } from './series';
import type { SealedCommand, TodoCommandReceipt } from './store';
import { validateTimeBlock } from './time-block';
import { assertState, emptyState, equal, TodoConflictError, writeText, type WriteValue, type TodoState } from './transactions';

// A checkpoint is a complete, versioned state at a verified serial boundary.
// Maintain this list explicitly. A new field on TodoState must be classified.
type Rows = {
  [K in keyof Omit<TodoState, 'writes'>]: TodoState[K] extends Map<string, infer V> ? [string, V][] : never;
};
export type Snapshot = Rows & { writes: [string, [string, string | null][]][] };
// The rule and an exact prefix of the observation ledger reconstruct the
// original receipt. Later corrections append rows and never edit that prefix.
export type ProjectPrefix = { rule: number; count: number };
export type Retry = { id: string; input: string; receipt?: TodoCommandReceipt; project?: ProjectPrefix };
export type TodoBase = {
  count: number;
  through: string;
  state: TodoState;
  warnings: LegacyOrderWarnings;
  rules: MetricDefinition[];
  // Only the single current writer of a compact project observation is
  // needed to bind the next observation to a checked aggregate.
  anchors: Map<string, string>;
  retries: Map<string, Retry>;
};
export type Persisted = {
  format: 1;
  count: number;
  through: string;
  state: Snapshot;
  warnings: ReturnType<LegacyOrderWarnings['snapshot']>;
  rules: MetricDefinition[];
  anchors: [string, string][];
  retries: Retry[];
};
export const RETRY_LIMIT = 128;
export const RECEIPT_BYTES = 32 * 1024;
export const fingerprint = (raw: string) => createHash('sha256').update(raw).digest('hex');
const hex = (x: unknown) => typeof x === 'string' && /^[\da-f]{64}$/.test(x);
const event = (x: unknown): x is string =>
  typeof x === 'string' && /^[A-Za-z0-9._-]{1,200}\/[A-Za-z0-9._-]{1,200}$/.test(x);
function check(test: unknown): asserts test {
  if (!test) throw new TodoConflictError('Invalid Todo checkpoint');
}
function map<V>(rows: [string, V][]): Map<string, V> {
  check(
    Array.isArray(rows) && rows.every((row) => Array.isArray(row) && row.length === 2 && typeof row[0] === 'string')
  );
  const m = new Map(rows);
  check(m.size === rows.length);
  return m;
}
// An observation's write evidence records the writer. Its full immutable
// value is already present in metrics. Only omit byte-identical values.
function observationValues(t: TodoState) {
  const result = new Map<string, string>();
  for (const [id, metric] of t.metrics)
    for (const item of metric.observations)
      result.set(`metric:${id}\0observation:${item.observationId}`, canonical(item));
  return result;
}
function checkedState(s: Snapshot, compact = false): TodoState {
  const t: TodoState = {
    todos: map(s.todos),
    series: map(s.series),
    seriesVersions: map(s.seriesVersions),
    occurrences: map(s.occurrences),
    births: map(s.births),
    orders: map(s.orders),
    deletedOrders: map(s.deletedOrders),
    timeBlocks: map(s.timeBlocks),
    metrics: map(s.metrics),
    deletedTimeBlocks: map(s.deletedTimeBlocks),
    deletedChildren: map(s.deletedChildren),
    heads: map(s.heads),
    ownership: map(s.ownership),
    writes: new Map(),
  };
  check(Object.keys(s).length === Object.keys(emptyState()).length);
  const head = (scope: string) => check(t.heads.has(scope));
  for (const [scope, ids] of t.heads)
    check(scope.length && Array.isArray(ids) && ids.length && ids.every(event) && new Set(ids).size === ids.length);
  const values = observationValues(t);
  for (const [cell, rows] of map(s.writes)) {
    const entries = new Map<string, WriteValue>();
    const [scope,field] = cell.split('\0');
    const root = compact && scope.startsWith('todo:') && (field==='description' || field==='completionUndo')
      ? t.todos.get(scope.slice(5)) : undefined;
    check(cell.includes('\0') && rows.length);
    for (const [writer, raw] of map(rows)) {
      if (raw===null && root && (field==='description' || field==='completionUndo')) {
        check(event(writer) && cell===scope+'\0'+field);
        entries.set(writer,{root,field});
        continue;
      }
      const value = raw === null ? compact ? cellValue(t,values,cell) : values.get(cell) : raw;
      check(event(writer) && typeof value === 'string' && (raw === null || canonical(JSON.parse(value)) === value));
      entries.set(writer, value);
    }
    t.writes.set(cell, entries);
  }
  for (const [id, todo] of t.todos) {
    // An indexed row was previously validated in full; its header is still
    // reconstructed from the very same verified UTF-8 bytes on this device.
    if (!isIndexedTodo(todo)) validateTodo(todo);
    check(id === todo.todoId && todo.deleted === t.deletedOrders.has(id));
    head('todo:' + id);
    for (const node of allNodes(todo)) check(t.ownership.get(node.todoId) === id);
  }
  for (const [id, root] of t.ownership) {
    validId(id);
    check(t.todos.has(root));
  }
  for (const [id, order] of t.deletedOrders)
    check(
      t.todos.get(id)?.deleted &&
        Array.isArray(order.before) &&
        order.before.includes(id) &&
        Array.isArray(order.after) &&
        !order.after.includes(id)
    );
  for (const [id, block] of t.deletedTimeBlocks) {
    validateTimeBlock(block);
    check(id === block.todoId && t.todos.get(id)?.deleted);
  }
  for (const [id, evidence] of t.deletedChildren) {
    check(
      id === evidence.child.todoId &&
        t.ownership.get(id) === evidence.rootId &&
        t.ownership.get(evidence.parentId) === evidence.rootId &&
        event(evidence.removedBy) &&
        Number.isSafeInteger(evidence.index) &&
        evidence.index >= 0 &&
        Array.isArray(evidence.siblingsAfter) &&
        evidence.index <= evidence.siblingsAfter.length &&
        (evidence.invalidated === undefined || evidence.invalidated === true)
    );
    for (const child of allNodes(evidence.child)) check(t.ownership.get(child.todoId) === evidence.rootId);
  }
  for (const [id, series] of t.series) {
    validateSeries(series);
    check(id === series.seriesId && t.seriesVersions.has(seriesVersion(series)));
    head('series:' + id);
  }
  for (const [rev, series] of t.seriesVersions) {
    validateSeries(series);
    check(seriesVersion(series) === rev && t.series.has(series.seriesId));
  }
  for (const [key, id] of t.occurrences) {
    const birth = t.births.get(id);
    const slot = t.todos.get(id)?.occurrence;
    check(slot && key === occurrenceKey(slot.seriesId, slot.originScheduledDate));
    // Materializing the original unscheduled project Todo changes its
    // assignment, it does not issue a second birth for that identity.
    if (!birth) check(t.seriesVersions.get(slot.definitionRevision)?.firstTodoId === id);
    else {
      check(
        birth.occurrence &&
          birth.todoId === id &&
          birth.occurrence.definitionRevision === slot.definitionRevision &&
          key === occurrenceKey(birth.occurrence.seriesId, birth.occurrence.originScheduledDate)
      );
      validateTodo(birth);
    }
  }
  for (const id of t.births.keys()) check(t.todos.get(id)?.occurrence);
  for (const [id, metric] of t.metrics) {
    check(metric.definition.metricId === id);
    head('metric:' + id);
  }
  assertState(t);
  return t;
}
export function encodeTodoBase(base: TodoBase): string {
  const t = base.state;
  const values = observationValues(t);
  const state: Snapshot = {
    todos: [...t.todos],
    series: [...t.series],
    seriesVersions: [...t.seriesVersions],
    occurrences: [...t.occurrences],
    births: [...t.births],
    orders: [...t.orders],
    deletedOrders: [...t.deletedOrders],
    timeBlocks: [...t.timeBlocks],
    metrics: [...t.metrics],
    deletedTimeBlocks: [...t.deletedTimeBlocks],
    deletedChildren: [...t.deletedChildren],
    heads: [...t.heads],
    ownership: [...t.ownership],
    writes: [...t.writes].map(([key, rows]) => [
      key,
      [...rows].map(([writer, raw]) => [writer, values.get(key) === raw ? null : writeText(raw)]),
    ]),
  };
  const data: Persisted = {
    format: 1,
    count: base.count,
    through: base.through,
    state,
    warnings: base.warnings.snapshot(),
    rules: base.rules,
    anchors: [...base.anchors],
    retries: [...base.retries.values()],
  };
  // Serialize the potentially large state exactly once. The digest covers
  // the same complete JSON object a reader reconstructs, minus the seal.
  return sealSnapshot(data);
}
function sealSnapshot(data: Compact | Persisted) {
  const body = JSON.stringify(data);
  return body.slice(0,-1) + ',"checksum":"' + fingerprint(body) + '"}\n';
}
export function encodePortableBase(base: TodoBase, previous:TodoHistory, today:string): TodoSnapshot {
  const {data,history} = packCheckpoint(base, previous, today, observationValues(base.state));
  return { raw:sealSnapshot(data), history };
}
// Scope the reusable checked object to one particular frozen prefix. A
// different raw snapshot or modified page has to pass the full decoder again.
// Plain decodeTodoBase intentionally gives independent objects to tools.
type Admission = {raw:string; pages:string; base:TodoBase; changes?:{delta:string;result:TodoBase}};
const admitted = new WeakMap<TodoHistory,Admission>();
export function admittedTodoBase(raw:string,history?:TodoHistory,delta?:string):TodoBase {
  if (!history) {
    check(!delta);
    return decodeTodoBase(raw);
  }
  const pages = JSON.stringify(historyList(history));
  let slot=admitted.get(history);
  if (slot?.raw!==raw || slot.pages!==pages) {
    slot={raw,pages,base:decodeTodoBase(raw,history)};
    admitted.set(history,slot);
  }
  if (!delta) return slot.base;
  if (slot.changes?.delta!==delta) slot.changes={delta,result:restoreChanges(slot.base,raw,delta)};
  return slot.changes.result;
}

export function decodeTodoBase(raw: string, history:TodoHistory = new Map()): TodoBase {
  const packet = JSON.parse(raw) as (Persisted|Compact) & {checksum:string};
  const compact = packet.format === 2;
  let data: Persisted;
  if (packet.format === 2) {
    const {checksum,...body} = packet;
    check(hex(checksum) && sealSnapshot(body) === raw);
    data = unpackCheckpoint(body,history);
  } else {
    check(packet.format === 1 && !history.size && hex(packet.checksum));
    data = packet;
  }
  const { count, through, warnings, rules, retries } = data;
  check(Number.isSafeInteger(count) && count > 0 && hex(through));
  const state = checkedState(data.state,compact);
  check(Array.isArray(rules));
  for (const def of rules) {
    validateMetricDefinition(def);
    check(def.projectPolicy && state.metrics.has(def.metricId));
  }
  const anchors = map(data.anchors);
  for (const [id, sha] of anchors) {
    const heads = state.heads.get('metric:' + id);
    check(hex(sha) && state.metrics.get(id)?.definition.projectPolicy && heads?.length === 1);
  }
  check(Array.isArray(retries) && retries.length <= RETRY_LIMIT);
  for (const r of retries) {
    check(event(r.id) && hex(r.input) && (!r.receipt || r.receipt.eventId === r.id));
    if (r.project !== undefined) {
      const { rule, count } = r.project;
      check(
        !r.receipt &&
          Number.isSafeInteger(rule) &&
          rules[rule] &&
          Number.isSafeInteger(count) &&
          count >= 0 &&
          count <= state.metrics.get(rules[rule].metricId)!.observations.length
      );
    }
  }
  const result = {
    count,
    through,
    state,
    rules,
    anchors,
    warnings: LegacyOrderWarnings.restore(warnings, state.todos),
    retries: map(retries.map((row) => [row.id, row])),
  };
  // This checks the checksum, canonical layout and the exact round trip
  // through every map. In particular, no omitted or unrecognized fields.
  if (!compact) check(encodeTodoBase(result) === raw);
  return result;
}

export function restoredReceipt(base: TodoBase, retry: Retry): TodoCommandReceipt {
  if (retry.receipt) return copy(retry.receipt);
  check(retry.project);
  const definition = base.rules[retry.project.rule];
  const metricId = definition.metricId;
  const observations = base.state.metrics.get(metricId)!.observations.slice(0, retry.project.count);
  return { eventId: retry.id, metricId, definition: copy(definition), observations: structuredClone(observations) };
}

// A new cut can change current values but may not erase identities, immutable
// observations, series definitions pinned by occurrences or historical rules.
// The asynchronous store can withhold a disputed reading or repeat rule
// only when its exact original is still in the committed, append-only ledger.
// A sequential checkpoint must continue to contain every fact itself.
export function requireTodoContinuity(before: TodoState, rules: MetricDefinition[], after: TodoBase,
  retained?: (fact: string) => boolean) {
  const t = after.state;
  for (const id of before.todos.keys()) check(t.todos.has(id));
  for (const [key, root] of before.ownership) check(t.ownership.get(key) === root);
  for (const [key, slot] of before.occurrences) check(t.occurrences.get(key) === slot);
  for (const [key, birth] of before.births) check(t.births.has(key) && equal(t.births.get(key), birth));
  for (const key of before.seriesVersions.keys()) check(t.seriesVersions.has(key) || retained?.('series/'+key));
  for (const [id, metric] of before.metrics) {
    const next = t.metrics.get(id);
    check(next && (next.definition.ruleRevision >= metric.definition.ruleRevision || retained?.(canonical(metric.definition))));
    const observations = new Map(next.observations.map((o) => [o.observationId, o]));
    for (const row of metric.observations)
      check((observations.has(row.observationId) && equal(observations.get(row.observationId), row)) ||
        retained?.(canonical(row)));
  }
  const knownRules = new Set(after.rules.map((r) => canonical(r)));
  for (const rule of rules) check(knownRules.has(canonical(rule)) || retained?.(canonical(rule)));
}

// Cold receipt validation has no live TodoStore. Check immutable facts in
// its confirmed suffix directly, including commands superseded in every head.
export function requireCoveredCommands(prior: string | undefined, suffix: readonly string[], raw: string,
  previousHistory?:TodoHistory, nextHistory?:TodoHistory, priorDelta?:string, nextDelta?:string) {
  const next = admittedTodoBase(raw,nextHistory,nextDelta);
  const base = prior ? admittedTodoBase(prior,previousHistory,priorDelta) : undefined;
  if (base) requireTodoContinuity(base.state, base.rules, next);
  const count = (base?.count ?? 0) + suffix.length;
  check(next.count >= count && next.count > (base?.count ?? 0));
  let through = base?.through ?? '';
  const rules = new Set(next.rules.map((r) => canonical(r)));
  const observations = new Map(
    [...next.state.metrics].map(([id, m]) => [id, new Map(m.observations.map((o) => [o.observationId, o]))])
  );
  const effect = (part: import('./transactions').TodoEffect) => {
    if (part.after) {
      const id = part.after.todoId;
      check(next.state.todos.has(id));
      for (const child of allNodes(part.after)) check(next.state.ownership.get(child.todoId) === id);
    }
    if (part.series) check(next.state.seriesVersions.has(seriesVersion(part.series.after)));
    for (const state of [part.metric, ...(part.occurrenceMetrics ?? [])])
      if (state) {
        const saved = observations.get(state.metricId);
        check(saved);
        for (const row of state.after.observations)
          check(saved.has(row.observationId) && equal(row, saved.get(row.observationId)));
      }
    part.smartFocusCleanup?.forEach(effect);
  };
  for (const line of suffix) {
    const command = JSON.parse(line) as SealedCommand;
    if (next.count === count) through = fingerprint(through + '/' + command.sha256);
    effect(command);
    const request = command.request;
    if ('definition' in request && request.definition?.projectPolicy) check(rules.has(canonical(request.definition)));
    if ('observation' in request && request.observation) {
      const { observation } = request;
      const saved = observations.get(observation.metricId)?.get(observation.observationId);
      check(saved && equal(saved, observation));
    }
  }
  if (next.count === count) check(next.through === through);
}
