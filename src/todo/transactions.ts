import { forkTable } from './snapshot-map';
import { canonical, copy, newTodo, normalizeCompletion, validateTodo, validDate, TODO_FIELDS,
  type NewTodoChild, type TodoChildPatch, type NewTodo, type Todo, type TodoPatch, type TodoChild } from './model';
import { allNodes, appendChild, cancelNodeCompletion, clearCompletionUndo, completionFacts, editChild, pathToNode, removeChild, restoreRemovedChild, reorderChildren, setNodeCompleted, setNodeQuantity, setNodeWeight, type RemovedChildEvidence } from './domain';
import { instantiateOccurrence, occurrenceChildId, TODO_QUANTITY_RECURRENCE_VERSION, occurrenceKey, occurrenceTodoId, seriesVersion, validateSeries, type TodoSeries, type TodoSeriesPatch } from './series';
import { orderKey, orderScopeId, projectOrderScope, todoOrderScope, type TodoOrderScope, type OrderChange } from './order';
import { validateTimeBlock, resolveTimeBlockInterval, type TimeBlock } from './time-block';
import { evaluateMetric, localDateStart, validateMetricDefinition, type MetricDefinition, type MetricObservation } from './metric-evaluator';
import { newQuantityMetric } from './quantity-metric';
import { removeSmartFocusResourceReferenceFromOverride } from '../focus/smart-focus-references';

export class TodoConflictError extends Error {}
export interface TodoArrangementPlacement { anchorId: string; side: 'before' | 'after'; }
export interface MetricAggregateState { definition: MetricDefinition; observations: MetricObservation[]; }
export type MetricRequest = { kind: 'metric-create'; definition: MetricDefinition; initialObservations?: MetricObservation[] }
  | { kind: 'metric-revise'; metricId: string; definition: MetricDefinition; expectedRevision: number }
  | { kind: 'metric-observe'; metricId: string; observation: MetricObservation };
export type TodoRequest = { kind: 'create'; input: NewTodo; insertAtFront?: true; initialQuantityMetric?: MetricDefinition; initialQuantityObservations?: MetricObservation[] } | MetricRequest | { kind: 'patch'; todoId: string; patch: TodoPatch }
  | { kind: 'delete'; todoId: string } | { kind: 'restore'; todoId: string } | { kind: 'schedule'; todoId: string; date: string | null }
  | { kind: 'arrange'; todoId: string; date: string | null; block: Omit<TimeBlock, 'todoId'> | null; placement?: TodoArrangementPlacement }
  | { kind: 'complete'; todoId: string; targetId: string; completed: boolean; at: string; on?: string; manualActualMinutes?: number }
  | { kind: 'cancel-completion'; todoId: string; targetId: string; at: string; on?: string }
  | { kind: 'quantity'; todoId: string; targetId: string; current: number; at: string; on?: string; manualActualMinutes?: number }
  | { kind: 'create-series'; input: TodoSeries }
  | { kind: 'revise-series'; seriesId: string; patch: TodoSeriesPatch }
  | { kind: 'materialize'; seriesId: string; date: string; today: string; withQuantity?: true; firstTodoId?: string; firstTemplate?: Pick<TodoSeries, 'template' | 'quantityTemplates'> }
  | { kind: 'skip'; todoId: string; on: string }
  | { kind: 'add-child'; todoId: string; parentId: string; child: NewTodoChild; at: string; on?: string;
      initialQuantityMetric?: MetricDefinition; initialQuantityObservations?: MetricObservation[] }
  | { kind: 'edit-child'; todoId: string; targetId: string; patch: TodoChildPatch }
  | { kind: 'remove-child'; todoId: string; targetId: string; at: string }
  | { kind: 'restore-child'; todoId: string; targetId: string; removedBy: string; at: string }
  | { kind: 'reorder-children'; todoId: string; parentId: string; ids: string[] }
  | { kind: 'weight'; todoId: string; targetId: string; weight: number }
  | { kind: 'reorder'; date: string; ids: string[] }
  | { kind: 'reorder-unscheduled'; projectId: string | null; ids: string[] }
  | { kind: 'project-create'; input: NewTodo; projectId: string; targetPosition: 'front'; projectOrderRevision: string[];
      initialQuantityMetric?: MetricDefinition; initialQuantityObservations?: MetricObservation[] }
  | { kind: 'project-reorder'; projectId: string; ids: string[]; expectedRevision: string[] }
  | { kind: 'project-transfer'; todoId: string; sourceProjectId: string; targetProjectId: string;
      sourceBeforeId: string | null; sourceAfterId: string | null; targetPosition: 'front';
      sourceOrderRevision: string[]; targetOrderRevision: string[]; todoRevision: string[] }
  | { kind: 'project-undo-transfer'; todoId: string; fromProjectId: string; toProjectId: string;
      placement: { afterId: string } | { beforeId: string } | { front: true };
      fallbackNotice: string | null; todoRevision: string[]; sourceOrderRevision: string[]; targetOrderRevision: string[];
      transferEventId?: string }
  | { kind: 'set-time-block'; todoId: string; block: Omit<TimeBlock, 'todoId'> }
  | { kind: 'clear-time-block'; todoId: string };
export type SeriesRequest = Extract<TodoRequest, { kind: 'create-series' | 'revise-series' }>;
export type OrderRequest = Extract<TodoRequest, { kind: 'reorder' | 'reorder-unscheduled' | 'project-reorder' }>;
export type EntityRequest = Exclude<TodoRequest, SeriesRequest | OrderRequest | MetricRequest>;
export interface TimeBlockChange { todoId: string; before: TimeBlock | null; after: TimeBlock | null; }
/** Internal maintenance intent, never accepted as an ordinary Todo UI command. */
export interface SmartFocusResourceCleanupRequest {
  kind: 'smart-focus-resource-cleanup';
  resourceId: string;
  targets: { kind: 'todo' | 'series'; id: string; expectedHeads: string[] }[];
}
export const smartFocusCleanupScope = (target: SmartFocusResourceCleanupRequest['targets'][number]): string =>
  `${target.kind}:${target.id}`;

type OccurrenceMetricOpening = { metricId: string; after: MetricAggregateState };

export interface TodoEffect { todoId: string | null; before: Todo | null; after: Todo | null; orders: OrderChange[];
  /** Additional nested Todo identities affected by v7 child-topology commands. */
  todoScopes?: string[];
  /** One v11 resource cleanup; replay uses the same merges and heads as the individual rule edits. */
  smartFocusCleanup?: TodoEffect[];
  series?: { seriesId: string; before: TodoSeries | null; after: TodoSeries };
  timeBlock?: TimeBlockChange;
  metric?: { metricId: string; before: MetricAggregateState | null; after: MetricAggregateState };
  occurrenceMetrics?: OccurrenceMetricOpening[];
}
// At a verified cut the value of a large field may be represented by the
// immutable root that owns it. Never point to a mutable current-state lookup.
export type WriteValue = string | { root:Todo; field:'description'|'completionUndo' };
export const writeText = (value:WriteValue) => typeof value === 'string'
  ? value : canonical(value.root[value.field] ?? null);

export interface TodoState {
  todos: Map<string, Todo>;
  series: Map<string, TodoSeries>;
  seriesVersions: Map<string, TodoSeries>;
  occurrences: Map<string, string>;
  /** Rebuildable original occurrence creation, for harmless duplicate births arriving after edits. */
  births: Map<string, Todo>;
  orders: Map<string, string[]>;
  /** Immutable deletion's exact former order, derived from command replay, never a second Todo owner. */
  deletedOrders: Map<string, OrderChange>;
  timeBlocks: Map<string, TimeBlock>;
  metrics: Map<string, MetricAggregateState>;
  /** Delete undo snapshots are rebuilt from the same immutable command stream. */
  deletedTimeBlocks: Map<string, TimeBlock>;
  /** Replay-derived, immutable removal snapshots. Remain reserved under their original root. */
  deletedChildren: Map<string, RemovedChildEvidence>;
  heads: Map<string, string[]>;
  ownership: Map<string, string>;
  /** Maximal field writers, preserving causal conflicts even after an ABA value change. */
  writes: Map<string, Map<string, WriteValue>>;
}
export const emptyState = (): TodoState => ({ todos: new Map(), series: new Map(), seriesVersions: new Map(), occurrences: new Map(), births: new Map(),
  orders: new Map(), deletedOrders: new Map(), timeBlocks: new Map(), metrics: new Map(), deletedTimeBlocks: new Map(), deletedChildren: new Map(),
  heads: new Map(), ownership: new Map(), writes: new Map() });
export const equal = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);
export const activeProject = (todo: Todo | null | undefined): string | null =>
  todo && !todo.deleted && !todo.occurrence?.skippedAt ? todo.projectId : null;

/** A regular Todo edit can change a cross-date project sequence without
 * carrying an explicit reorder. Both the departing and receiving scope matter. */
export function implicitProjectScopes(effect: TodoEffect): string[] {
  const from = activeProject(effect.before), to = activeProject(effect.after);
  if (from === to) return [];
  return [from, to].filter((id): id is string => id !== null &&
    !effect.orders.some(order => 'project' in order && order.project === id))
    .map(id => orderScopeId(projectOrderScope(id)));
}
export const rootId = (request: EntityRequest): string => request.kind === 'create' || request.kind === 'project-create' ? request.input.todoId : request.kind === 'materialize' ? request.firstTodoId ?? occurrenceTodoId(request.seriesId, request.date) : request.todoId;
export const primaryScope = (request: TodoRequest): string => request.kind === 'reorder' ? `date:${request.date}`
  : request.kind === 'reorder-unscheduled' ? orderScopeId({ date: null, projectId: request.projectId })
  : request.kind === 'project-reorder' ? orderScopeId(projectOrderScope(request.projectId))
  : request.kind === 'create-series' ? `series:${request.input.seriesId}` : request.kind === 'revise-series' ? `series:${request.seriesId}`
  : request.kind === 'materialize' ? `slot:${occurrenceKey(request.seriesId, request.date)}`
  : request.kind === 'metric-create' ? `metric:${request.definition.metricId}`
  : request.kind === 'metric-revise' || request.kind === 'metric-observe' ? `metric:${request.metricId}`
  : `todo:${rootId(request)}`;
export const effectScopes = (effect: TodoEffect): string[] => [...new Set([
  ...(effect.smartFocusCleanup?.flatMap(effectScopes) ?? []),
  ...(effect.todoId ? [`todo:${effect.todoId}`] : []), ...(effect.todoScopes ?? []), ...effect.orders.map(orderScopeId),
  ...(effect.metric ? [`metric:${effect.metric.metricId}`,
    // An independently created Todo metric must depend on its owner birth.
    // Otherwise a cold replay sees a metric creation without a causal Todo.
    ...(effect.todoId === null && effect.metric.before === null && effect.metric.after?.definition.owner.kind === 'todo'
      ? [`todo:${effect.metric.after.definition.owner.todoId}`] : [])] : []),
  ...(effect.occurrenceMetrics?.map(metric => `metric:${metric.metricId}`) ?? []),
  ...(effect.series ? [`series:${effect.series.seriesId}`] : []),
  ...(effect.timeBlock ? [`time-block:${effect.timeBlock.todoId}`,
    ...[...new Set([effect.before?.scheduledDate, effect.after?.scheduledDate].filter((date): date is string => date !== null && date !== undefined))]
      .map(date => `schedule-day:${date}`)] : []),
  ...(effect.after?.occurrence ? [`slot:${occurrenceKey(effect.after.occurrence.seriesId, effect.after.occurrence.originScheduledDate)}`,
    ...(!effect.before?.occurrence ? [`series:${effect.after.occurrence.seriesId}`] : [])] : [])
])].sort();
export const scopeParents = (state: TodoState, scopes: string[], includeNestedRoot = false): string[] => [...new Set(scopes.flatMap(scope => {
  const direct = state.heads.get(scope);
  if (scope.startsWith('todo:')) {
    const childId = scope.slice(5), rootId = state.ownership.get(childId);
    const inherited = rootId && rootId !== childId ? state.heads.get(`todo:${rootId}`) ?? [] : [];
    // v7 topology commands depend on both the nested parent's own metric head
    // and its root aggregate head. Older commands retain their exact v3-v6 scope rule.
    if (includeNestedRoot && rootId && rootId !== childId) return [...(direct ?? []), ...inherited];
    if (direct?.length) return direct;
    if (rootId && rootId !== childId) return inherited;
  }
  return direct ?? [];
}))].sort();

// Cache only validated, privately owned JSON snapshots. No
// mutable input, caller-owned definition or query result is trusted by identity.
const checkedProjects = new WeakSet<MetricAggregateState>();
function freezeJson(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const nested of Object.values(value)) freezeJson(nested);
  Object.freeze(value);
}
function projectSnapshot(value: MetricAggregateState): MetricAggregateState {
  if (checkedProjects.has(value)) return value;
  const owned = copy(value);
  validateMetricState(owned);
  // Some old definitions contain identical duplicate opening rows. Keep the
  // original normalization path until a merge has coalesced those IDs.
  if (new Set(owned.observations.map(o => o.observationId)).size === owned.observations.length) {
    freezeJson(owned);
    checkedProjects.add(owned);
  }
  return owned;
}
function validateMetricState(value: MetricAggregateState): void {
  if (checkedProjects.has(value)) return;
  validateMetricDefinition(value.definition);
  const latestPeriod = value.observations.reduce((latest, item) => {
    const date = item.periodKey ?? item.occurredAt.slice(0, 10);
    return date > latest ? date : latest;
  }, value.definition.validFrom);
  evaluateMetric(value.definition, value.observations, { asOf: latestPeriod, timeZone: value.definition.workspaceTimeZone });
}

// Caller has a validated, frozen prefix under the exact same rule and a fresh
// observation ID. An independent daily addition cannot invalidate prior rows.
// Even a full JS array of safe integers sums to a finite number. Corrections,
// command reuse and other numeric ranges still require the full evaluation.
function validateProjectAppend(before: MetricAggregateState, after: MetricAggregateState, item: MetricObservation): void {
  const def = before.definition;
  const independent = def.projectPolicy?.bucket === 'day' && def.valueSemantics === 'event-delta' &&
    def.window.kind === 'all-history' && def.sampling.kind === 'ad-hoc' && def.windowAggregate === 'sum' &&
    item.correctsObservationId === undefined && item.retractsObservationId === undefined &&
    Number.isSafeInteger(item.value) && before.observations.every(o =>
      o.commandId !== item.commandId && (o.value === null || Number.isSafeInteger(o.value)));
  validateMetricState(independent ? { definition: def, observations: [item] } : after);
}

function metricEffect(state: TodoState, request: MetricRequest, protocolVersion = 6): TodoEffect {
  const metricId = request.kind === 'metric-create' ? request.definition.metricId : request.metricId;
  const before = state.metrics.get(metricId) ?? null;
  if (request.kind === 'metric-create') {
    if (before) throw new TodoConflictError('Metric identity already exists');
    const definition = copy(request.definition);
    validateMetricDefinition(definition);
    if (definition.owner.kind === 'todo') {
      const todoOwnerId = definition.owner.todoId;
      if (protocolVersion === 9 && !state.todos.has(todoOwnerId))
        throw new TodoConflictError('v9 数量指标只能由主待办持有');
      if (protocolVersion === 9 && (state.todos.get(todoOwnerId)?.children.length ?? 0) > 0)
        throw new TodoConflictError('v9 数量指标只能由没有子待办的主待办创建');
      if (definition.valueSemantics !== 'quantity-ledger' ||
          [...state.metrics.values()].some(metric => metric.definition.owner.kind === 'todo' &&
            metric.definition.owner.todoId === todoOwnerId))
        throw new TodoConflictError('A Todo may own one quantity metric in this release');
      const ownerExists = [...state.todos.values()].some(todo =>
        !todo.deleted && [todo, ...allNodes(todo)].some(node => node.todoId === todoOwnerId));
      if (!ownerExists) throw new TodoConflictError('Metric Todo owner is missing');
      if (protocolVersion >= 10) {
        const root = state.todos.get(state.ownership.get(todoOwnerId) ?? todoOwnerId);
        const path = root && !root.deleted ? pathToNode(root, todoOwnerId) : [];
        const owner = path.at(-1);
        if (!owner || path.length > 2 || owner.children.length || owner.quantity)
          throw new TodoConflictError('数量指标只能由没有子任务的主待办或直接子待办创建');
      }
    }
    const initial = { definition, observations: copy(request.initialObservations ?? []) };
    const after = definition.projectPolicy ? projectSnapshot(initial) : initial;
    validateMetricState(after);
    return { todoId: null, before: null, after: null, orders: [], metric: { metricId, before: null, after } };
  }
  if (!before) throw new TodoConflictError('Metric is missing');
  if (protocolVersion === 9 && before.definition.owner.kind === 'todo' &&
      !state.todos.has(before.definition.owner.todoId))
    throw new TodoConflictError('v9 数量指标只能由主待办持有');
  let after: MetricAggregateState;
  if (request.kind === 'metric-revise') {
    const unitChanged = request.definition.unitCode !== before.definition.unitCode;
    if (unitChanged && (protocolVersion < 8 || before.definition.valueSemantics !== 'quantity-ledger'))
      throw new TodoConflictError('Only v8 quantity-ledger revisions may correct a unit label');
    if (request.expectedRevision !== before.definition.ruleRevision ||
        request.definition.metricId !== metricId ||
        canonical(request.definition.owner) !== canonical(before.definition.owner) ||
        request.definition.ruleRevision !== before.definition.ruleRevision + 1 ||
        request.definition.valueSemantics !== before.definition.valueSemantics ||
        request.definition.measurement !== before.definition.measurement ||
        request.definition.projectPolicy?.version !== before.definition.projectPolicy?.version ||
        request.definition.projectPolicy?.preset !== before.definition.projectPolicy?.preset ||
        (!!before.definition.ruleRecordedAt && (!request.definition.ruleRecordedAt ||
          request.definition.ruleRecordedAt < before.definition.ruleRecordedAt)))
      throw new TodoConflictError('Stale or invalid Metric definition revision');
    after = copy(before);
    after.definition = copy(request.definition);
  } else {
    if (request.observation.metricId !== metricId) throw new TodoConflictError('Metric observation owner mismatch');
    if (before.definition.projectPolicy &&
        (request.observation.definitionRevision !== before.definition.ruleRevision ||
         before.definition.projectPolicy.state !== 'active'))
      throw new TodoConflictError('项目指标已更新或停用，请重新加载后再录入');
    if (before.definition.valueSemantics === 'quantity-ledger' &&
        (request.observation.definitionRevision !== before.definition.ruleRevision ||
         request.observation.unitCode !== before.definition.unitCode))
      throw new TodoConflictError('New quantity observations must use the current corrected unit and definition revision');
    const item = copy(request.observation);
    if (checkedProjects.has(before) && !before.observations.some(o => o.observationId === item.observationId)) {
      after = { definition: before.definition, observations: before.observations.concat(item) };
      validateProjectAppend(before, after, item);
      // All entries except the new one belong to a previously frozen snapshot.
      freezeJson(item);
      Object.freeze(after.observations);
      Object.freeze(after);
      checkedProjects.add(after);
      return { todoId: null, before: null, after: null, orders: [], metric: { metricId, before, after } };
    }
    after = copy(before);
    after.observations.push(item);
  }
  validateMetricState(after);
  return { todoId: null, before: null, after: null, orders: [], metric: { metricId, before: copy(before), after } };
}

function mergeMetricState(current: MetricAggregateState | null, before: MetricAggregateState | null,
  after: MetricAggregateState): MetricAggregateState {
  if (before === null) {
    if (current && !equal(current, after)) throw new TodoConflictError('Concurrent Metric identity conflict');
    return after.definition.projectPolicy ? projectSnapshot(current ?? after) : copy(current ?? after);
  }
  if (!current) throw new TodoConflictError('Metric definition/history was concurrently removed');
  if (current === before && checkedProjects.has(after) && after.definition === current.definition &&
      after.observations.length === current.observations.length + 1 &&
      current.observations.every((item, i) => after.observations[i] === item)) return after;
  const observations = new Map(current.observations.map(item => [item.observationId, item]));
  for (const observation of before.observations) {
    const existing = observations.get(observation.observationId);
    if (!existing || !equal(existing, observation)) throw new TodoConflictError('Metric observation history changed');
  }
  const currentDefinitionChanged = !equal(current.definition, before.definition);
  const afterDefinitionChanged = !equal(after.definition, before.definition);
  if (currentDefinitionChanged && afterDefinitionChanged && !equal(current.definition, after.definition))
    throw new TodoConflictError('Concurrent Metric definition conflict');
  const definition = afterDefinitionChanged ? after.definition : current.definition;
  for (const item of after.observations) {
    const existing = observations.get(item.observationId);
    if (existing && !equal(existing, item)) throw new TodoConflictError('Metric observation ID was reused');
    observations.set(item.observationId, item);
  }
  if (definition.projectPolicy) return projectSnapshot({ definition, observations: [...observations.values()] });
  const merged = { definition: copy(definition), observations: [...observations.values()] };
  validateMetricState(merged);
  return merged;
}

function applyTodo(before: Todo | null, request: Exclude<EntityRequest, { kind: 'materialize' | 'project-create' | 'project-transfer' | 'project-undo-transfer' }>): Todo {
  if (request.kind === 'create') {
    if (before) throw new TodoConflictError('Todo identity already exists');
    if (request.insertAtFront !== undefined &&
        (request.insertAtFront !== true || request.input.scheduledDate === undefined ||
          request.input.projectId != null || request.input.occurrence ||
          request.input.scheduledDate === null && request.input.projectId !== null))
      throw new TodoConflictError('Today/Inbox front insertion requires an explicit date or null, no Project and no occurrence');
    return newTodo(request.input);
  }
  if (request.kind === 'restore') {
    if (!before || !before.deleted || before.todoId !== request.todoId)
      throw new TodoConflictError('Todo restore requires an existing deleted tombstone');
    return { ...copy(before), deleted: false };
  }
  if (!before || before.deleted || request.todoId !== before.todoId) throw new TodoConflictError('Todo is missing or deleted');
  if (request.kind === 'delete') return { ...copy(before), deleted: true };
  if (request.kind === 'skip') {
    if (!before.occurrence) throw Error('Todo is not an occurrence');
    validDate(request.on);
    if (request.on < before.occurrence.originScheduledDate) throw Error('Cannot record a future occurrence result');
    if (before.occurrence.skippedAt !== null) return copy(before);
    return { ...copy(before), completedAt: null, occurrence: { ...copy(before.occurrence), skippedAt: request.on } };
  }
  if (before.occurrence?.skippedAt) throw Error('Skipped occurrence cannot accept further execution edits');
  const carriesExecution = (child: NewTodoChild): boolean => child.completed === true || Boolean(child.quantity && child.quantity.current > 0) || (child.children ?? []).some(carriesExecution);
  if (before.occurrence && (request.kind === 'complete' || request.kind === 'cancel-completion' || request.kind === 'quantity' || request.kind === 'add-child' && carriesExecution(request.child))) {
    validDate(request.on);
    if (request.on < before.occurrence.originScheduledDate) throw Error('Cannot record a future occurrence result');
  }
  if (request.kind === 'complete') {
    const result = applyManualActualMinutes(before, setNodeCompleted(before, request.targetId, request.completed, request.at), request.manualActualMinutes);
    validateTodo(result); return result;
  }
  if (request.kind === 'cancel-completion') {
    const result = applyManualActualMinutes(before, cancelNodeCompletion(before, request.targetId, request.at)); validateTodo(result); return result;
  }
  const specialized = request.kind === 'quantity' ? applyManualActualMinutes(before,
      setNodeQuantity(before, request.targetId, request.current, request.at), request.manualActualMinutes)
    : request.kind === 'add-child' ? appendChild(before, request.parentId, request.child, request.at)
    : request.kind === 'edit-child' ? editChild(before, request.targetId, request.patch)
    : request.kind === 'remove-child' ? removeChild(before, request.targetId, request.at)
    : request.kind === 'reorder-children' ? reorderChildren(before, request.parentId, request.ids)
    : request.kind === 'weight' ? setNodeWeight(before, request.targetId, request.weight) : null;
  if (specialized) { validateTodo(specialized); return specialized; }
  if (request.kind !== 'patch' && request.kind !== 'schedule' && request.kind !== 'arrange')
    throw new TodoConflictError('Unknown Todo request');
  const patch: TodoPatch = request.kind === 'patch' ? request.patch : { scheduledDate: request.date };
  if (!patch || Object.keys(patch).some(k => k === 'todoId' || k === 'deleted' || k === 'completionUndo' || k === 'occurrence' ||
      k === 'manualActualMinutes' || !(TODO_FIELDS as readonly string[]).includes(k)))
    throw new Error('Invalid Todo patch field');
  if (before.scheduledDate !== null && patch.scheduledDate === null && before.reminderAt)
    throw new TodoConflictError('Clear the reminder before removing the scheduled date');
  if (before.occurrence && patch.scheduledDate === null) throw new TodoConflictError('Occurrence date cannot be cleared');
  if (before.occurrence && (patch.completed !== undefined || patch.completedAt !== undefined || patch.quantity !== undefined || patch.children !== undefined))
    throw Error('Occurrence execution requires a dated dedicated command');
  const after = normalizeCompletion({ ...copy(before), ...patch });
  if (typeof patch.scheduledDate === 'string' && patch.scheduledDate !== before.scheduledDate && patch.reminderAt === undefined)
    after.reminderAt = before.reminderAt.replace(/^\d{4}-\d{2}-\d{2}/, patch.scheduledDate);
  if (patch.completed !== undefined && patch.completed !== after.completed) throw new Error('Todo completion requires a quantity/children transaction');
  if (patch.children !== undefined || patch.quantity !== undefined || patch.completed !== undefined ||
      patch.quantityHidden !== undefined) clearCompletionUndo(after);
  validateTodo(after);
  return after;
}

function applyManualActualMinutes(before: Todo, after: Todo, minutes?: number): Todo {
  if (minutes !== undefined) {
    if (!Number.isSafeInteger(minutes) || minutes <= 0) throw new Error('Manual actual minutes must be a positive integer');
    if (before.completed || !after.completed) throw new Error('Manual actual minutes require this command to complete the root Todo');
    after.manualActualMinutes = minutes;
  } else if (before.completed && !after.completed) {
    delete after.manualActualMinutes;
  }
  return after;
}
function projectOrder(state: TodoState, projectId: string): string[] {
  return [...(state.orders.get(orderKey(projectOrderScope(projectId))) ?? [])];
}
function projectRevision(state: TodoState, projectId: string, revision: string[]): void {
  const scope = orderScopeId(projectOrderScope(projectId));
  if (!equal(revision, state.heads.get(scope) ?? [])) throw new TodoConflictError('Stale Project order revision');
}
function projectTodoRevision(state: TodoState, todoId: string, revision: string[]): void {
  if (!equal(revision, state.heads.get(`todo:${todoId}`) ?? [])) throw new TodoConflictError('Stale Project Todo revision');
}
function projectPlacement(list: readonly string[], id: string, placement: { afterId: string } | { beforeId: string } | { front: true }): string[] {
  const next = [...list];
  if ('front' in placement) next.unshift(id);
  else if ('afterId' in placement) {
    const at = next.indexOf(placement.afterId);
    if (at < 0) throw new TodoConflictError('Project undo adjacency is stale');
    next.splice(at + 1, 0, id);
  } else {
    const at = next.indexOf(placement.beforeId);
    if (at < 0) throw new TodoConflictError('Project undo adjacency is stale');
    next.splice(at, 0, id);
  }
  return next;
}
/** Project-only atomic effects; legacy v3/v4 commands retain their original exact effect shape. */
function projectEffect(state: TodoState, request: Extract<TodoRequest, { kind: 'project-create' | 'project-reorder' | 'project-transfer' | 'project-undo-transfer' }>, protocolVersion = 6): TodoEffect {
  if (request.kind === 'project-reorder') {
    projectRevision(state, request.projectId, request.expectedRevision);
    const before = projectOrder(state, request.projectId);
    if (!Array.isArray(request.ids) || new Set(request.ids).size !== request.ids.length ||
        !equal([...request.ids].sort(), [...before].sort())) throw new TodoConflictError('Project reorder membership mismatch');
    return { todoId: null, before: null, after: null,
      orders: [{ ...projectOrderScope(request.projectId), before, after: [...request.ids] }] };
  }
  if (request.kind === 'project-create') {
    if (request.input.projectId !== request.projectId || request.targetPosition !== 'front' ||
        request.input.scheduledDate !== null || request.input.occurrence !== undefined)
      throw new TodoConflictError('Project creation identity/placement mismatch');
    if (request.initialQuantityMetric && (request.initialQuantityMetric.owner.kind !== 'todo' ||
        request.initialQuantityMetric.owner.todoId !== request.input.todoId))
      throw new TodoConflictError('Project quantity metric must be owned by its new Todo');
    projectRevision(state, request.projectId, request.projectOrderRevision);
    const base = buildEffect(state, { kind: 'create', input: request.input,
      ...(request.initialQuantityMetric ? { initialQuantityMetric: request.initialQuantityMetric,
        initialQuantityObservations: request.initialQuantityObservations } : {}) }, protocolVersion);
    const before = projectOrder(state, request.projectId);
    return { ...base, orders: [...base.orders, { ...projectOrderScope(request.projectId),
      before, after: [request.input.todoId, ...before] }] };
  }
  const from = request.kind === 'project-transfer' ? request.sourceProjectId : request.fromProjectId;
  const to = request.kind === 'project-transfer' ? request.targetProjectId : request.toProjectId;
  if (from === to) throw new TodoConflictError('Project transfer requires distinct projects');
  // Undo stores source/target revisions in the original transfer's orientation.
  projectRevision(state, from, request.kind === 'project-transfer' ? request.sourceOrderRevision : request.targetOrderRevision);
  projectRevision(state, to, request.kind === 'project-transfer' ? request.targetOrderRevision : request.sourceOrderRevision);
  projectTodoRevision(state, request.todoId, request.todoRevision);
  const beforeTodo = state.todos.get(request.todoId);
  if (!beforeTodo || beforeTodo.deleted || beforeTodo.occurrence?.skippedAt || beforeTodo.projectId !== from)
    throw new TodoConflictError('Project transfer source changed');
  const source = projectOrder(state, from), target = projectOrder(state, to);
  const sourceIndex = source.indexOf(request.todoId);
  if (sourceIndex < 0 || target.includes(request.todoId)) throw new TodoConflictError('Project transfer membership changed');
  if (request.kind === 'project-transfer') {
    if (request.targetPosition !== 'front' || request.sourceBeforeId !== (source[sourceIndex - 1] ?? null) ||
        request.sourceAfterId !== (source[sourceIndex + 1] ?? null))
      throw new TodoConflictError('Project transfer source adjacency changed');
  } else {
    // Undo tokens must correspond to the latest durable projectId writer.
    // A move away and back must never make an old transfer undo token valid.
    const projectWriters = state.writes.get(`todo:${request.todoId}\0projectId`);
    if (!request.transferEventId || projectWriters?.size !== 1 || !projectWriters.has(request.transferEventId))
      throw new TodoConflictError('Stale Project transfer undo token');
    // A stale undo placement never silently guesses a different result.
    if ('afterId' in request.placement && !target.includes(request.placement.afterId) ||
        'beforeId' in request.placement && !target.includes(request.placement.beforeId))
      throw new TodoConflictError('Project undo placement changed');
  }
  const base = buildEffect(state, { kind: 'patch', todoId: request.todoId, patch: { projectId: to } });
  return { ...base, orders: [...base.orders,
    { ...projectOrderScope(from), before: source, after: source.filter(id => id !== request.todoId) },
    { ...projectOrderScope(to), before: target, after: request.kind === 'project-transfer'
      ? [request.todoId, ...target] : projectPlacement(target, request.todoId, request.placement) }] };
}

/** Both admission and cold replay must derive precisely these rule-only edits from the observed causal state. */
export function buildSmartFocusCleanupEffect(state: TodoState, request: SmartFocusResourceCleanupRequest): TodoEffect {
  const parts = request.targets.map(target => {
    if (!equal(target.expectedHeads, state.heads.get(smartFocusCleanupScope(target)) ?? []))
      throw new TodoConflictError('Stale Smart Focus resource cleanup revision');
    if (target.kind === 'todo') {
      const todo = state.todos.get(target.id);
      const smartFocus = todo && !todo.deleted && removeSmartFocusResourceReferenceFromOverride(todo.smartFocus, request.resourceId);
      if (!smartFocus) throw new TodoConflictError('Smart Focus Todo reference changed');
      return buildEffect(state, { kind: 'patch', todoId: target.id, patch: { smartFocus } });
    }
    const template = state.series.get(target.id)?.template;
    const smartFocus = template && !template.deleted && removeSmartFocusResourceReferenceFromOverride(template.smartFocus, request.resourceId);
    if (!template || !smartFocus) throw new TodoConflictError('Smart Focus series reference changed');
    return buildEffect(state, { kind: 'revise-series', seriesId: target.id, patch: { template: { ...template, smartFocus } } });
  });
  return { todoId: null, before: null, after: null, orders: [], smartFocusCleanup: parts };
}

export function buildEffect(state: TodoState, request: TodoRequest, protocolVersion = 6): TodoEffect {
  if (request.kind === 'metric-create' || request.kind === 'metric-revise' || request.kind === 'metric-observe')
    return metricEffect(state, request, protocolVersion);
  if (request.kind === 'project-create' || request.kind === 'project-reorder' || request.kind === 'project-transfer' || request.kind === 'project-undo-transfer')
    return projectEffect(state, request, protocolVersion);
  if (request.kind === 'create-series' || request.kind === 'revise-series') {
    const seriesId = request.kind === 'create-series' ? request.input.seriesId : request.seriesId;
    const before = state.series.get(seriesId) ?? null;
    if (request.kind === 'create-series' && before) throw new TodoConflictError('Series identity already exists');
    if (request.kind === 'revise-series' && (!before || !request.patch || Object.keys(request.patch).some(key => !['template', 'schedule', 'activePeriods'].includes(key))))
      throw new TodoConflictError('Invalid series revision');
    const after = request.kind === 'create-series' ? copy(request.input) : { ...copy(before!), ...copy(request.patch) };
    if (request.kind === 'create-series' &&
        (after.quantityTemplates !== undefined || after.firstTodoId !== undefined) !== (protocolVersion === TODO_QUANTITY_RECURRENCE_VERSION))
      throw new TodoConflictError('Quantity series requires the quantity recurrence protocol');
    validateSeries(after);
    return { todoId: null, before: null, after: null, orders: [], series: { seriesId, before: before ? copy(before) : null, after } };
  }
  if (request.kind === 'reorder' || request.kind === 'reorder-unscheduled') {
    const scope: TodoOrderScope = request.kind === 'reorder' ? { date: request.date } : { date: null, projectId: request.projectId };
    const before = state.orders.get(orderKey(scope)) ?? [];
    if (!Array.isArray(request.ids) || new Set(request.ids).size !== request.ids.length ||
        !equal([...request.ids].sort(), [...before].sort())) throw new TodoConflictError('Reorder must contain exactly the scope membership');
    return { todoId: null, before: null, after: null, orders: [{ ...scope, before: [...before], after: [...request.ids] }] };
  }
  if (request.kind === 'set-time-block' || request.kind === 'clear-time-block') {
    const todoId = request.todoId, todo = state.todos.get(todoId) ?? null;
    if (!todo || todo.deleted) throw new TodoConflictError('TimeBlock requires a live root Todo');
    const beforeBlock = state.timeBlocks.get(todoId) ?? null;
    if (request.kind === 'set-time-block') {
      if (todo.scheduledDate === null) throw new TodoConflictError('TimeBlock requires a scheduled date');
      const afterBlock: TimeBlock = { todoId, ...copy(request.block) };
      validateTimeBlock(afterBlock); resolveTimeBlockInterval(todo.scheduledDate, afterBlock);
      return { todoId, before: copy(todo), after: copy(todo), orders: [], timeBlock: { todoId, before: beforeBlock ? copy(beforeBlock) : null, after: afterBlock } };
    }
    return { todoId, before: copy(todo), after: copy(todo), orders: [],
      ...(beforeBlock ? { timeBlock: { todoId, before: copy(beforeBlock), after: null } } : {}) };
  }
  const todoId = request.kind === 'materialize' ? state.occurrences.get(occurrenceKey(request.seriesId, request.date)) ?? rootId(request) : rootId(request);
  const before = state.todos.get(todoId) ?? null;
  if (protocolVersion >= 9) {
    if (request.kind === 'quantity' && request.targetId !== todoId) {
      if (protocolVersion === 9) throw new TodoConflictError('新数量记录只能写入主待办');
      if (!before || pathToNode(before, request.targetId).length !== 2)
        throw new TodoConflictError('只能编辑主待办或直接子待办的数量');
    } else if (request.kind === 'add-child') {
      if (request.parentId !== todoId || (request.child.children?.length ?? 0) > 0 ||
          request.child.quantity != null || request.child.quantityHidden !== undefined ||
          request.initialQuantityMetric !== undefined || request.initialQuantityObservations !== undefined)
        throw new TodoConflictError('v9 只允许主待办创建普通叶子子待办');
    } else if (request.kind === 'remove-child') {
      const path = before ? pathToNode(before, request.targetId) : [];
      if (path.length > 2) throw new TodoConflictError('v9 只能删除主待办的直接子待办');
    } else if (request.kind === 'restore-child') {
      const evidence = state.deletedChildren.get(request.targetId);
      // Let the canonical restore validator report missing/foreign/stale
      // evidence. Only a valid historical nested token is rejected here.
      if (evidence && evidence.rootId === todoId && evidence.parentId !== todoId)
        throw new TodoConflictError('v9 只允许恢复主待办的直接子待办');
    } else if (request.kind === 'reorder-children' && request.parentId !== todoId) {
      throw new TodoConflictError('v9 只能调整主待办的直接子待办顺序');
    }
  }
  let after: Todo;
  let occurrenceMetrics: OccurrenceMetricOpening[] | undefined;
  let seriesUpdate: TodoEffect['series'];
  if (request.kind === 'materialize') {
    validDate(request.today);
    const series = state.series.get(request.seriesId);
    if (!series) throw new TodoConflictError('Series is missing');
    if (request.firstTemplate !== undefined && request.firstTodoId === undefined)
      throw new TodoConflictError('First occurrence template requires its original Todo');
    if ((series.quantityTemplates !== undefined) !== (request.withQuantity === true) ||
        (request.withQuantity === true || request.firstTodoId !== undefined) !== (protocolVersion === TODO_QUANTITY_RECURRENCE_VERSION))
      throw new TodoConflictError('Quantity occurrence requires the quantity recurrence protocol');
    if (request.firstTodoId !== undefined && !before?.occurrence) {
      if (!before || before.deleted || before.scheduledDate || before.completed ||
          series.firstTodoId !== before.todoId || before.projectId !== series.template?.projectId)
        throw new TodoConflictError('Original project Todo changed before its first occurrence');
      let definition = series;
      if (request.firstTemplate) {
        const { template, quantityTemplates } = request.firstTemplate;
        definition = { ...copy(series), template: copy(template) };
        if (quantityTemplates) definition.quantityTemplates = copy(quantityTemplates);
        else delete definition.quantityTemplates;
        if (!equal(definition, series)) seriesUpdate = { seriesId: series.seriesId, before: copy(series), after: definition };
      }
      const instance = instantiateOccurrence(definition, request.date, request.today);
      after = { ...copy(before), scheduledDate: request.date, occurrence: instance.occurrence };
    } else if (before) {
      if (before.occurrence?.seriesId !== request.seriesId || before.occurrence.originScheduledDate !== request.date) throw new TodoConflictError('Occurrence identity is reserved');
      after = copy(before); // Existing execution/tombstone wins over the current definition.
    } else {
      after = instantiateOccurrence(series, request.date, request.today);
      if (series.quantityTemplates) {
        const nodes = new Map(allNodes(after).map(node => [node.todoId, node]));
        const openingTimes = new Map<string, string>();
        occurrenceMetrics = series.quantityTemplates.map(spec => {
          const todoId = spec.todoId === series.seriesId ? after.todoId : occurrenceChildId(after.todoId, spec.todoId);
          let at = openingTimes.get(spec.workspaceTimeZone);
          if (!at) {
            at = localDateStart(request.date, spec.workspaceTimeZone);
            openingTimes.set(spec.workspaceTimeZone, at);
          }
          const { definition, openingObservation } = newQuantityMetric({ ...spec, todoId, name: nodes.get(todoId)!.title, at });
          if (state.metrics.has(definition.metricId)) throw new TodoConflictError('Occurrence quantity metric identity already exists');
          const metric = { definition, observations: [openingObservation] };
          validateMetricState(metric);
          return { metricId: definition.metricId, after: metric };
        });
      }
    }
  } else if (request.kind === 'restore-child') {
    const evidence = state.deletedChildren.get(request.targetId);
    if (!before || before.deleted || !evidence || evidence.rootId !== todoId ||
        evidence.removedBy !== request.removedBy || evidence.invalidated)
      throw new TodoConflictError('Child restore deletion event is missing, stale or belongs to another root');
    after = restoreRemovedChild(before, evidence, request.at);
  } else after = applyTodo(before, request);
  let todoScopes: string[] | undefined;
  const scopedTopology = request.kind === 'add-child' || request.kind === 'restore-child' ||
    protocolVersion >= 9 && (request.kind === 'remove-child' || request.kind === 'reorder-children');
  if (protocolVersion >= 7 && scopedTopology) {
    const evidence = request.kind === 'restore-child' ? state.deletedChildren.get(request.targetId) : null;
    const parentId = request.kind === 'add-child' ? request.parentId
      : request.kind === 'restore-child' ? evidence?.parentId
      : request.kind === 'reorder-children' ? request.parentId
      : before ? pathToNode(before, request.targetId).at(-2)?.todoId : undefined;
    if (!parentId) throw new TodoConflictError('Quantity topology command is missing its parent identity');
    if (protocolVersion >= 9 && parentId !== todoId)
      throw new TodoConflictError('v9 Todo topology is limited to the root and its direct children');
    const affected = new Set<string>([parentId]);
    const collect = (node: TodoChild | NewTodoChild): void => {
      affected.add(node.todoId);
      node.children?.forEach(collect);
    };
    if (request.kind === 'add-child') collect(request.child);
    else if (evidence) collect(evidence.child);
    else if (request.kind === 'remove-child') affected.add(request.targetId);
    const metricOwners = new Set<string>();
    for (const metric of state.metrics.values()) if (metric.definition.owner.kind === 'todo')
      metricOwners.add(metric.definition.owner.todoId);
    const nextAfter = copy(after);
    const quantityNodes = allNodes(nextAfter).filter(node => affected.has(node.todoId) && node.children.length > 0 &&
      (Boolean(node.quantity) || metricOwners.has(node.todoId)));
    for (const node of quantityNodes) node.quantityHidden = true;
    after = nextAfter;
    // The parent scope is recorded even when it was ordinary, so a concurrent
    // metric-create cannot miss this topology change during cold replay.
    todoScopes = [...new Set([parentId, ...quantityNodes.map(node => node.todoId)])]
      .map(id => `todo:${id}`).sort();
  }
  const oldIds = new Set(before ? allNodes(before).map(node => node.todoId) : []);
  const restoredIds = request.kind === 'restore-child'
    ? new Set(allNodes(state.deletedChildren.get(request.targetId)!.child).map(node => node.todoId))
    : new Set<string>();
  for (const node of allNodes(after)) if (node.todoId !== todoId && !oldIds.has(node.todoId) && state.ownership.has(node.todoId) &&
      !(restoredIds.has(node.todoId) && state.ownership.get(node.todoId) === todoId))
    throw new TodoConflictError(`Child identity is already reserved: ${node.todoId}`);
  const from = todoOrderScope(before), to = todoOrderScope(after);
  const fromKey = from && orderKey(from), toKey = to && orderKey(to);
  const placement = request.kind === 'arrange' ? request.placement : undefined;
  if (placement !== undefined && (!placement || !after.scheduledDate || fromKey === toKey ||
      typeof placement.anchorId !== 'string' || (placement.side !== 'before' && placement.side !== 'after')))
    throw new TodoConflictError('Invalid Planner drop placement');
  const orders: OrderChange[] = [];
  const scopes = new Map([from, to].filter((scope): scope is TodoOrderScope => scope !== null).map(scope => [orderKey(scope), scope]));
  if (fromKey !== toKey) for (const [key, scope] of [...scopes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const previous = state.orders.get(key) ?? [];
    const next = previous.filter(id => id !== todoId);
    if (key === toKey) {
      if (request.kind === 'restore') {
        const deleted = state.deletedOrders.get(todoId);
        if (!deleted || orderKey(deleted) !== key || !equal(previous, deleted.after) ||
            !deleted.before.includes(todoId) || deleted.after.includes(todoId))
          throw new TodoConflictError('Todo restore order position changed; cannot guess the original adjacency');
        next.splice(0, next.length, ...deleted.before);
      } else if (request.kind === 'create' && request.insertAtFront === true) next.unshift(todoId);
      else if (placement) {
        const index = next.indexOf(placement.anchorId);
        // The destination order is a causal parent. The anchor's independent
        // completion and other fields need not be in the arrangement's history.
        if (index < 0) throw new TodoConflictError('Planner drop anchor changed');
        next.splice(index + (placement.side === 'after' ? 1 : 0), 0, todoId);
      }
      else next.push(todoId);
    }
    orders.push({ ...scope, before: [...previous], after: next });
  }
  let timeBlock: TodoEffect['timeBlock'];
  const existingBlock = state.timeBlocks.get(todoId) ?? null;
  if (request.kind === 'arrange') {
    if (request.date === null && request.block !== null) throw new TodoConflictError('Unscheduled Todo cannot have a TimeBlock');
    if (request.block !== null && (!request.block || typeof request.block !== 'object' ||
        !equal(Object.keys(request.block).sort(), ['endMinute', 'startMinute', 'timeZone', 'updatedAt'])))
      throw new TodoConflictError('Invalid atomic TimeBlock fields');
    const afterBlock = request.block === null ? null : { ...copy(request.block), todoId };
    if (afterBlock) resolveTimeBlockInterval(request.date!, afterBlock);
    // Include even null -> null: both schedule-day heads are guarded in the same event.
    timeBlock = { todoId, before: existingBlock ? copy(existingBlock) : null, after: afterBlock };
  } else if (request.kind === 'delete' && existingBlock) timeBlock = { todoId, before: copy(existingBlock), after: null };
  else if (request.kind === 'restore') {
    const deletedBlock = state.deletedTimeBlocks.get(todoId);
    if (deletedBlock) timeBlock = { todoId, before: null, after: copy(deletedBlock) };
  } else if (request.kind === 'skip' && existingBlock) timeBlock = { todoId, before: copy(existingBlock), after: null };
  else if (existingBlock && before && before.scheduledDate !== after.scheduledDate &&
      (request.kind === 'schedule' || request.kind === 'patch')) {
    if (after.scheduledDate !== null) resolveTimeBlockInterval(after.scheduledDate, existingBlock);
    timeBlock = { todoId, before: copy(existingBlock), after: after.scheduledDate === null ? null : copy(existingBlock) };
  }
  let metric: TodoEffect['metric'];
  if ((request.kind === 'create' || request.kind === 'add-child') && request.initialQuantityMetric) {
    const definition = copy(request.initialQuantityMetric);
    const ownerId = request.kind === 'add-child' ? request.child.todoId : todoId;
    if (definition.owner.kind !== 'todo' || definition.owner.todoId !== ownerId ||
        definition.valueSemantics !== 'quantity-ledger' || definition.measurement !== 'number')
      throw new TodoConflictError('Initial quantity metric identity/owner is invalid');
    const beforeMetric = state.metrics.get(definition.metricId) ?? null;
    if (beforeMetric) throw new TodoConflictError('Initial quantity metric identity already exists');
    const observations = copy(request.initialQuantityObservations ?? []);
    if (observations.length !== 1 || observations[0].quantityOperation?.kind !== 'set-total' ||
        observations[0].quantityOperation?.value !== 0 || observations[0].metricId !== definition.metricId)
      throw new TodoConflictError('Quantity metric requires an explicit zero opening balance');
    const value = { definition, observations };
    validateMetricState(value);
    metric = { metricId: definition.metricId, before: null, after: value };
  }
  if (protocolVersion >= 9 && metric?.after.definition.owner.kind === 'todo') {
    const ownerId = metric.after.definition.owner.todoId;
    const owner = after.todoId === ownerId ? after : state.todos.get(ownerId);
    if (!owner || owner.todoId !== ownerId || owner.deleted ||
        metric.before === null && owner.children.length > 0)
      throw new TodoConflictError('v9 数量指标只能由没有子待办的主待办创建或持有');
  }
  return { todoId, before: before ? copy(before) : null, after, orders,
    ...(todoScopes ? { todoScopes } : {}), ...(timeBlock ? { timeBlock } : {}), ...(metric ? { metric } : {}),
    ...(occurrenceMetrics ? { occurrenceMetrics } : {}), ...(seriesUpdate ? { series: seriesUpdate } : {}) };
}
function mergeTodo(before: Todo | null, current: Todo | undefined, after: Todo, birth?: Todo): Todo {
  if (before === null) {
    if (current && after.occurrence && birth && equal(birth, after)) return copy(current);
    if (current) throw new TodoConflictError(`Todo identity already exists: ${after.todoId}`);
    return copy(after);
  }
  if (current && equal(before, after)) return copy(current); // A no-op must not revive a concurrent tombstone.
  if (before.deleted && !after.deleted) {
    if (!current?.deleted || !equal(current, before)) throw new TodoConflictError('Todo restore conflicts with concurrent tombstone changes');
    return copy(after);
  }
  if (current?.deleted && after.deleted && equal(current, after)) return copy(current);
  if (!current || current.deleted || (after.deleted && !equal(current, before))) throw new TodoConflictError('Todo delete/edit conflict');
  const result = copy(current);
  for (const field of TODO_FIELDS) {
    if (equal(before[field] ?? null, after[field] ?? null)) continue;
    if (!equal(current[field] ?? null, before[field] ?? null) && !equal(current[field] ?? null, after[field] ?? null))
      throw new TodoConflictError(`Concurrent Todo field conflict: ${after.todoId}/${field}`);
    if (after[field] === undefined) delete result[field]; else Object.assign(result, { [field]: copy(after[field]) });
  }
  const normalized = normalizeCompletion(result); validateTodo(normalized); return normalized;
}
function reserveIdentities(todo: Todo, ownership: Map<string, string>): void {
  const visit = (node: TodoChild): void => {
    const owner = ownership.get(node.todoId);
    if (owner && owner !== todo.todoId) throw new TodoConflictError(`Todo global identity reserved by another root: ${node.todoId}`);
    ownership.set(node.todoId, todo.todoId); node.children.forEach(visit);
  };
  visit(todo);
}
export function assertState(state: TodoState): void {
  const workspaceTimeZones = new Set([...state.metrics.values()].filter(metric => !metric.definition.projectPolicy).map(metric => metric.definition.workspaceTimeZone));
  if (workspaceTimeZones.size > 1) throw new TodoConflictError('Metric workspace time zone is immutable after the first metric is created');
  const seen = new Set<string>();
  const visit = (node: TodoChild): void => {
    if (seen.has(node.todoId)) throw new TodoConflictError(`Duplicate global Todo identity: ${node.todoId}`);
    seen.add(node.todoId); node.children.forEach(visit);
  };
  const members = new Map<string, string[]>();
  for (const todo of state.todos.values()) {
    visit(todo);
    if (todo.occurrence) {
      const occurrence = todo.occurrence, version = state.seriesVersions.get(occurrence.definitionRevision);
      if (!version || version.seriesId !== occurrence.seriesId) throw new TodoConflictError('Occurrence definition revision missing');
      if (state.occurrences.get(occurrenceKey(occurrence.seriesId, occurrence.originScheduledDate)) !== todo.todoId)
        throw new TodoConflictError('Duplicate or inconsistent occurrence slot');
    }
    const scope = todoOrderScope(todo);
    if (scope !== null) {
      const key = orderKey(scope), list = members.get(key) ?? []; list.push(todo.todoId); members.set(key, list);
      if (todo.projectId !== null) {
        const projectKey = orderKey(projectOrderScope(todo.projectId));
        const projectMembers = members.get(projectKey) ?? []; projectMembers.push(todo.todoId); members.set(projectKey, projectMembers);
      }
    }
  }
  for (const value of state.metrics.values()) validateMetricState(value);
  // Each active root contributes once per scope (global identities were
  // checked above). Compare membership directly, without serializing or
  // sorting both arrays for every historical command.
  for (const [scope, order] of state.orders) {
    const expected = members.get(scope) ?? [];
    const ordered = order.length > 1 ? new Set(order) : undefined;
    if (order.length !== expected.length || (ordered
      ? ordered.size !== order.length || expected.some(id => !ordered.has(id))
      : order[0] !== expected[0]))
      throw new TodoConflictError(`Todo order/membership mismatch: ${scope}`);
    members.delete(scope);
  }
  if (members.size) throw new TodoConflictError(`Todo order/membership mismatch: ${members.keys().next().value}`);
  for (const [todoId, block] of state.timeBlocks) {
    validateTimeBlock(block);
    const todo = state.todos.get(todoId);
    if (block.todoId !== todoId || !todo || todo.deleted || todo.scheduledDate === null)
      throw new TodoConflictError(`TimeBlock has no active scheduled root Todo: ${todoId}`);
    resolveTimeBlockInterval(todo.scheduledDate, block);
  }
}
/** Only for the private, unshared replay accumulator. A field edit on an
 * existing childless root leaves identity, membership, schedule and all
 * cross-record invariants unchanged. The causal snapshot is always built
 * and checked by mergeEffect, and the complete batch is checked at publish. */
export function tryApplyRootEdit(draft: TodoState, effect: TodoEffect): boolean {
  const { todoId, before, after } = effect;
  if (!todoId || !before || !after || before.deleted || after.deleted ||
      before.children.length || after.children.length || before.occurrence || after.occurrence ||
      before.projectId !== after.projectId || before.scheduledDate !== after.scheduledDate ||
      effect.orders.length || effect.timeBlock || effect.todoScopes || effect.smartFocusCleanup ||
      effect.metric || effect.occurrenceMetrics || effect.series) return false;
  const current = draft.todos.get(todoId);
  if (!current || current.deleted || current.children.length || current.occurrence) return false;
  draft.todos.set(todoId, mergeTodo(before, current, after));
  return true;
}

/**
 * Fast path only for effects re-derived from a verified command. Closed edits
 * preserve every cross-root invariant. For simple captures check the one
 * affected order and identity reservation directly. All other effects use
 * the complete validator, including transfers, recurrence, topology and undo.
 */
export function mergeVerifiedEffect(state: TodoState, effect: TodoEffect): TodoState {
  const {todoId,before,after,orders}=effect;
  if (!todoId || !after || after.todoId!==todoId || after.deleted || after.occurrence ||
      effect.smartFocusCleanup || effect.series || effect.metric || effect.occurrenceMetrics ||
      effect.timeBlock || effect.todoScopes) return mergeEffect(state,effect);
  let orderKeyToAdd:string|undefined;
  if (before) {
    if (orders.length || before.deleted || before.occurrence || before.todoId!==todoId ||
        before.projectId!==after.projectId || before.scheduledDate!==after.scheduledDate ||
        !equal(before,state.todos.get(todoId) ?? null) ||
        (before.children.length || after.children.length) && !sameTree(before,after))
      return mergeEffect(state,effect);
  } else {
    const scope=todoOrderScope(after);
    if (state.ownership.has(todoId) || state.todos.has(todoId) || after.children.length || after.projectId!==null ||
        !scope || orders.length!==1 || orderKey(scope)!==orderKey(orders[0])) return mergeEffect(state,effect);
    orderKeyToAdd=orderKey(scope);
    const prior=state.orders.get(orderKeyToAdd) ?? [];
    const next=orders[0].after;
    const offset=next[0]===todoId ? 1 : 0;
    if (prior.length+1!==next.length || !offset && next.at(-1)!==todoId ||
        !equal(prior,orders[0].before) || prior.some((id,i)=>id!==next[i+offset]))
      return mergeEffect(state,effect);
  }
  validateTodo(after);
  const next={...state,todos:forkTable(state.todos),heads:forkTable(state.heads),writes:forkTable(state.writes)};
  next.todos.set(todoId,copy(after));
  if (orderKeyToAdd!==undefined) {
    next.ownership=forkTable(state.ownership).set(todoId,todoId);
    next.orders=forkTable(state.orders).set(orderKeyToAdd,[...orders[0].after]);
  }
  return next;
}

function sameTree(a: TodoChild,b: TodoChild): boolean {
  return a.todoId===b.todoId && a.children.length===b.children.length &&
    a.children.every((child,i)=>sameTree(child,b.children[i]));
}

/** Immutable map snapshots: changed records/arrays are copied, old versions remain stable. */
export function mergeEffect(state: TodoState, effect: TodoEffect): TodoState {
  if (effect.smartFocusCleanup) return effect.smartFocusCleanup.reduce(mergeEffect, state);
  const next: TodoState = { todos: new Map(state.todos), series: new Map(state.series), seriesVersions: new Map(state.seriesVersions), occurrences: new Map(state.occurrences), births: new Map(state.births), orders: new Map(state.orders),
    deletedOrders: new Map(state.deletedOrders), timeBlocks: new Map(state.timeBlocks), metrics: new Map(state.metrics), deletedTimeBlocks: new Map(state.deletedTimeBlocks),
    deletedChildren: new Map(state.deletedChildren), ownership: new Map(state.ownership), heads: new Map(state.heads), writes: new Map(state.writes) };
  if (effect.metric) {
    const { metricId, before, after } = effect.metric;
    next.metrics.set(metricId, mergeMetricState(state.metrics.get(metricId) ?? null, before, after));
  }
  if (effect.series) {
    const { seriesId, before, after } = effect.series, current = state.series.get(seriesId);
    if (current && before && equal(before, after)) { /* no-op cannot overwrite a concurrent revision */ }
    else {
      if (current && !equal(current, before) && !equal(current, after) || !current && before) throw new TodoConflictError('Concurrent series definition conflict');
      next.series.set(seriesId, copy(after));
    }
    next.seriesVersions.set(seriesVersion(after), copy(after));
  }
  const duplicateBirth = effect.before === null && effect.after?.occurrence && effect.todoId && state.todos.has(effect.todoId) &&
    state.births.has(effect.todoId) && equal(state.births.get(effect.todoId), effect.after);
  if (!duplicateBirth) for (const { metricId, after } of effect.occurrenceMetrics ?? []) {
    next.metrics.set(metricId, mergeMetricState(state.metrics.get(metricId) ?? null, null, after));
  }
  if (effect.after && effect.todoId) {
    reserveIdentities(effect.after, next.ownership);
    if (effect.timeBlock) {
    const { todoId, before, after } = effect.timeBlock;
    const current = state.timeBlocks.get(todoId) ?? null;
    if (!equal(current, before) && !equal(current, after)) throw new TodoConflictError(`Concurrent TimeBlock conflict: ${todoId}`);
    if (after) { validateTimeBlock(after); next.timeBlocks.set(todoId, copy(after)); }
    else next.timeBlocks.delete(todoId);
    if (effect.before && effect.after && !effect.before.deleted && effect.after.deleted && before)
      next.deletedTimeBlocks.set(todoId, copy(before));
    else if (effect.before?.deleted && effect.after && !effect.after.deleted) next.deletedTimeBlocks.delete(todoId);
  }

    next.todos.set(effect.todoId, mergeTodo(effect.before, state.todos.get(effect.todoId), effect.after, state.births.get(effect.todoId)));
    if (effect.before && !effect.before.deleted && effect.after.deleted) {
      const removal = effect.orders.find(order => order.before.includes(effect.todoId!) && !order.after.includes(effect.todoId!));
      if (!removal) throw new TodoConflictError('Todo delete is missing its authoritative order snapshot');
      next.deletedOrders.set(effect.todoId, copy(removal));
    } else if (effect.before?.deleted && !effect.after.deleted) next.deletedOrders.delete(effect.todoId);
    if (effect.after.occurrence) {
      if (effect.before === null && !next.births.has(effect.todoId)) next.births.set(effect.todoId, copy(effect.after));
      const occurrence = effect.after.occurrence, key = occurrenceKey(occurrence.seriesId, occurrence.originScheduledDate), owner = state.occurrences.get(key);
      if (owner && owner !== effect.todoId) throw new TodoConflictError('Duplicate occurrence slot');
      next.occurrences.set(key, effect.todoId);
    }
  }
  // Legacy v3/v4 Todo writes have no Project-order effect. Rebuild their
  // Project sequence deterministically from the SAME command stream, without
  // modifying the historical event payload or creating another persisted owner.
  // New Project commands carry explicit cross-date scope changes instead.
  if (effect.todoId && effect.after && !duplicateBirth) {
    const current = state.todos.get(effect.todoId);
    const merged = next.todos.get(effect.todoId);
    const oldProject = activeProject(current), newProject = activeProject(merged);
    if (oldProject !== newProject) for (const projectId of [oldProject, newProject]) {
      if (projectId === null || effect.orders.some(order => 'project' in order && order.project === projectId)) continue;
      const key = orderKey(projectOrderScope(projectId));
      const ids = (state.orders.get(key) ?? []).filter(id => id !== effect.todoId);
      if (projectId === newProject) ids.push(effect.todoId);
      next.orders.set(key, ids);
    }
  }
  if (effect.todoId && effect.before && effect.after && !duplicateBirth) {
    // A removed subtree remains reconstructible from the immutable Todo
    // effect before/after pair, including all nested stable IDs and fields.
    // This affects only derived state, not historical v3/v4 event bodies.
    const afterNodes = new Map(allNodes(effect.after).map(node => [node.todoId, node]));
    const beforeNodes = new Map(allNodes(effect.before).map(node => [node.todoId, node]));
    // Even an add/remove ABA sequence changes the actual sibling history:
    // once a deleted slot's parent list was touched, do not resurrect that
    // old slot merely because the current IDs happen to match again.
    for (const [id, evidence] of next.deletedChildren) {
      if (evidence.rootId !== effect.todoId || !evidence.removedBy) continue;
      const oldParent = beforeNodes.get(evidence.parentId), newParent = afterNodes.get(evidence.parentId);
      if (oldParent && newParent && !equal(oldParent.children.map(child => child.todoId),
          newParent.children.map(child => child.todoId)))
        next.deletedChildren.set(id, { ...evidence, invalidated: true });
    }
    for (const previous of allNodes(effect.before)) {
      const nextParent = afterNodes.get(previous.todoId);
      if (!nextParent) continue;
      const surviving = new Set(nextParent.children.map(child => child.todoId));
      const missing = previous.children.filter(child => !surviving.has(child.todoId));
      if (missing.length !== 1) continue;
      const removed = missing[0];
      const index = previous.children.indexOf(removed);
      const survivors = previous.children.filter(child => child.todoId !== removed.todoId).map(child => child.todoId);
      if (!equal(survivors, nextParent.children.map(child => child.todoId))) continue;
      next.deletedChildren.set(removed.todoId, {
        rootId: effect.todoId, parentId: previous.todoId, child: copy(removed),
        siblingsAfter: survivors, index, removedBy: '',
      });
    }
    for (const [id, evidence] of next.deletedChildren)
      if (evidence.rootId === effect.todoId && afterNodes.has(id) && !beforeNodes.has(id))
        next.deletedChildren.delete(id);
  }
  for (const order of effect.orders) {
    if (duplicateBirth) continue;
    if (equal(order.before, order.after)) continue;
    const key = orderKey(order), current = state.orders.get(key) ?? [];
    let result = [...order.after];
    if (!equal(current, order.before) && !equal(current, order.after)) {
      // Project membership can change without an explicit order effect in
      // older commands. Rebase the order on the surviving members, while
      // rejecting a concurrent reorder of those members.
      if (!('project' in order))
        throw new TodoConflictError(`Concurrent ${order.date === null ? 'unscheduled' : 'date'} order conflict: ${key}`);
      const currentIds = new Set(current), previousIds = new Set(order.before);
      const missing = new Set(order.before.filter(id => !currentIds.has(id)));
      const common = current.filter(id => previousIds.has(id));
      const stillBelongs = (id: string): boolean => {
        const todo = next.todos.get(id);
        return todo !== undefined && todo.projectId === order.project && todoOrderScope(todo) !== null;
      };
      if (currentIds.size !== current.length ||
          !equal(common, order.before.filter(id => currentIds.has(id))) ||
          [...missing].some(stillBelongs))
        throw new TodoConflictError(`Concurrent Project order conflict: ${key}`);
      result = [...order.after.filter(id => !missing.has(id)), ...current.filter(id => !previousIds.has(id))];
    }
    next.orders.set(key, result);
  }
  assertState(next);
  return next;
}
export function advanceHeads(state: TodoState, effect: TodoEffect, eventId: string, parents: string[], ancestors?: ReadonlySet<string>): void {
  if (effect.smartFocusCleanup) {
    for (const part of effect.smartFocusCleanup) advanceHeads(state, part, eventId, parents, ancestors);
    return;
  }
  const cells = new Map<string, string>();
  let duplicateBirth = false;
  if (effect.before === null && effect.after?.occurrence && effect.todoId) {
    const key = `todo:${effect.todoId}\0birth`;
    duplicateBirth = state.writes.has(key);
    cells.set(key, canonical(effect.after));
  }
  if (effect.series && (!effect.series.before || !equal(effect.series.before, effect.series.after)))
    cells.set(`series:${effect.series.seriesId}\0definition`, canonical(effect.series.after));
  if (effect.metric) {
    const { metricId, before, after } = effect.metric;
    if (!before || !equal(before.definition, after.definition)) cells.set(`metric:${metricId}\0definition`, canonical(after.definition));
    const oldIds = new Set(before?.observations.map(item => item.observationId) ?? []);
    for (const observation of after.observations) if (!oldIds.has(observation.observationId))
      cells.set(`metric:${metricId}\0observation:${observation.observationId}`, canonical(observation));
  }
  if (!duplicateBirth) for (const { metricId, after } of effect.occurrenceMetrics ?? []) {
    cells.set(`metric:${metricId}\0definition`, canonical(after.definition));
    for (const observation of after.observations)
      cells.set(`metric:${metricId}\0observation:${observation.observationId}`, canonical(observation));
  }
  if (effect.before && effect.after && effect.todoId) {
    for (const field of TODO_FIELDS) if (!equal(effect.before[field] ?? null, effect.after[field] ?? null))
      cells.set(`todo:${effect.todoId}\0${field}`, canonical(effect.after[field] ?? null));
    if (effect.before.scheduledDate !== effect.after.scheduledDate || effect.before.projectId !== effect.after.projectId)
      cells.set(`todo:${effect.todoId}\0location`, canonical([effect.after.scheduledDate, effect.after.projectId]));
    if (effect.after.deleted && !effect.before.deleted && ancestors) {
      for (const [key, writes] of state.writes) if (key.startsWith(`todo:${effect.todoId}\0`) && !key.endsWith('\0deleted') && !key.endsWith('\0birth'))
        for (const id of writes.keys()) if (!ancestors.has(id)) throw new TodoConflictError('Todo delete/edit conflict');
    }
    if (effect.after.occurrence) {
      const execution = (todo: Todo): string => canonical({ facts: completionFacts(todo, true), skippedAt: todo.occurrence?.skippedAt ?? null });
      const before = execution(effect.before), after = execution(effect.after);
      if (before !== after) cells.set(`todo:${effect.todoId}\0occurrence-result`, after);
    }
  }
  if (effect.timeBlock && !equal(effect.timeBlock.before, effect.timeBlock.after)) {
    for (const field of ['startMinute', 'endMinute', 'timeZone', 'updatedAt'] as const)
      cells.set(`time-block:${effect.timeBlock.todoId}\0${field}`, canonical(effect.timeBlock.after?.[field] ?? null));
  }
  for (const order of effect.orders) if (!duplicateBirth && !equal(order.before, order.after)) cells.set(`${orderScopeId(order)}\0order`, canonical(order.after));
  for (const [key, value] of cells) {
    const current = state.writes.get(key) ?? new Map<string, string>();
    const next = new Map<string, string>();
    for (const [id, existing] of current) if (ancestors && !ancestors.has(id)) {
      if (writeText(existing) !== value) throw new TodoConflictError(key.startsWith('date:') ? 'Concurrent date order conflict' : key.startsWith('unscheduled:') ? 'Concurrent unscheduled order conflict' : key.startsWith('series:') ? 'Concurrent series definition conflict' : 'Concurrent Todo field conflict');
      next.set(id, value);
    }
    next.set(eventId, value); state.writes.set(key, next);
  }
  // Historical (v3/v4) membership changes do not carry a Project order effect.
  // Give them derived causal Project heads so new Project commands can depend on
  // every legacy member without changing historical envelope checksums/parents.
  // Stamp only fresh replay-derived deletion evidence with the event ID.
  if (effect.before?.children.length && effect.after && !sameTree(effect.before,effect.after))
    for (const [id, evidence] of state.deletedChildren)
      if (!evidence.removedBy) state.deletedChildren.set(id, { ...evidence, removedBy: eventId });
  for (const scope of new Set([...effectScopes(effect), ...implicitProjectScopes(effect)])) state.heads.set(scope,
    [...(state.heads.get(scope) ?? []).filter(id => !parents.includes(id)), eventId].sort());
}
/** Include new child IDs in local locks so cross-root concurrent creates cannot reuse one. */
export function requestLocks(request: TodoRequest, state?: TodoState): string[] {
  if (request.kind === 'metric-create') {
    const keys = [`metric:${request.definition.metricId}`];
    if (request.definition.owner.kind === 'todo') {
      const ownerId = request.definition.owner.todoId;
      keys.push(`identity:${ownerId}`, `identity:${state?.ownership.get(ownerId) ?? ownerId}`);
    }
    return [...new Set(keys)];
  }
  if (request.kind === 'metric-revise' || request.kind === 'metric-observe') {
    const keys = [`metric:${request.metricId}`];
    const owner = state?.metrics.get(request.metricId)?.definition.owner;
    if (owner?.kind === 'todo') keys.push(`identity:${state?.ownership.get(owner.todoId) ?? owner.todoId}`);
    return keys;
  }
  if (request.kind === 'reorder' || request.kind === 'reorder-unscheduled' || request.kind === 'project-reorder') return [];
  if (request.kind === 'create-series') return [`series:${request.input.seriesId}`];
  if (request.kind === 'revise-series') return [`series:${request.seriesId}`];
  if (request.kind === 'materialize') return [`series:${request.seriesId}`, `slot:${occurrenceKey(request.seriesId, request.date)}`,
    ...(request.firstTodoId ? [`identity:${request.firstTodoId}`] : [])];
  const keys = [`identity:${rootId(request)}`];
  if (request.kind === 'add-child') keys.push(`identity:${request.parentId}`);
  if (request.kind === 'restore-child') {
    const evidence = state?.deletedChildren.get(request.targetId);
    if (evidence) keys.push(`identity:${evidence.parentId}`);
  }
  if (request.kind === 'create' && request.initialQuantityMetric) keys.push(`metric:${request.initialQuantityMetric.metricId}`);
  if (request.kind === 'project-create' && request.initialQuantityMetric) keys.push(`metric:${request.initialQuantityMetric.metricId}`);
  if (request.kind === 'add-child' && request.initialQuantityMetric) keys.push(`metric:${request.initialQuantityMetric.metricId}`);
  if (request.kind === 'create' && request.input.occurrence) keys.push(`series:${request.input.occurrence.seriesId}`,
    `slot:${occurrenceKey(request.input.occurrence.seriesId, request.input.occurrence.originScheduledDate)}`);
  const children = request.kind === 'create' || request.kind === 'project-create' ? request.input.children : request.kind === 'patch' ? request.patch.children
    : request.kind === 'add-child' ? [request.child] : undefined;
  const visit = (nodes: readonly NewTodoChild[]): void => nodes.forEach(node => {
    keys.push(`identity:${node.todoId}`); if (Array.isArray(node.children)) visit(node.children);
  });
  if (Array.isArray(children)) visit(children);
  return keys;
}
