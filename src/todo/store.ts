import { foldChanges } from './changes';
import { todayDateOnly } from '../utils/date';
import { mayHaveNoteLinks, hasArchiveChanges, type TodoHistory, type TodoSnapshot } from './archive';
import { admittedTodoBase, encodePortableBase, encodeTodoBase, fingerprint, RECEIPT_BYTES, RETRY_LIMIT, requireTodoContinuity,
  restoredReceipt, type ProjectPrefix, type Retry, type TodoBase } from './checkpoint';
import { trimCache } from "../utils/bounded-cache";
import { createHash } from 'node:crypto';
import { validSmartFocusId } from '../focus/smart-focus-strategy';
import { canonical, copy, validateTodo, validDate, validId, type NewTodoChild, type TodoChildPatch, type NewTodo, type Todo, type TodoPatch } from './model';
import { TodoQueryIndex, type TodoFilter, type TodoNodeProjection, type TodoProgressSummary } from './query-index';
import { pathToNode, allNodes } from './domain';
import { TodoConflictError, emptyState, equal, buildEffect, mergeEffect, mergeVerifiedEffect, advanceHeads, primaryScope, assertState, tryApplyRootEdit,
  effectScopes, scopeParents, requestLocks, type TodoRequest, type TodoEffect, type TodoState, type EntityRequest, type SeriesRequest } from './transactions';
import { occurrenceKey, todoOccurrenceStatus, validateSeries, TODO_QUANTITY_RECURRENCE_VERSION, type TodoSeries, type TodoSeriesPatch } from './series';
import { orderKey, orderScopeId, projectOrderScope } from './order';
import { replayOrder } from './replay-order';
import { implicitProjectScopes } from './transactions';
import { legacyOrderConstraints, LegacyOrderWarnings, PROJECT_MEMBERSHIP_VERSION } from './project-replay';
import { findTimeBlockConflicts, validateTimeBlock, type TimeBlock, type TimeBlockConflict } from './time-block';
import { evaluateMetric, validateMetricDefinition, type MetricDefinition, type MetricEvaluation, type MetricObservation } from './metric-evaluator';
import { buildSmartFocusCleanupEffect, smartFocusCleanupScope, type SmartFocusResourceCleanupRequest } from './transactions';
import type { MetricAggregateState } from './transactions';
export { TodoConflictError } from './transactions';
export type { Todo, NewTodo, TodoPatch, NewTodoChild, TodoChildPatch } from './model';
export type { TodoSeries, TodoSeriesPatch } from './series';
export const TODO_COMMAND_VERSION = 4;
/** New atomic intents use v5: old v4 readers fail closed. */
export const TODO_ATOMIC_COMMAND_VERSION = 5;
export const TODO_METRIC_COMMAND_VERSION = 6;
/** Child topology changes that hide quantity display are immutable v7 intents. */
export const TODO_QUANTITY_TOPOLOGY_COMMAND_VERSION = 7;
/** Quantity-unit corrections are explicit v8 metric revisions; v6 metric history remains replayable. */
export const TODO_QUANTITY_UNIT_CORRECTION_COMMAND_VERSION = 8;
/** v9 preserves the two-level topology and the historical root-only quantity rules. */
export const TODO_ROOT_QUANTITY_COMMAND_VERSION = 9;
/** v10 quantity writes support both root and direct child leaves. */
export const TODO_LEAF_QUANTITY_COMMAND_VERSION = 10;
/** One verified maintenance event for all rule changes caused by deleting a registered resource. */
export const TODO_SMART_FOCUS_CLEANUP_COMMAND_VERSION = 11;
/** One project observation with its original rule, ID and causal parent. */
const PROJECT_OBSERVATION_VERSION = 14;

/** append must never replace another payload with the same eventId. */
export interface TodoAppendOptions {
  /** Refuse a late external authority change rather than confirm against a different base. */
  verifiedBase?: readonly string[];
  /** Only the already verified prefix may become a new checkpoint. */
  checkpoint?: () => string | TodoSnapshot;
  /** Recheck the caller's business guard after any asynchronous admission checks, before reserve. */
  assertAllowed?: () => void;
}
export interface TodoCommandLog {
  readAll(): Promise<readonly string[]>;
  readCheckpoint?(): string | undefined;
  readHistory?(): TodoHistory | undefined;
  readChanges?(): string | undefined;
  verifySuccessor?(next: TodoCommandLog): void | ((fact: string) => boolean);
  append(eventId: string, content: string): Promise<void>;
  /** Return the full log snapshot from the append's durable verification. */
  appendAndRead?(eventId: string, content: string, options?: TodoAppendOptions): Promise<readonly string[]>;
  /** Finish durable acknowledgement after an append whose result was lost. No new business command. */
  confirmAppend?(eventId: string, content: string): Promise<void>;
}
export interface TodoRefreshStats { sourceCommands: number; decodedCommands: number; appliedCommands: number; historicalCommands: number; ancestorVisits: number; causalSnapshots: number; }
export interface TodoMutationPolicy {
  isDateLocked(date: string): boolean;
  /** Explicit isolated/test capability. Production requires a separate multi-client write fence. */
  allowAtomicV5?: boolean;
  metricWritesDisabled?: boolean;
  /** Only the JSON workspace may issue parent-bound project observations. */
  compactProjectObservations?: boolean;
}
/** Admission guard for membership writes queued alongside UI drops. */
export type TodoOrderExpectations = Record<string, string[]>;
interface Command extends TodoEffect {
  version: 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
  /** v14 stores a single observation and binds it to one exact prior event. */
  observationBase?: string;
  /** v13 fences old readers while preserving the intent's original replay rules. */
  intentVersion?: 4 | 5 | 10 | 12;
  eventId: string;
  deviceId: string;
  commandId: string;
  parents: string[];
  expectedHeads: string[] | null;
  expectedScheduleHeads?: Record<string, string[]>;
  expectedOrderHeads?: TodoOrderExpectations;
  request: TodoRequest | SmartFocusResourceCleanupRequest;
}
export interface SealedCommand extends Command { sha256: string; }
export interface TodoReceipt { eventId: string; todoId: string; todo: Todo; }
export interface TodoOrderReceipt { eventId: string; date: string; ids: string[]; }
export interface TodoUnscheduledOrderReceipt { eventId: string; projectId: string | null; ids: string[]; }
export interface TodoProjectOrderReceipt { eventId: string; projectId: string; ids: string[]; }
export interface TodoSeriesReceipt { eventId: string; seriesId: string; series: TodoSeries; }
export interface MetricReceipt { eventId: string; metricId: string; definition: MetricDefinition; observations: MetricObservation[]; }
export type TodoCommandReceipt = TodoReceipt | TodoOrderReceipt | TodoSeriesReceipt | TodoUnscheduledOrderReceipt | TodoProjectOrderReceipt | MetricReceipt;
type Receipt = TodoCommandReceipt;
const digest = (value: unknown): string => createHash('sha256').update(canonical(value)).digest('hex');

/** Admission guard for new commands. Historical events are replayed against
 * their original signed effects and are never reinterpreted by this function. */
function assertNewQuantityTopology(state: TodoState, request: TodoRequest, effect: TodoEffect): void {
  const ownerMetric = (id: string) => [...state.metrics.values()].some(item =>
    item.definition.owner.kind === 'todo' && item.definition.owner.todoId === id);
  const opening = (request.kind === 'create' || request.kind === 'project-create' || request.kind === 'add-child')
    ? request.initialQuantityMetric : request.kind === 'metric-create' ? request.definition : null;
  const metricOwner = effect.metric?.after.definition.owner;
  if (metricOwner?.kind === 'todo') {
    const ownerId = metricOwner.todoId;
    const root = effect.after ?? state.todos.get(state.ownership.get(ownerId) ?? ownerId);
    const path = root && !root.deleted ? pathToNode(root, ownerId) : [];
    const owner = path.at(-1);
    if (!owner || path.length > 2 || opening && (owner.children.length || owner.quantity))
      throw new TodoConflictError('数量指标只能由没有子任务的主待办或直接子待办创建');
  }
  if (!effect.before || !effect.after) return;
  const previous = new Map(allNodes(effect.before).map(node => [node.todoId, node]));
  for (const node of allNodes(effect.after)) {
    const beforeNode = previous.get(node.todoId);
    const hasQuantity = Boolean(node.quantity) || ownerMetric(node.todoId);
    if (!hasQuantity) continue;
    const addedChildren = node.children.length > 0 && (!beforeNode || beforeNode.children.length === 0);
    if (addedChildren && node.quantityHidden !== true)
      throw new TodoConflictError('数量型待办添加子任务时必须在同一命令中自动切换为普通待办');
    if (beforeNode && node.children.length > 0 && beforeNode.quantityHidden !== node.quantityHidden && node.quantityHidden !== true)
      throw new TodoConflictError('数量待办存在子任务时不能恢复数量型');
  }
}
const queues = new WeakMap<TodoCommandLog, Map<string, Promise<void>>>();
function serialize<T>(log: TodoCommandLog, keys: string[], operation: () => Promise<T>): Promise<T> {
  const locks = queues.get(log) ?? new Map<string, Promise<void>>();
  queues.set(log, locks);
  const unique = [...new Set(keys)].sort();
  const work = Promise.all(unique.map(key => locks.get(key)).filter((lock): lock is Promise<void> => lock !== undefined)).then(operation);
  const settled = work.then(() => {}, () => {});
  unique.forEach(key => locks.set(key, settled));
  void settled.then(() => unique.forEach(key => { if (locks.get(key) === settled) locks.delete(key); }));
  return work;
}
function validateSmartFocusCleanupRequest(request: SmartFocusResourceCleanupRequest): void {
  if (Object.keys(request).length !== 3 || !validSmartFocusId(request.resourceId) || !Array.isArray(request.targets) || !request.targets.length)
    throw new TodoConflictError('Invalid Smart Focus resource cleanup request');
  let previous = '';
  for (const target of request.targets) {
    if (!target || Object.keys(target).length !== 3 || (target.kind !== 'todo' && target.kind !== 'series') ||
        !Array.isArray(target.expectedHeads) || !target.expectedHeads.length ||
        target.expectedHeads.some(head => typeof head !== 'string') ||
        !equal(target.expectedHeads, [...new Set(target.expectedHeads)].sort()))
      throw new TodoConflictError('Invalid Smart Focus resource cleanup target');
    validId(target.id);
    const scope = smartFocusCleanupScope(target);
    if (scope <= previous) throw new TodoConflictError('Duplicate or unsorted Smart Focus resource cleanup target');
    previous = scope;
  }
}
// A project observation is an append, including a correction or retraction.
// Its verified parent fixes both the definition and all earlier observations.
// Older snapshots and branches with several parents retain their original format.
function observationCommand(event: Command, base: string): Command {
  const { deviceId, commandId, parents, request } = event;
  return {
    version: PROJECT_OBSERVATION_VERSION, deviceId, commandId, eventId: deviceId + '/' + commandId,
    parents, expectedHeads: parents, expectedScheduleHeads: {}, observationBase: base,
    request, todoId: null, before: null, after: null, orders: [],
  };
}

function observationParent(event: Command, before: MetricAggregateState | null | undefined,
  commands: ReadonlyMap<string, SealedCommand>): SealedCommand | undefined {
  const { request, parents } = event;
  if (request.kind !== 'metric-observe' || parents.length !== 1 || !equal(parents, event.expectedHeads) ||
      !before?.definition.projectPolicy || before.definition.owner.kind !== 'project' ||
      before.definition.metricId !== request.metricId || Object.keys(request).length !== 3 ||
      before.observations.some(item => item.observationId === request.observation.observationId)) return;
  const parent = commands.get(parents[0]);
  if (!parent) return;
  if (parent.version === PROJECT_OBSERVATION_VERSION)
    return parent.request.kind === 'metric-observe' && parent.request.metricId === request.metricId ? parent : undefined;
  if (!parent.metric || !equal(parent.metric.after, before)) return;
  // Very old openings could contain the same row twice. The regular merge
  // coalesces them, so that first successor needs its full normalized base.
  if (new Set(before.observations.map(o => o.observationId)).size === before.observations.length) return parent;
}

// Project observations and rule changes read only their own metric. Its
// single current head proves the aggregate includes exactly that history,
// even if unrelated tasks have evicted the parent's causal snapshot.
function currentProjectUpdate(event: Command, state: TodoState): boolean {
  const { request, parents } = event;
  if (parents.length !== 1 || (request.kind !== 'metric-observe' && request.kind !== 'metric-revise')) return false;
  const definition = state.metrics.get(request.metricId)?.definition;
  if (!definition?.projectPolicy || definition.owner.kind !== 'project') return false;
  const heads = state.heads.get(primaryScope(request));
  return heads?.length === 1 && heads[0] === parents[0];
}

// Historical replays and idempotent retries must see the aggregate as it was
// then. Walk only validated links, iteratively, without retaining a full array
// per command. Normal admission derives the effect directly from causal state.
function observationAnchor(base: TodoBase | undefined, event: Command) {
  if (!base || event.request.kind !== 'metric-observe' || event.parents.length !== 1) return;
  const id = event.request.metricId;
  if (base.state.heads.get('metric:' + id)?.[0] === event.parents[0]) return base.anchors.get(id);
}
function expandObservation(event: SealedCommand, commands: ReadonlyMap<string, SealedCommand>, checkpoint?: TodoBase): Command {
  if (event.version !== PROJECT_OBSERVATION_VERSION) return event;
  const suffix: MetricObservation[] = [];
  let cursor = event;
  while (cursor.version === PROJECT_OBSERVATION_VERSION) {
    const parent = commands.get(cursor.parents[0]);
    if (cursor.request.kind !== 'metric-observe' || (parent?.sha256 ?? observationAnchor(checkpoint, cursor)) !== cursor.observationBase ||
        suffix.length >= commands.size) throw new TodoConflictError('Invalid project observation chain');
    suffix.push(cursor.request.observation);
    if (!parent) break;
    cursor = parent;
  }
  const base = cursor.version === PROJECT_OBSERVATION_VERSION && cursor.request.kind === 'metric-observe'
    ? checkpoint?.state.metrics.get(cursor.request.metricId) : cursor.metric?.after;
  if (!base) throw new TodoConflictError('Missing project observation base');
  const added = suffix.shift()!;
  const before = { definition: base.definition, observations: base.observations.concat(suffix.reverse()) };
  const after = { definition: base.definition, observations: before.observations.concat(added) };
  return { ...event, metric: { metricId: base.definition.metricId, before, after } };
}

// For a serial project ledger, many recent receipts used to contain the
// entire earlier history. Walk the verified chain in replay order. Admit
// a reference only when its rule and every row match the saved prefix.
// A branched legacy result can still use the ordinary bounded receipt.
function projectPrefixes(state: TodoState, rules: MetricDefinition[], base: TodoBase | undefined,
  applied: readonly SealedCommand[], recent: readonly SealedCommand[]): Map<string, ProjectPrefix> {
  const refs = new Map<string, ProjectPrefix>();
  const needed = new Set(recent.filter(e => e.version === PROJECT_OBSERVATION_VERSION ||
    e.metric?.after.definition.projectPolicy).map(e => e.eventId));
  if (!needed.size) return refs;
  for (let i = applied.length - 1; i >= 0; i--) {
    const e = applied[i];
    if (needed.has(e.eventId) && e.version === PROJECT_OBSERVATION_VERSION) needed.add(e.parents[0]);
  }
  function start(head: string, metric: MetricAggregateState) {
    const rule = rules.findIndex(d => d.metricId === metric.definition.metricId &&
      d.ruleRevision === metric.definition.ruleRevision && equal(d,metric.definition));
    const stored = state.metrics.get(metric.definition.metricId)?.observations;
    if (rule >= 0 && stored && metric.observations.length <= stored.length &&
        metric.observations.every((item, i) => equal(item,stored[i])))
      refs.set(head, {rule,count:metric.observations.length});
  }
  if (base) for (const [id, metric] of base.state.metrics) {
    const heads = base.state.heads.get('metric:' + id);
    if (heads?.length === 1 && needed.has(heads[0])) start(heads[0], metric);
  }
  for (const event of applied) {
    if (!needed.has(event.eventId)) continue;
    if (event.metric) start(event.eventId, event.metric.after);
    else if (event.version === PROJECT_OBSERVATION_VERSION && event.request.kind === 'metric-observe') {
      const previous = refs.get(event.parents[0]);
      if (!previous || rules[previous.rule].metricId !== event.request.metricId) continue;
      const item = state.metrics.get(event.request.metricId)?.observations[previous.count];
      if (item && equal(item,event.request.observation))
        refs.set(event.eventId, {rule:previous.rule,count:previous.count+1});
    }
  }
  return refs;
}

export function readCommand(raw: string): SealedCommand {
  const parsed = JSON.parse(raw) as SealedCommand;
  const { sha256, ...signed } = parsed;
  if (sha256 !== digest(signed)) throw new TodoConflictError('Todo command checksum mismatch');
  if (signed.version === PROJECT_OBSERVATION_VERSION) {
    const { parents, request, observationBase } = signed;
    validId(signed.deviceId); validId(signed.commandId);
    if (!Array.isArray(parents) || parents.length !== 1 || typeof parents[0] !== 'string' ||
        typeof observationBase !== 'string' || !/^[a-f0-9]{64}$/.test(observationBase) ||
        request?.kind !== 'metric-observe' || Object.keys(request).length !== 3 ||
        !request.observation || request.observation.metricId !== request.metricId ||
        !equal(signed, observationCommand(signed, observationBase)))
      throw new TodoConflictError('Invalid project observation envelope');
    validId(request.metricId);
    return parsed;
  }
  if (signed.observationBase !== undefined) throw new TodoConflictError('Unexpected project observation base');
  if (signed.version === PROJECT_MEMBERSHIP_VERSION) {
    if (!signed.intentVersion || ![4,5,10,12].includes(signed.intentVersion) ||
        !Array.isArray(signed.orders) || !implicitProjectScopes(signed).length)
      throw new TodoConflictError('Invalid project membership envelope');
  } else if (signed.intentVersion !== undefined) throw new TodoConflictError('Unexpected Todo intent protocol');
  const body = signed.intentVersion ? { ...signed, version: signed.intentVersion } : signed;
  if ((body.version !== 3 && body.version !== 4 && body.version !== 5 && body.version !== 6 && body.version !== 7 && body.version !== 8 && body.version !== 9 && body.version !== 10 && body.version !== TODO_SMART_FOCUS_CLEANUP_COMMAND_VERSION && body.version !== TODO_QUANTITY_RECURRENCE_VERSION) || !Array.isArray(body.parents) || body.parents.some(p => typeof p !== 'string') ||
      new Set(body.parents).size !== body.parents.length || !body.request || !Array.isArray(body.orders))
    throw new TodoConflictError('Invalid or unsupported Todo command');
  const quantityOccurrence = body.request.kind === 'materialize' && (body.request.withQuantity === true || body.request.firstTodoId !== undefined);
  const quantitySeries = body.request.kind === 'create-series' && (body.request.input.quantityTemplates !== undefined || body.request.input.firstTodoId !== undefined);
  if ((quantityOccurrence || quantitySeries) !== (body.version === TODO_QUANTITY_RECURRENCE_VERSION) ||
      body.occurrenceMetrics !== undefined && (!quantityOccurrence || !Array.isArray(body.occurrenceMetrics) ||
        !body.occurrenceMetrics.length) ||
      body.version === TODO_QUANTITY_RECURRENCE_VERSION && (body.metric !== undefined || body.todoScopes !== undefined))
    throw new TodoConflictError('Invalid quantity recurrence command');
  if (body.version === TODO_SMART_FOCUS_CLEANUP_COMMAND_VERSION) {
    if (body.request.kind !== 'smart-focus-resource-cleanup' || body.todoId !== null || body.before !== null ||
        body.after !== null || body.orders.length || body.expectedHeads !== null || !equal(body.expectedScheduleHeads ?? null, {}) ||
        !Array.isArray(body.smartFocusCleanup) || body.smartFocusCleanup.length !== body.request.targets?.length ||
        body.todoScopes !== undefined || body.series !== undefined || body.metric !== undefined ||
        body.timeBlock !== undefined || body.expectedOrderHeads !== undefined)
      throw new TodoConflictError('Invalid Smart Focus resource cleanup envelope');
    validId(body.deviceId); validId(body.commandId);
    if (body.eventId !== `${body.deviceId}/${body.commandId}`) throw new TodoConflictError('Todo command identity mismatch');
    validateSmartFocusCleanupRequest(body.request);
    return parsed;
  }
  if (body.request.kind === 'smart-focus-resource-cleanup' || body.smartFocusCleanup !== undefined)
    throw new TodoConflictError('Smart Focus resource cleanup requires protocol v11');
  if (body.version === 3 && (body.timeBlock !== undefined || body.expectedScheduleHeads !== undefined ||
      body.request.kind === 'set-time-block' || body.request.kind === 'clear-time-block'))
    throw new TodoConflictError('Legacy v3 Todo command contains v4 TimeBlock fields');
  const atomic = body.request.kind === 'arrange' ||
    (body.request.kind === 'create' && body.request.insertAtFront === true && body.request.input.scheduledDate === null);
  if ((body.version === 5 && !atomic) || (atomic && body.version < 5) ||
      (!atomic && body.expectedOrderHeads !== undefined))
    throw new TodoConflictError('Atomic Todo request requires fenced protocol v5');
  const metricCommand = body.request.kind === 'metric-create' || body.request.kind === 'metric-revise' || body.request.kind === 'metric-observe' ||
    (body.request.kind === 'create' || body.request.kind === 'project-create' || body.request.kind === 'add-child') && body.request.initialQuantityMetric !== undefined;
  const legacyTopologyCommand = body.request.kind === 'add-child' || body.request.kind === 'restore-child';
  const topologyCommand = legacyTopologyCommand || body.request.kind === 'remove-child' || body.request.kind === 'reorder-children';
  const quantityWrite = body.request.kind === 'quantity';
  if (body.version === 7) {
    if (!legacyTopologyCommand || (metricCommand && body.request.kind !== 'add-child') || !Array.isArray(body.todoScopes) || body.todoScopes.length === 0)
      throw new TodoConflictError('Child topology command requires protocol v7 scopes');
  } else if (body.version === 10) {
    if (topologyCommand || (!metricCommand && !quantityWrite) || body.todoScopes !== undefined)
      throw new TodoConflictError('Invalid leaf quantity command');
  } else if (body.version === 9) {
    if (!topologyCommand && !metricCommand && !quantityWrite || topologyCommand && (metricCommand || quantityWrite) ||
        topologyCommand && (!Array.isArray(body.todoScopes) || body.todoScopes.length === 0) ||
        !topologyCommand && body.todoScopes !== undefined)
      throw new TodoConflictError('Root Todo topology/quantity command requires protocol v9');
  } else {
    if (body.todoScopes !== undefined) throw new TodoConflictError('Nested Todo scopes require protocol v7');
    if ((body.version === 6 || body.version === 8) !== metricCommand ||
        body.version === 8 && body.request.kind !== 'metric-revise')
      throw new TodoConflictError('Metric command requires protocol v6 or a v8 metric revision');
  }
  if (body.todoScopes !== undefined) {
    if (body.todoScopes.some(scope => typeof scope !== 'string' || !scope.startsWith('todo:') || scope.length <= 5) ||
        new Set(body.todoScopes).size !== body.todoScopes.length || !equal(body.todoScopes, [...body.todoScopes].sort()))
      throw new TodoConflictError('Invalid v7 nested Todo scopes');
    for (const scope of body.todoScopes) validId(scope.slice(5));
  }
  if (body.version >= 4) {
    const scheduleHeads = body.expectedScheduleHeads;
    if (!scheduleHeads || typeof scheduleHeads !== 'object' || Array.isArray(scheduleHeads)) throw new TodoConflictError('Invalid Planner schedule revision');
    for (const [date, heads] of Object.entries(scheduleHeads)) {
      validDate(date);
      if (!Array.isArray(heads) || heads.some(head => typeof head !== 'string') || new Set(heads).size !== heads.length)
        throw new TodoConflictError('Invalid Planner schedule revision');
    }
  }
  if (atomic) {
    if (!body.expectedOrderHeads || typeof body.expectedOrderHeads !== 'object' || Array.isArray(body.expectedOrderHeads))
      throw new TodoConflictError('Atomic Todo order heads are required');
    for (const [scope, heads] of Object.entries(body.expectedOrderHeads)) {
      if (!/^(date:|unscheduled:)/.test(scope) || !Array.isArray(heads) ||
          heads.some(h => typeof h !== 'string') || new Set(heads).size !== heads.length)
        throw new TodoConflictError('Invalid atomic Todo order revision');
    }
    if (body.request.kind === 'arrange' && body.expectedHeads === null)
      throw new TodoConflictError('Atomic arrange requires Todo revision');
  }
  validId(body.deviceId); validId(body.commandId);
  if (body.eventId !== `${body.deviceId}/${body.commandId}`) throw new TodoConflictError('Todo command identity mismatch');
  if (body.todoId !== null) validId(body.todoId);
  if (body.after !== null) validateTodo(body.after);
  if (body.before !== null) validateTodo(body.before);
  if (body.series) {
    validId(body.series.seriesId); validateSeries(body.series.after);
    if (body.series.before !== null) validateSeries(body.series.before);
    if (body.series.after.seriesId !== body.series.seriesId || body.series.before && body.series.before.seriesId !== body.series.seriesId)
      throw new TodoConflictError('Series command identity mismatch');
  }
  if (body.timeBlock) {
    validId(body.timeBlock.todoId);
    if (body.timeBlock.todoId !== body.todoId) throw new TodoConflictError('TimeBlock command identity mismatch');
    if (body.timeBlock.before) validateTimeBlock(body.timeBlock.before);
    if (body.timeBlock.after) validateTimeBlock(body.timeBlock.after);
    if (body.timeBlock.before && body.timeBlock.before.todoId !== body.timeBlock.todoId ||
        body.timeBlock.after && body.timeBlock.after.todoId !== body.timeBlock.todoId)
      throw new TodoConflictError('TimeBlock snapshot identity mismatch');
  }
  if (body.metric) {
    const metricEffect = body.metric;
    if (metricEffect.metricId !== metricEffect.after.definition.metricId ||
        (metricEffect.before !== null && metricEffect.before.definition.metricId !== metricEffect.metricId))
      throw new TodoConflictError('Metric effect identity mismatch');
    validateMetricDefinition(metricEffect.after.definition);
    if (metricEffect.after.observations.some(item => item.metricId !== metricEffect.metricId))
      throw new TodoConflictError('Metric observation identity mismatch');
  }
  if (body.expectedHeads !== null && (!Array.isArray(body.expectedHeads) || body.expectedHeads.some(h => typeof h !== 'string')))
    throw new TodoConflictError('Invalid Todo expected revision');
  if (body.request.kind === 'restore' && body.expectedHeads === null)
    throw new TodoConflictError('Todo restore requires an expected tombstone revision');
  return parsed;
}
/** Validated envelope identity for physical logs; causal/effect validation remains in Store. */
export function todoCommandIdentity(raw: string): { eventId: string; deviceId: string; commandId: string } {
  const { eventId, deviceId, commandId } = readCommand(raw);
  return { eventId, deviceId, commandId };
}
const effectOf = (event: Command): TodoEffect => ({ todoId: event.todoId, before: event.before, after: event.after, orders: event.orders,
  ...(event.todoScopes ? { todoScopes: event.todoScopes } : {}), ...(event.series ? { series: event.series } : {}),
  ...(event.timeBlock ? { timeBlock: event.timeBlock } : {}), ...(event.metric ? { metric: event.metric } : {}),
  ...(event.smartFocusCleanup ? { smartFocusCleanup: event.smartFocusCleanup } : {}),
  ...(event.occurrenceMetrics ? { occurrenceMetrics: event.occurrenceMetrics } : {}) });
function receipt(event: Command): Receipt {
  if (event.request.kind === 'reorder') return { eventId: event.eventId, date: event.request.date, ids: [...event.request.ids] };
  if (event.request.kind === 'reorder-unscheduled' || event.request.kind === 'project-reorder') return { eventId: event.eventId, projectId: event.request.projectId, ids: [...event.request.ids] };
  if (event.todoId && event.after) return { eventId: event.eventId, todoId: event.todoId, todo: copy(event.after) };
  if (event.series) return { eventId: event.eventId, seriesId: event.series.seriesId, series: copy(event.series.after) };
  if (event.metric) return { eventId: event.eventId, metricId: event.metric.metricId,
    definition: copy(event.metric.after.definition), observations: structuredClone(event.metric.after.observations) };
  throw new TodoConflictError('Todo command has no entity receipt');
}
function verifyExpected(state: TodoState, request: TodoRequest, expected: string[] | null): void {
  if (expected !== null && !equal(expected, state.heads.get(primaryScope(request)) ?? [])) throw new TodoConflictError('Stale Todo revision');
}
function verifyScheduleExpected(state: TodoState, effect: TodoEffect, expected: Record<string, string[]>): void {
  const dates = effectScopes(effect).filter(scope => scope.startsWith('schedule-day:')).map(scope => scope.slice('schedule-day:'.length)).sort();
  if (!equal(Object.keys(expected).sort(), dates)) throw new TodoConflictError(`Planner schedule scopes changed; expected ${Object.keys(expected).sort().join(',')} but effect uses ${dates.join(',')}`);
  for (const date of dates) if (!equal(expected[date], state.heads.get(`schedule-day:${date}`) ?? []))
    throw new TodoConflictError(`Stale Planner schedule revision: ${date}`);
}
function verifyOrderExpected(state: TodoState, effect: TodoEffect, expected: TodoOrderExpectations): void {
  const scopes = effect.orders.map(orderScopeId).sort();
  if (!equal(Object.keys(expected).sort(), scopes) ||
      scopes.some(scope => !equal(expected[scope], state.heads.get(scope) ?? [])))
    throw new TodoConflictError('Stale Todo order scope revision');
}
function placements(state: TodoState): { date: string; block: TimeBlock }[] {
  const result: { date: string; block: TimeBlock }[] = [];
  for (const block of state.timeBlocks.values()) {
    const todo = state.todos.get(block.todoId);
    if (todo && !todo.deleted && todo.scheduledDate !== null) result.push({ date: todo.scheduledDate, block });
  }
  return result;
}
function assertNoTimeBlockConflict(state: TodoState, changedTodoId: string | null): void {
  if (!changedTodoId) return;
  const conflict = findTimeBlockConflicts(placements(state)).find(item => item.todoIds.includes(changedTodoId));
  if (conflict) {
    const other = conflict.todoIds.find(id => id !== changedTodoId) ?? changedTodoId;
    throw new TodoConflictError(`TimeBlock overlaps with Todo ${other}`);
  }
}

/** Small detached rows for read-only secondary projections. Never expose store objects. */
export type TodoOverview = Pick<Todo, 'todoId' | 'title' | 'completed' | 'completedAt' | 'scheduledDate' | 'projectId' | 'description' | 'deleted' | 'compatibility'> & { hasLinks?: boolean };
function overview(todo: Todo): TodoOverview {
  const { todoId, title, completed, completedAt, scheduledDate, projectId, deleted, compatibility } = todo;
  return { todoId, title, completed, completedAt, scheduledDate, projectId, deleted,
    get description() { return todo.description; },
    get hasLinks() { return mayHaveNoteLinks(todo); },
    compatibility: Object.keys(compatibility).length ? copy(compatibility) : {} };
}
/**
 * The immutable command stays in its origin's journal. A merged checkpoint
 * is a view only: never sign a replacement command or issue a synthetic click.
 * Admission checks the original effect on its own causal prefix; projection
 * recalculates the affected memberships on the deterministic merged prefix.
 */
export function projectReplicaCommand(
  base: TodoBase,
  event: SealedCommand,
  request: SealedCommand['request'],
  verifyOrigin: boolean,
  originalReceipt?: TodoCommandReceipt,
  mergedReminder?: string
): TodoBase {
  const current = base.state;
  const intent = event.intentVersion ?? event.version;
  // An offline observation was admitted against its original definition.
  // Keep its revision and units when a later rule is already projected.
  // mergeVerifiedEffect still validates the complete aggregate and chain.
  const aggregate =
    request.kind === 'metric-observe' && !verifyOrigin ? current.metrics.get(request.metricId) : undefined;
  const effect =
    request.kind === 'metric-observe' &&
    aggregate &&
    request.observation.definitionRevision < aggregate.definition.ruleRevision
      ? {
          todoId: null,
          before: null,
          after: null,
          orders: [],
          metric: {
            metricId: request.metricId,
            before: aggregate,
            after: {
              definition: aggregate.definition,
              observations: aggregate.observations.concat(request.observation),
            },
          },
        }
      : request.kind === 'smart-focus-resource-cleanup'
        ? buildSmartFocusCleanupEffect(current, request)
        : buildEffect(current, request, intent);
  // A projected date change may share its reminder with an independent
  // edit. Apply the reviewed value before deriving the write and its heads.
  if (!verifyOrigin && mergedReminder !== undefined && effect.after) effect.after.reminderAt = mergedReminder;
  const scopes = [...effectScopes(effect), ...implicitProjectScopes(effect)];
  const parents = scopeParents(current, scopes, intent >= 7);
  if (verifyOrigin) {
    if (request.kind !== 'smart-focus-resource-cleanup') {
      verifyExpected(current, request, event.expectedHeads);
      assertNewQuantityTopology(current, request, effect);
    }
    verifyScheduleExpected(current, effect, event.expectedScheduleHeads ?? {});
    if (event.expectedOrderHeads) verifyOrderExpected(current, effect, event.expectedOrderHeads);
    const matches =
      event.version === PROJECT_OBSERVATION_VERSION
        ? currentProjectUpdate(event, current) && observationAnchor(base, event) === event.observationBase
        : equal(effectOf(event), effect);
    if (!equal(event.request, request) || !matches || !equal(event.parents, parents))
      throw new TodoConflictError('Wrong origin for workspace change');
    if (event.version === PROJECT_OBSERVATION_VERSION) originalReceipt = receipt({ ...event, ...effect });
  }
  const state = mergeVerifiedEffect(current, effect);
  advanceHeads(state, effect, event.eventId, parents);
  // Only the derived cross-device projection may temporarily overlap. The
  // caller removes contested slots before exposing or encoding that view.
  if (verifyOrigin && request.kind !== 'restore')
    assertNoTimeBlockConflict(state, effect.timeBlock?.todoId ?? null);
  const warnings = new LegacyOrderWarnings(base.warnings);
  warnings.observe({ ...event, ...effect });
  const rules =
    (request.kind === 'metric-create' || request.kind === 'metric-revise') && request.definition.projectPolicy
      ? [...base.rules, request.definition]
      : base.rules;
  let anchors = base.anchors;
  if (effect.metric?.after.definition.projectPolicy) {
    anchors = new Map(anchors);
    const id = effect.metric.metricId,
      heads = state.heads.get('metric:' + id);
    if (heads?.length === 1 && heads[0] === event.eventId) anchors.set(id, event.sha256);
    else anchors.delete(id);
  }
  return rememberReplica({ ...base, state, warnings, rules, anchors }, event, originalReceipt);
}

// A command that lost a vote is still a committed command. Keeping its
// original receipt also prevents a retry from silently reapplying that edit.
export function rememberReplica(
  base: TodoBase,
  event: SealedCommand,
  originalReceipt?: TodoCommandReceipt
): TodoBase {
  const retries = new Map(base.retries);
  const retry: Retry = {
    id: event.eventId,
    input: digest([
      event.request,
      event.expectedHeads,
      event.expectedScheduleHeads ?? {},
      event.expectedOrderHeads ?? null,
    ]),
  };
  if (event.request.kind !== 'smart-focus-resource-cleanup') {
    const answer = event.observationBase ? originalReceipt : receipt(event);
    if (answer && Buffer.byteLength(JSON.stringify(answer)) <= RECEIPT_BYTES) retry.receipt = answer;
  }
  retries.set(event.eventId, retry);
  if (retries.size > RETRY_LIMIT) retries.delete(retries.keys().next().value!);
  return { ...base, count: base.count + 1, through: fingerprint(base.through + '/' + event.sha256), retries };
}
/** New engine only: no legacy reader, migration, Vault path or runtime enablement. */
export class TodoStore {
  private observers = new Set<(row: TodoOverview) => void>();
  visitRoots(visit: (row: TodoOverview) => void): void {
    for (const todo of this.state.todos.values()) visit(overview(todo));
  }
  onVerifiedRoot(visit: (row: TodoOverview) => void): () => void {
    this.observers.add(visit);
    return () => this.observers.delete(visit);
  }
  private state = emptyState();
  private base?: TodoBase;
  private baseRaw?: string;
  private baseChanges?:string;
  // A local cut is prepared, published and read back in a single serialized
  // append. Keep the checked decode private for that one frozen source only.
  private prepared?: { source: readonly string[]; state: TodoState; raw: string; delta?:string; base: TodoBase };
  private projectRules(): MetricDefinition[] {
    const rules = [...(this.base?.rules ?? [])];
    for (const {request} of this.commands.values())
      if ((request.kind === 'metric-create' || request.kind === 'metric-revise') && request.definition.projectPolicy)
        rules.push(request.definition);
    return rules;
  }
  /** Preserve state and a short exact retry window, never an array of all old command IDs. */
  private checkpointState(): TodoBase {
    if (!this.verifiedCommandSource) throw new TodoConflictError('Unverified Todo checkpoint');
    const events = [...this.commands.values()];
    if (!events.length && this.base) return this.base;
    const anchors = new Map<string,string>();
    for (const [id, metric] of this.state.metrics) {
      if (!metric.definition.projectPolicy) continue;
      const heads = this.state.heads.get('metric:' + id);
      if (heads?.length !== 1) continue;
      const head = this.commands.get(heads[0]);
      const sha = head?.sha256 ?? this.base?.anchors.get(id);
      if (sha) anchors.set(id, sha);
    }
    let through = this.base?.through ?? '';
    for (const event of events) through = fingerprint(through + '/' + event.sha256);
    const recent: Retry[] = [];
    let budget = RECEIPT_BYTES;
    const retain = (row: Retry) => {
      if (row.receipt) {
        const size = Buffer.byteLength(JSON.stringify(row.receipt));
        if (size > budget && recent.length) row = { id: row.id, input: row.input };
        else budget -= size;
      }
      recent.push(row);
    };
    const rules = this.projectRules();
    const latest = events.slice(-RETRY_LIMIT).reverse();
    const prefixes = projectPrefixes(this.state, rules, this.base, this.applied, latest);
    for (const event of latest) {
      const input = digest([event.request, event.expectedHeads, event.expectedScheduleHeads ?? {}, event.expectedOrderHeads ?? null]);
      const row: Retry = { id: event.eventId, input };
      const prefix = prefixes.get(event.eventId);
      if (prefix) row.project = prefix;
      else if ((budget > 0 || !recent.length) && event.request.kind !== 'smart-focus-resource-cleanup')
        row.receipt = receipt(expandObservation(event, this.commands, this.base));
      retain(row);
    }
    for (const row of [...(this.base?.retries.values() ?? [])].reverse()) {
      if (recent.length === RETRY_LIMIT) break;
      retain(row);
    }
    return {
      count: (this.base?.count ?? 0) + events.length, through, state: this.state,
      warnings: this.legacyWarnings, rules, anchors,
      retries: new Map(recent.reverse().map(r => [r.id, r])),
    };
  }
  checkpoint(): string {
    const raw = encodeTodoBase(this.checkpointState());
    this.prepareCut(raw);
    return raw;
  }
  historyDue(largeSuffix=false): boolean {
    return this.commands.size > 0 && (largeSuffix || this.commands.size >= 96 ||
      hasArchiveChanges(this.base?.state, this.state, todayDateOnly()));
  }
  portableCheckpoint(today = todayDateOnly()): TodoSnapshot {
    const state=this.checkpointState();
    const history=this.log.readHistory?.() ?? new Map();
    const changes=this.baseRaw && this.base && this.log.readChanges && this.commands.size
      ? foldChanges(this.baseRaw,this.base,state,this.commands.values(),history,today) : undefined;
    const snapshot:TodoSnapshot = changes ?? encodePortableBase(state,history,today);
    this.prepareCut(snapshot.raw,snapshot.history,snapshot.delta);
    return snapshot;
  }
  private prepareCut(raw:string,history?:TodoHistory,delta?:string) {
    // Validate under the same rules as a new peer before any bytes are published.
    const base = admittedTodoBase(raw,history,delta);
    if (this.verifiedCommandSource && Object.isFrozen(this.verifiedCommandSource))
      this.prepared = { source:this.verifiedCommandSource, state:this.state, raw, delta, base };
  }
  // Retriable UI commands are bound to the precise cut at which the
  // draft was admitted. Even when a receipt ages out, an old draft can
  // never become a new command, including a write with no optimistic guard.
  // A presenter can enqueue several fresh actions in the same tick. The
  // first may cut the journal before the next is dispatched. Only a nonce
  // actually issued here, still awaiting its first attempt, may cross it.
  private unsubmitted = new Set<string>();
  private commandPrefix() { return 'swc' + (this.base?.through ?? '0') + '.'; }
  commandId(nonce: string): string {
    if (!this.log.readCheckpoint) return nonce;
    validId(nonce);
    const value = this.commandPrefix() + nonce;
    validId(value);
    this.unsubmitted.add(value);
    if (this.unsubmitted.size > 256) this.unsubmitted.delete(this.unsubmitted.values().next().value!);
    return value;
  }
  canProveAbsent(deviceId: string, commandId: string): boolean {
    const id = deviceId + '/' + commandId;
    return !this.commands.has(id) && !this.base?.retries.has(id) &&
      (!this.base || commandId.startsWith(this.commandPrefix()));
  }
  private commands = new Map<string, SealedCommand>();
  private refreshQueue: Promise<void> = Promise.resolve();
  private rawCommands = new Map<string, SealedCommand>();
  private verifiedCommandSource: readonly string[] | null = null;
  private applied: SealedCommand[] = [];
  private causalVersions = new Map<string, TodoState>();
  private legacyWarnings = new LegacyOrderWarnings();
  uncertainProjectOrders(): string[] { return this.legacyWarnings.unresolved(); }
  private index = new TodoQueryIndex();
  private stats: TodoRefreshStats = { sourceCommands: 0, decodedCommands: 0, appliedCommands: 0, historicalCommands: 0, ancestorVisits: 0, causalSnapshots: 0 };
  readonly log: TodoCommandLog;
  private policy: TodoMutationPolicy;
  constructor(log: TodoCommandLog, policy: TodoMutationPolicy = { isDateLocked: () => false }) { this.log = log; this.policy = policy; }

  refresh(): Promise<void> {
    return this.refreshFrom();
  }
  /** Check an isolated candidate before committing a batch. A bad source
   * can then be isolated without publishing or replacing the live store. */
  inspectReplicaCheckpoint(proposal: TodoCommandLog, retained: (fact: string) => boolean): void {
    const raw = proposal.readCheckpoint?.();
    if (raw === this.baseRaw && !this.commands.size) return;
    if (!raw) throw new TodoConflictError('Missing replica checkpoint');
    const next = admittedTodoBase(raw, proposal.readHistory?.(), proposal.readChanges?.());
    requireTodoContinuity(this.state, this.projectRules(), next, retained);
  }
  /** Stage the incoming delta privately. Nothing is published until the
   * receiver installs the checked files and the active log agrees exactly. */
  receivePortable(proposal: TodoCommandLog, install: () => void): Promise<void> {
    return this.refreshFrom(undefined, { proposal, install });
  }
  private refreshFrom(verified?: readonly string[], handoff?: { proposal: TodoCommandLog; install: () => void }): Promise<void> {
    const work = this.refreshQueue.then(async () => {
      const events = new Map<string, SealedCommand>(), rawCommands = new Map<string, SealedCommand>();
      let decodedCommands = 0, historicalCommands = 0, ancestorVisits = 0;
      let source = verified ?? await (handoff?.proposal ?? this.log).readAll();
      if (!handoff && source === this.verifiedCommandSource && Object.isFrozen(source)) {
        this.stats = { ...this.stats, decodedCommands: 0, appliedCommands: 0, historicalCommands: 0, ancestorVisits: 0 };
        return;
      }
      const target = handoff?.proposal ?? this.log;
      const rawBase = target.readCheckpoint?.();
      const changesRaw = target.readChanges?.();
      const reset = rawBase !== this.baseRaw || changesRaw !== this.baseChanges;
      const prepared = !handoff && this.prepared?.source === this.verifiedCommandSource &&
        this.prepared.state === this.state && this.prepared.raw === rawBase && this.prepared.delta === changesRaw ? this.prepared.base : undefined;
      if (reset && (!rawBase || (this.verifiedCommandSource && (handoff
        ? !this.log.verifySuccessor : !prepared && (changesRaw || rawBase !== this.checkpoint())))))
        throw new TodoConflictError('Unverified Todo checkpoint transition');
      const retained = handoff && reset ? this.log.verifySuccessor!(target) : undefined;
      const base = reset ? prepared ?? admittedTodoBase(rawBase!,target.readHistory?.(),changesRaw) : this.base;
      if (reset && this.verifiedCommandSource && handoff)
        requireTodoContinuity(this.state, this.projectRules(), base!, retained || undefined);
      const known = reset ? new Map<string, SealedCommand>() : this.commands;
      for (const raw of source) {
        let event = rawCommands.get(raw) ?? this.rawCommands.get(raw);
        if (!event) { event = readCommand(raw); decodedCommands++; }
        if (base?.retries.has(event.eventId)) throw new TodoConflictError('Command already covered by checkpoint');
        const previous = known.get(event.eventId);
        if (previous && previous !== event) {
          if (!equal(previous, event)) throw new TodoConflictError(`Previously verified Todo command changed: ${event.eventId}`);
          event = previous;
        }
        const duplicate = events.get(event.eventId);
        if (duplicate && duplicate !== event && !equal(duplicate, event)) throw new TodoConflictError('Duplicate Todo command identity');
        events.set(event.eventId, event); rawCommands.set(raw, event);
      }
      for (const id of known.keys()) if (!events.has(id)) throw new TodoConflictError(`Previously verified Todo command missing: ${id}`);
      const delta = [...events.values()].filter(event => !known.has(event.eventId));
      if (base && !reset && this.verifiedCommandSource?.some((line,i) => source[i] !== line))
        throw new TodoConflictError('Changed checkpoint suffix');
      // Older files can arrive in batches. If a newly supplied snapshot settles
      // an unresolved tie, replay the batch privately before publishing anything.
      const unresolved = delta.some(e => e.orders.some(o => 'project' in o)) ? this.uncertainProjectOrders() : [];
      const rebuild = !base && unresolved.length > 0 && delta.some(e => e.orders.some(o => 'project' in o && unresolved.includes(o.project)));
      const waiting = base ? delta : (rebuild ? [...events.values()] : delta)
        .sort((a, b) => a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0);
      const constraints = !base && waiting.length > 1 ? legacyOrderConstraints(events, waiting) : new Map<string, Set<string>>();
      const warnings = new LegacyOrderWarnings(reset ? base?.warnings : rebuild ? undefined : this.legacyWarnings);
      let state = reset ? base!.state : rebuild ? emptyState() : this.state;
      let indexProjection = rebuild ? new TodoQueryIndex() : this.index;
      const changed = this.observers.size ? new Set<string>() : null;
      if (reset && !prepared) for (const id of state.todos.keys()) changed?.add(id);
      const seen = new Set(rebuild ? [] : known.keys()), applied = reset || rebuild ? [] : [...this.applied];
      const versions = new Map(reset || rebuild ? undefined : this.causalVersions);
      const appliedCommands = waiting.length;
      // A local prepared cut encodes exactly this store's verified prefix.
      // Only the new suffix changes the already published query projection.
      const batch = reset && !prepared || appliedCommands >= 16;
      const changes: Parameters<TodoQueryIndex['applyVerified']>[] = [];
      // Only the result of a separate global merge is exclusively owned by
      // this queue. Never edit a published state or cached causal version.
      let detached = false;
      const ancestorsOf = (parents: string[]): Set<string> => {
        const ancestors = new Set<string>(), pending = [...parents];
        while (pending.length) {
          const id = pending.pop()!;
          if (!ancestors.has(id)) { ancestorVisits++; ancestors.add(id); pending.push(...events.get(id)!.parents); }
        }
        return ancestors;
      };
      const remember = (id: string, version: TodoState): void => {
        versions.delete(id); versions.set(id, version);
        // Bounded in-memory acceleration only; evicted historical states are reconstructible.
        trimCache(versions, 16);
      };
      // Both head validation and legacy order checks consume their ancestor
      // set synchronously. Only a sole, immediately preceding parent allows
      // this private set to grow in place. A branch or a merge starts fresh.
      let previousAncestry: Set<string> | undefined;
      for (const event of base ? waiting : replayOrder(waiting, seen, constraints)) {
        let ancestors: Set<string>;
        // V3 writes are serialized against the entire verified prefix. The
        // before image, guards, effect and exact scope parents are still
        // recomputed below. Parallel histories cannot join this suffix.
        if (base) ancestors = seen;
        else if (previousAncestry && event.parents.length === 1 && event.parents[0] === applied.at(-1)?.eventId) {
          ancestorVisits++;
          ancestors = previousAncestry.add(event.parents[0]);
        } else ancestors = ancestorsOf(event.parents);
        previousAncestry = ancestors;
        let causal = emptyState();
        // Every ancestor is already in seen. Equal cardinality proves that
        // the verified global state is exactly this command's causal state.
        const scopedProject = ancestors.size !== seen.size && currentProjectUpdate(event, state);
        if (ancestors.size === seen.size || scopedProject) causal = state;
        else if (event.parents.length === 1 && versions.has(event.parents[0])) {
          causal = versions.get(event.parents[0])!; remember(event.parents[0], causal);
        } else if (event.parents.length) {
          for (const ancestor of applied) if (ancestors.has(ancestor.eventId)) {
            const effect = effectOf(expandObservation(ancestor, events));
            causal = mergeEffect(causal, effect); advanceHeads(causal, effect, ancestor.eventId, ancestor.parents, ancestorsOf(ancestor.parents)); historicalCommands++;
          }
        }
        const currentBefore = event.todoId ? causal.todos.get(event.todoId) ?? null : null;
        if (!equal(event.before, currentBefore)) throw new TodoConflictError('Todo before snapshot differs from causal history');
        const currentMetricBefore = event.metric ? causal.metrics.get(event.metric.metricId) ?? null : null;
        if (!equal(event.metric?.before ?? null, currentMetricBefore))
          throw new TodoConflictError('Metric before snapshot differs from causal history');
        if (event.request.kind !== 'smart-focus-resource-cleanup') verifyExpected(causal, event.request, event.expectedHeads);
        // SW-037 compatibility: one confirmed historical metric-create was
        // issued with no Todo-owner causal parent. Preserve its signed bytes.
        // Borrow ONLY the uniquely confirmed root birth's immutable snapshot
        // for validating that old effect; do not inject owner heads, change the
        // command's parents or relax any other envelope/authority checks.
        let effectState = causal;
        const historicalTodoMetricOwner = event.request.kind === 'metric-create' &&
          event.request.definition.owner.kind === 'todo' ? event.request.definition.owner.todoId : null;
        if (historicalTodoMetricOwner && event.parents.length === 0 &&
            ![...causal.todos.values()].some(todo => todo.todoId === historicalTodoMetricOwner)) {
          const ownerId = historicalTodoMetricOwner;
          const births = [...events.values()].filter(candidate =>
            (candidate.request.kind === 'create' || candidate.request.kind === 'project-create') &&
            candidate.request.input.todoId === ownerId &&
            candidate.before === null && candidate.after?.todoId === ownerId &&
            candidate.after.deleted === false);
          if (births.length === 1) {
            effectState = { ...causal, todos: new Map(causal.todos) };
            effectState.todos.set(ownerId, births[0].after!);
          }
        }
        const intent = event.intentVersion ?? event.version;
        const effect = event.request.kind === 'smart-focus-resource-cleanup'
          ? buildSmartFocusCleanupEffect(effectState, event.request) : buildEffect(effectState, event.request, intent);
        verifyScheduleExpected(causal, effect, event.expectedScheduleHeads ?? {});
        if (event.expectedOrderHeads) verifyOrderExpected(causal, effect, event.expectedOrderHeads);
        const scopes = effectScopes(effect);
        if (event.version === PROJECT_MEMBERSHIP_VERSION) scopes.push(...implicitProjectScopes(effect));
        const matches = event.version === PROJECT_OBSERVATION_VERSION
          ? (observationParent(event, effect.metric?.before, events)?.sha256 ?? observationAnchor(base, event)) === event.observationBase
          : equal(effect, effectOf(event));
        if (!matches || !equal(event.parents, scopeParents(causal, scopes, intent >= 7)))
          throw new TodoConflictError('Todo command request does not match its causal effects/scopes');
        const version = mergeVerifiedEffect(causal, effect); advanceHeads(version, effect, event.eventId, event.parents, base ? undefined : ancestors);
        if (intent === 5 && effect.timeBlock) assertNoTimeBlockConflict(version, effect.todoId);
        // The full state also includes unrelated changes. It is safe for
        // this one scope, but cannot become an ancestor of a later branch.
        if (!base && !scopedProject) remember(event.eventId, version);
        const prior = state;
        if (causal === state) {
          state = version;
          detached = false;
        } else {
          const updated = batch && detached && event.request.kind === 'patch' && tryApplyRootEdit(state, effect);
          if (!updated) state = mergeVerifiedEffect(state, effect);
          detached = true;
          advanceHeads(state, effect, event.eventId, event.parents, ancestors);
        }
        if (intent === 5 && effect.timeBlock) assertNoTimeBlockConflict(state, effect.todoId);
        warnings.observe(event, base ? undefined : ancestors);
        for (const part of effect.smartFocusCleanup ?? [effect]) {
          const before = part.todoId ? prior.todos.get(part.todoId) ?? null : null;
          const after = part.todoId ? state.todos.get(part.todoId) ?? null : null;
          if (after && (before !== after || state === prior)) changed?.add(after.todoId);
          if (!batch && (before || after || part.orders.length)) changes.push([before, after,
            part.orders.map(order => ({ key: orderKey(order), after: state.orders.get(orderKey(order)) ?? [] }))]);
        }
        seen.add(event.eventId); applied.push(event);
      }
      if (batch) {
        if (appliedCommands) assertState(state);
        indexProjection = TodoQueryIndex.fromSnapshot(state.todos.values(), state.orders);
      }
      if (handoff) {
        handoff.install();
        const installed = await this.log.readAll();
        if (this.log.readCheckpoint?.() !== rawBase || this.log.readChanges?.() !== changesRaw || installed.length !== source.length || installed.some((raw, i) => raw !== source[i]))
          throw new TodoConflictError('Incoming Todo log changed during installation');
        source = installed;
      }
      // Publishers and query readers cannot interleave in the synchronous
      // commit below. Invalid transfers never mutate the current index.
      for (const change of changes) indexProjection.applyVerified(...change);
      // Publish state, indexes and validated caches together only after the whole delta verifies.
      this.state = state; this.commands = events; this.rawCommands = rawCommands; this.verifiedCommandSource = source;
      this.applied = applied; this.causalVersions = versions; this.index = indexProjection;
      this.legacyWarnings = warnings;
      this.base = base;
      this.baseRaw = rawBase;
      this.baseChanges = changesRaw;
      this.prepared = undefined;
      this.stats = { sourceCommands: events.size, decodedCommands, appliedCommands, historicalCommands, ancestorVisits, causalSnapshots: versions.size };
      if (changed) for (const id of changed) for (const visit of this.observers) {
        try { visit(overview(state.todos.get(id)!)); }
        catch (error) { console.error('[Todo] Secondary projection failed', error); }
      }
    });
    this.refreshQueue = work.catch(() => {});
    return work;
  }
  refreshStats(): TodoRefreshStats { return { ...this.stats }; }
  select(filter: TodoFilter): Todo[] { return this.index.read(filter); }
  locate(todoId: string): TodoNodeProjection | null { return this.index.node(todoId); }
  summarize(filter: Pick<TodoFilter, 'date' | 'projectId'>): TodoProgressSummary {
    return this.index.summarize(filter);
  }
  snapshot(): Todo[] { return [...this.state.todos.values()].map(copy); }
  /** Project Markdown can arrive later than the history. Never manufacture
   * a placeholder project or clear a reference when its source is missing. */
  referencedProjectIds(): string[] {
    const ids = new Set<string>();
    for (const todo of this.state.todos.values()) if (!todo.deleted && todo.projectId) ids.add(todo.projectId);
    for (const {template} of this.state.series.values()) if (template?.projectId) ids.add(template.projectId);
    for (const {definition} of this.state.metrics.values()) {
      if (definition.owner.kind === 'project' && definition.projectPolicy?.state !== 'deleted')
        ids.add(definition.owner.projectId);
    }
    return [...ids].sort();
  }
  lookup(todoId: string): Todo | null { const todo = this.state.todos.get(todoId); return todo ? copy(todo) : null; }
  metricLookup(metricId: string): MetricAggregateState | null { const metric = this.state.metrics.get(metricId); return metric ? copy(metric) : null; }
  metricsForOwner(owner: MetricDefinition['owner']): MetricAggregateState[] {
    return [...this.state.metrics.values()].filter(metric => equal(metric.definition.owner, owner)).map(copy);
  }
  projectMetricDefinitionAt(metricId: string, knownAt: string): MetricDefinition | null {
    let selected: MetricDefinition | null = null;
    let legacy: MetricDefinition | null = null;
    let legacyCount = 0;
    for (const def of this.projectRules()) {
      if (def.metricId !== metricId || !def.projectPolicy) continue;
      if (!def.ruleRecordedAt) {
        legacy = def;
        legacyCount += 1;
        continue;
      }
      if (Date.parse(def.ruleRecordedAt) > Date.parse(knownAt)) continue;
      if (!selected || def.ruleRevision > selected.ruleRevision) selected = def;
    }
    // A single pre-timestamp definition is unambiguous and can safely anchor legacy history.
    // Multiple untimed revisions cannot be ordered reliably, so fail closed rather than inventing a timeline.
    return selected ? copy(selected) : legacyCount === 1 && legacy ? copy(legacy) : null;
  }
  workspaceTimeZone(): string | null {
    for (const metric of this.state.metrics.values())
      if (!metric.definition.projectPolicy) return metric.definition.workspaceTimeZone;
    return null;
  }
  metricRevision(metricId: string): string[] { validId(metricId); return [...(this.state.heads.get(`metric:${metricId}`) ?? [])]; }
  seriesLookup(seriesId: string, revision?: string): TodoSeries | null {
    const value = revision === undefined ? this.state.series.get(seriesId) : this.state.seriesVersions.get(revision);
    return value?.seriesId === seriesId ? copy(value) : null;
  }
  seriesSnapshot(): TodoSeries[] { return [...this.state.series.values()].map(copy); }
  occurrenceLookup(seriesId: string, date: string): Todo | null {
    const id = this.state.occurrences.get(occurrenceKey(seriesId, date)); return id ? this.lookup(id) : null;
  }
  seriesHeads(seriesId: string): string[] { validId(seriesId); return [...(this.state.heads.get(`series:${seriesId}`) ?? [])]; }
  revision(todoId: string): string[] { return [...(this.state.heads.get(`todo:${todoId}`) ?? [])]; }
  scheduleRevision(date: string): string[] { validDate(date); return [...(this.state.heads.get(`schedule-day:${date}`) ?? [])]; }
  timeBlockLookup(todoId: string): TimeBlock | null { const block = this.state.timeBlocks.get(todoId); return block ? copy(block) : null; }
  deletedTimeBlockLookup(todoId: string): TimeBlock | null { const block = this.state.deletedTimeBlocks.get(todoId); return block ? copy(block) : null; }
  timeBlockSnapshot(): TimeBlock[] { return [...this.state.timeBlocks.values()].map(copy); }
  dateRevision(date: string): string[] { validDate(date); return [...(this.state.heads.get(`date:${date}`) ?? [])]; }
  dateOrder(date: string): string[] { validDate(date); return [...(this.state.orders.get(date) ?? [])]; }
  unscheduledOrder(projectId: string | null): string[] { return [...(this.state.orders.get(orderKey({ date: null, projectId })) ?? [])]; }
  unscheduledRevision(projectId: string | null): string[] { return [...(this.state.heads.get(orderScopeId({ date: null, projectId })) ?? [])]; }
  /** Cross-date Project order is reconstructed from the same canonical log; no sidecar. */
  projectOrder(projectId: string): string[] { validId(projectId); return [...(this.state.orders.get(orderKey(projectOrderScope(projectId))) ?? [])]; }
  projectRevision(projectId: string): string[] { validId(projectId); return [...(this.state.heads.get(orderScopeId(projectOrderScope(projectId))) ?? [])]; }

  async executeSmartFocusResourceCleanup(deviceId: string, commandId: string, request: SmartFocusResourceCleanupRequest,
    assertAllowed: () => void): Promise<void> {
    validId(deviceId); validId(commandId);
    const draft = copy(request);
    validateSmartFocusCleanupRequest(draft);
    const eventId = `${deviceId}/${commandId}`;
    const locks = draft.targets.map(({ kind, id }) => `${kind === 'series' ? 'series' : 'identity'}:${id}`);
    // The runtime has just refreshed and derived the whole reference set. Reuse
    // that exact base: appendAndRead rechecks its authority revision before reserve
    // and still checks all evidence bytes before and after confirmation.
    const verifiedBase = this.verifiedCommandSource;
    if (!verifiedBase || !this.log.appendAndRead)
      throw new TodoConflictError('Smart Focus cleanup requires a verified Todo append');
    await serialize(this.log, [...locks, `command:${eventId}`], async () => {
      if (this.verifiedCommandSource !== verifiedBase)
        throw new TodoConflictError('Smart Focus reference projection changed; retry from a fresh read');
      if (this.commands.has(eventId) || this.base?.retries.has(eventId)) throw new TodoConflictError('Smart Focus cleanup command ID already exists');
      const effect = buildSmartFocusCleanupEffect(this.state, draft);
      for (const part of effect.smartFocusCleanup!) {
        const date = part.before?.scheduledDate;
        if (date && this.policy.isDateLocked(date)) throw new TodoConflictError(`Todo date is locked: ${date}`);
      }
      // Prove the entire batch is valid before publishing any change.
      assertNoTimeBlockConflict(mergeEffect(this.state, effect), null);
      const body: Command = { version: TODO_SMART_FOCUS_CLEANUP_COMMAND_VERSION, deviceId, commandId, eventId,
        parents: scopeParents(this.state, effectScopes(effect), true), expectedHeads: null, expectedScheduleHeads: {},
        request: draft, ...effect };
      const event = { ...body, sha256: digest(body) };
      assertAllowed(); // Focus may have started while waiting on the affected scopes or a disk read.
      await this.appendVerified(event, { verifiedBase, assertAllowed });
    });
  }

  private async appendVerified(event: SealedCommand, options?: TodoAppendOptions): Promise<SealedCommand> {
    const { eventId } = event;
    const content = canonical(event), beforeAppend = this.refreshQueue;
    if (this.log.appendAndRead) {
      const confirmed = await this.log.appendAndRead(eventId, content, this.log.readCheckpoint
        ? { ...options, verifiedBase: options?.verifiedBase ?? this.verifiedCommandSource ?? undefined, checkpoint: () => this.log.readHistory ? this.portableCheckpoint() : this.checkpoint() }
        : options);
      // A later queued projection may already include external commands.
      if (beforeAppend === this.refreshQueue) await this.refreshFrom(confirmed);
      else await this.refresh();
    } else {
      await this.log.append(eventId, content);
      await this.refresh();
    }
    const verified = this.commands.get(eventId);
    if (!verified || !equal(verified, event)) throw new TodoConflictError('Todo command read-back verification failed');
    return verified;
  }

  execute(deviceId: string, commandId: string, request: EntityRequest, expectedHeads: string[] | null, expectedOrderHeads?: TodoOrderExpectations, expectedScheduleHeads?: Record<string, string[]>): Promise<TodoReceipt>;
  execute(deviceId: string, commandId: string, request: SeriesRequest, expectedHeads: string[] | null, expectedOrderHeads?: TodoOrderExpectations, expectedScheduleHeads?: Record<string, string[]>): Promise<TodoSeriesReceipt>;
  execute(deviceId: string, commandId: string, request: Extract<TodoRequest, { kind: 'reorder' }>, expectedHeads: string[] | null, expectedOrderHeads?: TodoOrderExpectations, expectedScheduleHeads?: Record<string, string[]>): Promise<TodoOrderReceipt>;
  execute(deviceId: string, commandId: string, request: Extract<TodoRequest, { kind: 'reorder-unscheduled' }>, expectedHeads: string[] | null, expectedOrderHeads?: TodoOrderExpectations, expectedScheduleHeads?: Record<string, string[]>): Promise<TodoUnscheduledOrderReceipt>;
  execute(deviceId: string, commandId: string, request: Extract<TodoRequest, { kind: 'project-reorder' }>, expectedHeads: string[] | null, expectedOrderHeads?: TodoOrderExpectations, expectedScheduleHeads?: Record<string, string[]>): Promise<TodoProjectOrderReceipt>;
  execute(deviceId: string, commandId: string, request: TodoRequest, expectedHeads: string[] | null, expectedOrderHeads?: TodoOrderExpectations, expectedScheduleHeads?: Record<string, string[]>): Promise<Receipt>;
  execute(deviceId: string, commandId: string, request: TodoRequest, expectedHeads: string[] | null, expectedOrderHeads?: TodoOrderExpectations, expectedScheduleHeads?: Record<string, string[]>): Promise<Receipt> {
    return this.executeRequest(deviceId, commandId, request, expectedHeads, expectedOrderHeads, expectedScheduleHeads);
  }

  /** Derive a series mutation from the same verified projection used for admission,
   * under the normal series/command locks. The durable append still verifies its receipt. */
  async executePreparedSeries(deviceId: string, commandId: string, seriesId: string, expectedHeads: string[],
    prepare: () => SeriesRequest | null): Promise<void> {
    validId(deviceId); validId(commandId); validId(seriesId);
    const expected = [...expectedHeads];
    await serialize(this.log, [`series:${seriesId}`, `command:${deviceId}/${commandId}`], async () => {
      await this.refresh();
      const request = prepare();
      if (!request) return;
      if ((request.kind === 'create-series' ? request.input.seriesId : request.seriesId) !== seriesId)
        throw new TodoConflictError('Prepared Todo series changed');
      await this.executeRequest(deviceId, commandId, request, request.kind === 'create-series' ? null : expected,
        undefined, undefined, true);
    });
  }

  private async executeRequest(deviceId: string, commandId: string, request: TodoRequest, expectedHeads: string[] | null,
    expectedOrderHeads?: TodoOrderExpectations, expectedScheduleHeads?: Record<string, string[]>, preparedSeries = false): Promise<Receipt> {
    validId(deviceId); validId(commandId);
    if (request.kind === 'create-series') validId(request.input.seriesId);
    else if (request.kind === 'revise-series') validId(request.seriesId);
    else if (request.kind === 'materialize') { validId(request.seriesId); validDate(request.date); validDate(request.today); }
    else if (request.kind === 'reorder') validDate(request.date);
    else if (request.kind === 'reorder-unscheduled') orderKey({ date: null, projectId: request.projectId });
    else if (request.kind === 'project-reorder') validId(request.projectId);
    else if (request.kind === 'project-create') { validId(request.projectId); validId(request.input.todoId); }
    else if (request.kind === 'project-transfer') { validId(request.todoId); validId(request.sourceProjectId); validId(request.targetProjectId); }
    else if (request.kind === 'project-undo-transfer') { validId(request.todoId); validId(request.fromProjectId); validId(request.toProjectId); }
    else if (request.kind === 'metric-create') validId(request.definition.metricId);
    else if (request.kind === 'metric-revise' || request.kind === 'metric-observe') validId(request.metricId);
    else validId(request.kind === 'create' ? request.input.todoId : request.todoId);
    if ((request.kind === 'metric-revise' || request.kind === 'metric-observe') && expectedHeads === null)
      throw new TodoConflictError('Metric updates require an observed metric revision');
    const draft = copy(request), expected = expectedHeads === null ? null : [...expectedHeads].sort();
    const orderGuard = expectedOrderHeads && copy(expectedOrderHeads);
    const scheduleGuard = Object.fromEntries(Object.entries(expectedScheduleHeads ?? {}).map(([date, heads]) => [date, [...heads].sort()]));
    const atomic = draft.kind === 'arrange' || draft.kind === 'create' &&
      draft.insertAtFront === true && draft.input.scheduledDate === null;
    const metricCommand = draft.kind === 'metric-create' || draft.kind === 'metric-revise' || draft.kind === 'metric-observe' ||
      (draft.kind === 'create' || draft.kind === 'project-create' || draft.kind === 'add-child') && draft.initialQuantityMetric !== undefined;
    const topologyCommand = draft.kind === 'add-child' || draft.kind === 'remove-child' ||
      draft.kind === 'restore-child' || draft.kind === 'reorder-children';
    const quantityRecurrence = draft.kind === 'materialize' && (draft.withQuantity === true || draft.firstTodoId !== undefined) ||
      draft.kind === 'create-series' && (draft.input.quantityTemplates !== undefined || draft.input.firstTodoId !== undefined);
    const commandVersion = quantityRecurrence ? TODO_QUANTITY_RECURRENCE_VERSION
      : topologyCommand ? TODO_ROOT_QUANTITY_COMMAND_VERSION
      : metricCommand || draft.kind === 'quantity' ? TODO_LEAF_QUANTITY_COMMAND_VERSION
      : atomic ? TODO_ATOMIC_COMMAND_VERSION : TODO_COMMAND_VERSION;
    if (atomic && (!this.policy.allowAtomicV5 || !orderGuard || draft.kind === 'arrange' && expected === null))
      throw new TodoConflictError('Atomic v5 requires isolated write capability, explicit order and Todo heads');
    const writesQuantity = draft.kind === 'materialize' && draft.withQuantity === true ||
      draft.kind === 'create-series' && draft.input.quantityTemplates !== undefined;
    if ((metricCommand || writesQuantity) && this.policy.metricWritesDisabled)
      throw new TodoConflictError('恢复模式下指标为只读');
    if (draft.kind === 'restore' && expected === null)
      throw new TodoConflictError('Todo restore requires an expected tombstone revision');
    const eventId = `${deviceId}/${commandId}`;
    const firstAttempt = this.unsubmitted.delete(commandId);
    // Restore-child locks its exact nested parent; refresh first so the immutable removal evidence is current.
    if (draft.kind === 'restore-child') await this.refresh();
    const run = async (): Promise<Receipt> => {
      const existingReceipt = async (): Promise<Receipt | null> => {
        const known = this.commands.get(eventId);
        if (!known) {
          const retry = this.base?.retries.get(eventId);
          if (!retry) {
            if (!firstAttempt && this.log.readCheckpoint && /^swc(?:0|[0-9a-f]{64})\./.test(commandId) &&
                !commandId.startsWith(this.commandPrefix()))
              throw new TodoConflictError('Expired Todo command. Refresh before editing');
            return null;
          }
          if ((!retry.receipt && !retry.project) || retry.input !== digest([draft, expected, scheduleGuard, atomic ? orderGuard : null]))
            throw new TodoConflictError('Old command ID cannot be reused');
          return restoredReceipt(this.base!, retry);
        }
        if (!equal(known.request, draft) || !equal(known.expectedHeads, expected) ||
            !equal(known.expectedScheduleHeads ?? {}, scheduleGuard) ||
            (atomic && !equal(known.expectedOrderHeads, orderGuard)))
          throw new TodoConflictError('Command ID reused with different input');
        if (this.log.confirmAppend) {
          const raw = [...this.rawCommands].find(([, event]) => event === known)![0];
          await this.log.confirmAppend(eventId, raw);
        }
        return receipt(expandObservation(known, this.commands, this.base));
      };
      const mutationScopes = (effect: TodoEffect): string[] => [...new Set([
        ...effect.orders.map(orderScopeId),
        ...implicitProjectScopes(effect),
        ...effectScopes(effect).filter(scope => scope.startsWith('schedule-day:'))
      ])].sort();
      // Ordinary captures already name their only order lock. A project
      // assignment leaves a dated list unchanged but moves an unscheduled
      // task between two lists. Predict their locks before reading the log.
      // The locked read still verifies every scope, guard and receipt below.
      const capture = draft.kind === 'create' && !draft.input.occurrence &&
        !draft.initialQuantityMetric && !draft.input.projectId
        ? orderScopeId(typeof draft.input.scheduledDate === 'string'
          ? { date: draft.input.scheduledDate } : { date: null, projectId: null })
        : undefined;
      let assignment: string[] | undefined;
      if (draft.kind === 'patch' && draft.patch.projectId !== undefined && Object.keys(draft.patch).length === 1) {
        const root = this.state.todos.get(draft.todoId);
        if (root && !root.deleted && !root.occurrence?.skippedAt && root.projectId !== draft.patch.projectId) {
          const projects = [root.projectId, draft.patch.projectId];
          assignment = projects.filter((id): id is string => id !== null).map(id => orderScopeId(projectOrderScope(id)));
          if (root.scheduledDate === null)
            for (const projectId of projects) assignment.push(orderScopeId({ date: null, projectId }));
          assignment.sort();
        }
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        let initialEffect: TodoEffect | undefined, scopes: string[];
        if (draft.kind === 'project-reorder') scopes = [primaryScope(draft)];
        else if (capture && attempt === 0) scopes = [capture];
        else if (assignment?.length && attempt === 0) scopes = assignment;
        else {
          if (!preparedSeries || attempt > 0) await this.refresh();
          const known = await existingReceipt(); if (known) return known;
          initialEffect = buildEffect(this.state, draft, commandVersion);
          assertNewQuantityTopology(this.state, draft, initialEffect);
          scopes = draft.kind === 'reorder' || draft.kind === 'reorder-unscheduled' ? [primaryScope(draft)] : mutationScopes(initialEffect);
        }
        const write = async (): Promise<Receipt | null> => {
          let effect = initialEffect;
          if (!effect || scopes.length) {
            await this.refresh();
            const known = await existingReceipt(); if (known) return known;
            effect = buildEffect(this.state, draft, commandVersion);
            assertNewQuantityTopology(this.state, draft, effect);
          }
          verifyExpected(this.state, draft, expected);
          // External rescheduling may change the needed locks while this command waits.
          const currentScopes = draft.kind === 'reorder' || draft.kind === 'reorder-unscheduled' || draft.kind === 'project-reorder' ? [primaryScope(draft)] : mutationScopes(effect);
          if (!equal(scopes, currentScopes)) return null;
          if (orderGuard) verifyOrderExpected(this.state, effect, orderGuard);
          verifyScheduleExpected(this.state, effect, scheduleGuard);
          const touchedDates = new Set([...effect.orders.map(o => 'date' in o ? o.date : null), effect.before?.scheduledDate, effect.after?.scheduledDate]);
          for (const date of touchedDates) if (date && this.policy.isDateLocked(date)) throw new TodoConflictError(`Todo date is locked: ${date}`);
          const preview = mergeVerifiedEffect(this.state, effect); // Validate global IDs and date membership before writing.
          if (draft.kind !== 'restore') assertNoTimeBlockConflict(preview, effect.timeBlock?.todoId ?? null);
          const membership = implicitProjectScopes(effect);
          if (membership.length && commandVersion === TODO_ROOT_QUANTITY_COMMAND_VERSION)
            throw new TodoConflictError('Child topology cannot change project membership');
          const protocol = membership.length && commandVersion !== TODO_ROOT_QUANTITY_COMMAND_VERSION
            ? { version: PROJECT_MEMBERSHIP_VERSION, intentVersion: commandVersion } as const
            : { version: commandVersion } as const;
          const body: Command = { ...protocol, deviceId, commandId, eventId,
            parents: scopeParents(this.state, [...effectScopes(effect), ...membership], commandVersion >= 7), expectedHeads: expected, expectedScheduleHeads: scheduleGuard,
            ...(atomic ? { expectedOrderHeads: orderGuard } : {}), request: draft, ...effect };
          const anchor = this.policy.compactProjectObservations && body.version === 10 &&
            !Object.keys(scheduleGuard).length && (observationParent(body, effect.metric?.before, this.commands)?.sha256 ??
              (equal(body.expectedHeads, body.parents) && observationAnchor(this.base, body)));
          if (!anchor) return receipt(await this.appendVerified({ ...body, sha256: digest(body) }));
          const stored = observationCommand(body, anchor);
          const confirmed = await this.appendVerified({ ...stored, sha256: digest(stored) });
          return receipt(expandObservation(confirmed, this.commands, this.base));
        };
        const result = scopes.length ? await serialize(this.log, scopes, write) : await write();
        if (result) return result;
      }
      throw new TodoConflictError('Todo order/schedule scopes changed repeatedly; retry the command');
    };
    return preparedSeries ? run() : serialize(this.log, [...requestLocks(draft, this.state), `command:${eventId}`], run);
  }
}

export class TodoCommandService {
  readonly store: TodoStore;
  readonly deviceId: string;
  constructor(store: TodoStore, deviceId: string) { validId(deviceId); this.store = store; this.deviceId = deviceId; }
  private scheduleHeads(todoId: string, extraDates: (string | null | undefined)[] = [], includeWithoutBlock = false): Record<string, string[]> {
    const block = this.store.timeBlockLookup(todoId) ?? this.store.deletedTimeBlockLookup(todoId);
    if (!block && !includeWithoutBlock) return {};
    const todo = this.store.lookup(todoId);
    const dates = [...new Set([todo?.scheduledDate, ...extraDates].filter((date): date is string => typeof date === 'string'))];
    return Object.fromEntries(dates.map(date => [date, this.store.scheduleRevision(date)]));
  }
  /** Typed UI intent port; same validator, immutable capture and owner as named commands. */
  dispatch(commandId: string, request: TodoRequest, expectedHeads: string[] | null, expectedOrderHeads?: TodoOrderExpectations,
    expectedScheduleHeads?: Record<string, string[]>): Promise<TodoCommandReceipt> {
    return this.store.execute(this.deviceId, commandId, request, expectedHeads, expectedOrderHeads, expectedScheduleHeads);
  }
  createSeries(commandId: string, input: TodoSeries): Promise<TodoSeriesReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'create-series', input }, null);
  }
  reviseSeries(commandId: string, seriesId: string, patch: TodoSeriesPatch, expectedHeads: string[] | null = null): Promise<TodoSeriesReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'revise-series', seriesId, patch }, expectedHeads);
  }
  prepareSeries(commandId: string, seriesId: string, expectedHeads: string[], prepare: () => SeriesRequest | null): Promise<void> {
    return this.store.executePreparedSeries(this.deviceId, commandId, seriesId, expectedHeads, prepare);
  }
  materializeOccurrence(commandId: string, seriesId: string, date: string, today: string,
    first?: { todoId: string; template: Pick<TodoSeries, 'template' | 'quantityTemplates'> }): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'materialize', seriesId, date, today,
      ...(this.store.seriesLookup(seriesId)?.quantityTemplates ? { withQuantity: true } : {}),
      ...(first ? { firstTodoId: first.todoId, firstTemplate: first.template } : {}) }, null);
  }
  skipOccurrence(commandId: string, todoId: string, on: string, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'skip', todoId, on }, expectedHeads, undefined, this.scheduleHeads(todoId));
  }
  setOccurrenceCompleted(commandId: string, todoId: string, completed: boolean, at: string, on: string, targetId = todoId,
    expectedHeads: string[] | null = null, manualActualMinutes?: number): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId,
      { kind: 'complete', todoId, targetId, completed, at, on, ...(manualActualMinutes === undefined ? {} : { manualActualMinutes }) }, expectedHeads);
  }
  setOccurrenceQuantity(commandId: string, todoId: string, targetId: string, current: number, at: string, on: string,
    expectedHeads: string[] | null = null, manualActualMinutes?: number): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId,
      { kind: 'quantity', todoId, targetId, current, at, on, ...(manualActualMinutes === undefined ? {} : { manualActualMinutes }) }, expectedHeads);
  }
  create(commandId: string, input: NewTodo): Promise<TodoReceipt> { return this.store.execute(this.deviceId, commandId, { kind: 'create', input }, null); }
  createQuantity(commandId: string, input: NewTodo, definition: MetricDefinition, openingObservation: MetricObservation): Promise<TodoReceipt> {
    if (definition.owner.kind !== 'todo' || input.todoId !== definition.owner.todoId)
      return Promise.reject(new TodoConflictError('Quantity Todo and Metric owner differ'));
    return this.store.execute(this.deviceId, commandId, { kind: 'create', input: { ...input, quantity: null },
      initialQuantityMetric: definition, initialQuantityObservations: [openingObservation] }, null);
  }
  createMetric(commandId: string, definition: MetricDefinition, initialObservations: MetricObservation[] = []): Promise<MetricReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'metric-create', definition, initialObservations }, null) as Promise<MetricReceipt>;
  }
  reviseMetric(commandId: string, metricId: string, definition: MetricDefinition, expectedRevision: number, expectedHeads: string[]): Promise<MetricReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'metric-revise', metricId, definition, expectedRevision }, expectedHeads) as Promise<MetricReceipt>;
  }
  recordMetricObservation(commandId: string, metricId: string, observation: MetricObservation, expectedHeads: string[]): Promise<MetricReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'metric-observe', metricId, observation }, expectedHeads) as Promise<MetricReceipt>;
  }
  /** One v5 event: creates a non-Project Inbox root and prepends the canonical unscheduled order. */
  createUnscheduledFront(commandId: string, input: Omit<NewTodo, 'scheduledDate' | 'projectId' | 'occurrence'>,
    expectedUnscheduledHeads: string[]): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'create',
      input: { ...input, scheduledDate: null, projectId: null }, insertAtFront: true }, null,
      { [orderScopeId({ date: null, projectId: null })]: expectedUnscheduledHeads });
  }
  /** Capture all revisions once at admission; retries MUST reuse the exact arguments and commandId. */
  arrange(commandId: string, todoId: string, date: string | null, block: Omit<TimeBlock, 'todoId'> | null,
    expected: { todoHeads: string[]; orderHeads: TodoOrderExpectations; scheduleHeads: Record<string, string[]> }): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'arrange', todoId, date, block },
      expected.todoHeads, expected.orderHeads, expected.scheduleHeads);
  }
  /** One durable Project creation + front-placement, independent of Inbox order. */
  createProject(commandId: string, projectId: string, input: NewTodo, projectOrderRevision: string[]): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'project-create', projectId,
      input, targetPosition: 'front', projectOrderRevision }, null);
  }
  reorderProject(commandId: string, projectId: string, ids: string[], expectedRevision: string[]): Promise<TodoProjectOrderReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'project-reorder', projectId, ids, expectedRevision }, null);
  }
  /** G14: Today creation and date-front insertion commit together as one authoritative command. */
  createToday(commandId: string, date: string, input: Omit<NewTodo, 'scheduledDate' | 'projectId'>): Promise<TodoReceipt> {
    validDate(date);
    return this.store.execute(this.deviceId, commandId,
      { kind: 'create', input: { ...input, scheduledDate: date, projectId: null }, insertAtFront: true }, null);
  }
  patch(commandId: string, todoId: string, patch: TodoPatch, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    const current = this.store.lookup(todoId);
    const scheduleHeads = patch.scheduledDate !== undefined && patch.scheduledDate !== current?.scheduledDate
      ? this.scheduleHeads(todoId, [patch.scheduledDate]) : {};
    return this.store.execute(this.deviceId, commandId, { kind: 'patch', todoId, patch }, expectedHeads, undefined, scheduleHeads);
  }
  /** G16 changes a single Todo relation; dated order remains stable, undated scope moves atomically. */
  setProject(commandId: string, todoId: string, projectId: string | null, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.patch(commandId, todoId, { projectId }, expectedHeads);
  }
  remove(commandId: string, todoId: string, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'delete', todoId }, expectedHeads, undefined, this.scheduleHeads(todoId));
  }
  /** G20 reactivates the exact tombstone and original sibling order; not create(newId). */
  restore(commandId: string, todoId: string, expectedHeads: string[]): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'restore', todoId }, expectedHeads, undefined, this.scheduleHeads(todoId));
  }
  setCompleted(commandId: string, todoId: string, completed: boolean, at: string, targetId = todoId,
    expectedHeads: string[] | null = null, manualActualMinutes?: number): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId,
      { kind: 'complete', todoId, targetId, completed, at, ...(manualActualMinutes === undefined ? {} : { manualActualMinutes }) }, expectedHeads);
  }
  /** G11 ordinary all-cancel; old setCompleted(false) remains exact historical Undo for replay compatibility. */
  cancelCompletion(commandId: string, todoId: string, at: string, targetId = todoId, expectedHeads: string[] | null = null, on?: string): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'cancel-completion', todoId, targetId, at, ...(on === undefined ? {} : { on }) }, expectedHeads);
  }
  setQuantity(commandId: string, todoId: string, targetId: string, current: number, at: string,
    expectedHeads: string[] | null = null, manualActualMinutes?: number): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId,
      { kind: 'quantity', todoId, targetId, current, at, ...(manualActualMinutes === undefined ? {} : { manualActualMinutes }) }, expectedHeads);
  }
  addChild(commandId: string, todoId: string, parentId: string, child: NewTodoChild, at: string, expectedHeads: string[] | null = null, on?: string): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'add-child', todoId, parentId, child, at, ...(on === undefined ? {} : { on }) }, expectedHeads);
  }
  editChild(commandId: string, todoId: string, targetId: string, patch: TodoChildPatch, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'edit-child', todoId, targetId, patch }, expectedHeads);
  }
  removeChild(commandId: string, todoId: string, targetId: string, at: string, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'remove-child', todoId, targetId, at }, expectedHeads);
  }
  /** Identity-faithful inverse: snapshot is sourced from the same canonical log.
   * Require the precise remove-child event ID and a fresh root revision.
   * Never emulate Undo by addChild(new ID) or a second child writer. */
  restoreChild(commandId: string, todoId: string, targetId: string, removedBy: string, at: string,
    expectedHeads: string[]): Promise<TodoReceipt> {
    if (!Array.isArray(expectedHeads)) return Promise.reject(new TodoConflictError('Child restore requires explicit root revision'));
    return this.store.execute(this.deviceId, commandId, { kind: 'restore-child', todoId, targetId, removedBy, at }, expectedHeads);
  }
  reorderChildren(commandId: string, todoId: string, parentId: string, ids: string[], expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'reorder-children', todoId, parentId, ids }, expectedHeads);
  }
  setWeight(commandId: string, todoId: string, targetId: string, weight: number, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'weight', todoId, targetId, weight }, expectedHeads);
  }
  setTimeBlock(commandId: string, todoId: string, block: Omit<TimeBlock, 'todoId'>, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'set-time-block', todoId, block }, expectedHeads, undefined, this.scheduleHeads(todoId, [], true));
  }
  clearTimeBlock(commandId: string, todoId: string, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'clear-time-block', todoId }, expectedHeads, undefined, this.scheduleHeads(todoId));
  }
  schedule(commandId: string, todoId: string, date: string | null, expectedHeads: string[] | null = null): Promise<TodoReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'schedule', todoId, date }, expectedHeads, undefined, this.scheduleHeads(todoId, [date]));
  }
  reorder(commandId: string, date: string, ids: string[], expectedHeads: string[] | null = null): Promise<TodoOrderReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'reorder', date, ids }, expectedHeads);
  }
  reorderUnscheduled(commandId: string, projectId: string | null, ids: string[], expectedHeads: string[] | null = null): Promise<TodoUnscheduledOrderReceipt> {
    return this.store.execute(this.deviceId, commandId, { kind: 'reorder-unscheduled', projectId, ids }, expectedHeads);
  }
}
export class TodoQuery {
  readonly store: TodoStore;
  constructor(store: TodoStore) { this.store = store; }
  series(seriesId: string, revision?: string): TodoSeries | null { return this.store.seriesLookup(seriesId, revision); }
  metric(metricId: string): MetricAggregateState | null { return this.store.metricLookup(metricId); }
  metricsForOwner(owner: MetricDefinition['owner']): MetricAggregateState[] { return this.store.metricsForOwner(owner); }
  projectMetricDefinitionAt(id: string, knownAt: string): MetricDefinition | null {
    return this.store.projectMetricDefinitionAt(id, knownAt);
  }
  workspaceTimeZone(): string | null { return this.store.workspaceTimeZone(); }
  metricEvaluation(metricId: string, options: { asOf: string; knownAt?: string }): MetricEvaluation | null {
    const state = this.store.metricLookup(metricId);
    return state ? evaluateMetric(state.definition, state.observations, { ...options, timeZone: state.definition.workspaceTimeZone }) : null;
  }
  timeBlock(todoId: string): TimeBlock | null { return this.store.timeBlockLookup(todoId); }
  timeBlocks(date?: string): TimeBlock[] {
    if (date !== undefined) validDate(date);
    return this.store.timeBlockSnapshot().filter(block => {
      const todo = this.store.lookup(block.todoId);
      return Boolean(todo && !todo.deleted && todo.scheduledDate !== null && (date === undefined || todo.scheduledDate === date));
    }).sort((a, b) => {
      const aDate = this.store.lookup(a.todoId)?.scheduledDate ?? '', bDate = this.store.lookup(b.todoId)?.scheduledDate ?? '';
      return aDate.localeCompare(bDate) || a.startMinute - b.startMinute || a.todoId.localeCompare(b.todoId);
    });
  }
  timeBlockConflicts(date?: string): TimeBlockConflict[] {
    if (date !== undefined) validDate(date);
    const placements = this.store.timeBlockSnapshot().flatMap(block => {
      const todo = this.store.lookup(block.todoId);
      return todo && !todo.deleted && todo.scheduledDate !== null ? [{ date: todo.scheduledDate, block }] : [];
    });
    const conflicts = findTimeBlockConflicts(placements);
    return date === undefined ? conflicts : conflicts.filter(conflict => conflict.dates.includes(date));
  }
  occurrence(seriesId: string, date: string): Todo | null { return this.store.occurrenceLookup(seriesId, date); }
  occurrenceStatus(todoId: string, on: string): ReturnType<typeof todoOccurrenceStatus> {
    const todo = this.store.lookup(todoId); if (!todo) throw Error('Todo is missing'); return todoOccurrenceStatus(todo, on);
  }
  carryover(on: string): Todo[] {
    validDate(on);
    return this.read({includeCompleted:false}).filter(todo => todo.occurrence?.carryover && !todo.completed && todo.scheduledDate !== null && todo.scheduledDate < on);
  }
  get(todoId: string, includeDeleted = false): Todo | null {
    const todo = this.store.lookup(todoId); return todo && (includeDeleted || !todo.deleted) ? todo : null;
  }
  node(todoId: string): TodoNodeProjection | null { return this.store.locate(todoId); }
  progress(query: Pick<TodoFilter, 'date' | 'projectId'> = {}): TodoProgressSummary {
    return this.store.summarize(query);
  }
  read(query: TodoFilter = {}): Todo[] { return this.store.select(query); }
}
