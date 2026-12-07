import { validId, type NewTodo, type Todo } from './model';
import type { MetricDefinition, MetricObservation } from './metric-evaluator';
import type { TodoQuery } from './store';

/**
 * Project-only domain projections and transaction intents. This module owns
 * neither storage nor a mutable order cache: the injected canonical command
 * owner is the only writer. The real Store bridge lives separately in
 * project-canonical-port.ts, outside the browser UI import graph.
 */
export class ProjectWorkspaceConflict extends Error {
  constructor(message: string) { super(message); this.name = 'ProjectWorkspaceConflict'; }
}

export interface ProjectIdentity {
  stableId: string;
  hasPersistentId: boolean;
  name: string;
}
export interface VerifiedProjectOrder {
  ids: string[];
  revision: string[];
  /** Only the canonical Todo owner may attest that this order is trustworthy. */
  verified: boolean;
}

function persistentId(candidate: string): string {
  try { validId(candidate); } catch { throw new ProjectWorkspaceConflict('Project requires a persistent canonical identity'); }
  return candidate;
}

/** Production ProjectItem has a path-like fallback ID. Never bind Todos to that path. */
export function projectWorkspace<M extends ProjectIdentity>(
  query: Pick<TodoQuery, 'read' | 'progress'>,
  metadata: M,
  projectOrder: VerifiedProjectOrder | null,
  options: { progressVerified?: boolean } = {},
): {
  status: 'ready' | 'unbound'; metadata: M; todos: Todo[]; active: Todo[]; completed: Todo[];
  count: number; progressLabel: string; orderStatus: 'verified' | 'fallback' | 'unavailable';
} {
  const bound = metadata.hasPersistentId && /^[A-Za-z0-9._-]{1,200}$/.test(metadata.stableId);
  if (!bound) return { status: 'unbound', metadata, todos: [], active: [], completed: [], count: 0,
    progressLabel: '待兼容', orderStatus: 'unavailable' };
  const rows = query.read({ projectId: metadata.stableId });
  const trusted = projectOrder?.verified === true;
  const known = new Map(rows.map(row => [row.todoId, row]));
  // Legacy order evidence may include deleted/transferred IDs. Never materialize
  // those as tasks. An incomplete verified sequence is followed by a stable
  // canonical query fallback; no project facts are created.
  const listed = trusted ? [...new Set(projectOrder.ids)].filter(id => known.has(id)) : [];
  const listedSet = new Set(listed);
  const todos = [...listed.map(id => known.get(id)!), ...rows.filter(row => !listedSet.has(row.todoId))];
  const progress = options.progressVerified === true ? query.progress({ projectId: metadata.stableId }) : null;
  return { status: 'ready', metadata, todos, active: todos.filter(row => !row.completed),
    completed: todos.filter(row => row.completed), count: todos.length,
    progressLabel: progress === null ? '待兼容' : `${Math.round(progress.progress * 100)}%`,
    orderStatus: !projectOrder ? 'unavailable' : trusted ? 'verified' : 'fallback' };
}

/** Project creation defaults to no date. Front insertion needs one canonical owner command. */
export function projectCreateInput(projectId: string, todoId: string, title: string): NewTodo {
  persistentId(projectId); validId(todoId);
  if (!title.trim()) throw new ProjectWorkspaceConflict('Project Todo title is empty');
  return { todoId, title: title.trim(), projectId, scheduledDate: null };
}

function sameMembers(base: readonly string[], other: readonly string[]): boolean {
  return new Set(other).size === other.length && base.length === other.length &&
    base.every(id => other.includes(id));
}
function requireOrder(base: readonly string[], next: readonly string[]): void {
  if (new Set(base).size !== base.length || !sameMembers(base, next))
    throw new ProjectWorkspaceConflict('Project order membership changed or contains duplicate identities');
}

/**
 * G-PROJECT-11=B: merge only when the union of relative-order changes has a
 * provable acyclic solution. Pairwise comparisons preserve every unchanged
 * relation; never use last-write-wins or silently drop another writer's move.
 *
 * The caller must verify the current canonical revision immediately before
 * committing the returned order. This is NOT a persistence/transaction API.
 */
export function reconcileProjectOrder(
  base: readonly string[], requested: readonly string[], current: readonly string[],
): string[] {
  requireOrder(base, requested); requireOrder(base, current);
  if (base.every((id, i) => id === requested[i])) return [...current];
  if (base.every((id, i) => id === current[i])) return [...requested];
  if (current.every((id, i) => id === requested[i])) return [...current];
  const n = base.length, requestAt = new Map(requested.map((id, i) => [id, i])),
    currentAt = new Map(current.map((id, i) => [id, i]));
  const edges: number[][] = Array.from({ length: n }, () => []);
  const indegree = new Array<number>(n).fill(0);
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const inverted = requestAt.get(base[a])! > requestAt.get(base[b])! ||
      currentAt.get(base[a])! > currentAt.get(base[b])!;
    const before = inverted ? b : a, after = inverted ? a : b;
    edges[before].push(after); indegree[after]++;
  }
  const result: string[] = [], processed = new Set<number>();
  for (let step = 0; step < n; step++) {
    let available = -1;
    for (let i = 0; i < n; i++) if (!processed.has(i) && indegree[i] === 0) { available = i; break; }
    if (available < 0) throw new ProjectWorkspaceConflict('Project order conflict: concurrent moves are incompatible; retain recoverable intent');
    processed.add(available); result.push(base[available]);
    for (const next of edges[available]) indegree[next]--;
  }
  return result;
}

export interface ProjectTransferIntent {
  todoId: string;
  sourceProjectId: string;
  targetProjectId: string;
  sourceBeforeId: string | null;
  sourceAfterId: string | null;
  targetPosition: 'front';
  sourceOrderRevision: string[];
  targetOrderRevision: string[];
  todoRevision: string[];
  /** Bound to the durable event returned by the canonical owner, never set before ack. */
  committedEventId?: string;
}

/** Intents require an atomic Project-membership + Project-order command by the Todo owner. */
export function prepareProjectTransfer(
  todo: Pick<Todo, 'todoId' | 'projectId' | 'deleted'>,
  sourceIds: readonly string[],
  targetIds: readonly string[],
  targetProjectId: string,
  sourceOrderRevision: readonly string[],
  targetOrderRevision: readonly string[],
  todoRevision: readonly string[],
): ProjectTransferIntent {
  persistentId(targetProjectId);
  if (!todo.projectId) throw new ProjectWorkspaceConflict('Todo is not assigned to a source project');
  persistentId(todo.projectId);
  if (todo.projectId === targetProjectId) throw new ProjectWorkspaceConflict('Cannot transfer to same project');
  if (todo.deleted || new Set(sourceIds).size !== sourceIds.length || new Set(targetIds).size !== targetIds.length ||
      !sourceIds.includes(todo.todoId) || targetIds.includes(todo.todoId))
    throw new ProjectWorkspaceConflict('Project transfer membership conflict');
  const index = sourceIds.indexOf(todo.todoId);
  return {
    todoId: todo.todoId, sourceProjectId: todo.projectId, targetProjectId,
    sourceBeforeId: sourceIds[index - 1] ?? null, sourceAfterId: sourceIds[index + 1] ?? null,
    targetPosition: 'front', sourceOrderRevision: [...sourceOrderRevision],
    targetOrderRevision: [...targetOrderRevision], todoRevision: [...todoRevision],
  };
}

export interface ProjectTransferUndoIntent {
  todoId: string; fromProjectId: string; toProjectId: string;
  placement: { afterId: string } | { beforeId: string } | { front: true };
  fallbackNotice: string | null;
  todoRevision: string[]; sourceOrderRevision: string[]; targetOrderRevision: string[];
  transferEventId?: string;
}

/** G-PROJECT-13=B: original adjacency only if still valid, otherwise safe front. */
export function prepareTransferUndo(
  record: ProjectTransferIntent,
  currentTodo: Pick<Todo, 'todoId' | 'projectId' | 'deleted'>,
  sourceIds: readonly string[],
  targetIds: readonly string[],
  todoRevision: readonly string[],
  sourceOrderRevision: readonly string[],
  targetOrderRevision: readonly string[],
): ProjectTransferUndoIntent {
  if (currentTodo.deleted || currentTodo.todoId !== record.todoId || currentTodo.projectId !== record.targetProjectId ||
      new Set(sourceIds).size !== sourceIds.length || new Set(targetIds).size !== targetIds.length ||
      !targetIds.includes(record.todoId) || sourceIds.includes(record.todoId))
    throw new ProjectWorkspaceConflict('Transfer changed since capture; undo conflict requires recovery');
  const { sourceBeforeId: before, sourceAfterId: after } = record;
  const validPosition = before === null && after === null ? sourceIds.length === 0 :
    before === null ? sourceIds[0] === after :
    after === null ? sourceIds[sourceIds.length - 1] === before :
    sourceIds.indexOf(before) >= 0 && sourceIds[sourceIds.indexOf(before) + 1] === after;
  const placement: ProjectTransferUndoIntent['placement'] = validPosition && before !== null ? { afterId: before } :
    validPosition && after !== null ? { beforeId: after } : { front: true };
  return { todoId: record.todoId, fromProjectId: record.targetProjectId, toProjectId: record.sourceProjectId,
    placement, fallbackNotice: validPosition ? null : '原位置已失效，已安排恢复到原项目顶部（提交后生效）',
    todoRevision: [...todoRevision], sourceOrderRevision: [...sourceOrderRevision],
    targetOrderRevision: [...targetOrderRevision],
    ...(record.committedEventId ? { transferEventId: record.committedEventId } : {}) };
}

/**
 * App-layer coordinator. One call per user operation, always through the
 * injected canonical command owner. No application-level Project Todo writer.
 * Until the core owner supports these atomic Project commands, production must
 * NOT instantiate this adapter with ad-hoc writes or an independent order file.
 */
export type ProjectCanonicalOperation =
  | { kind: 'project-create'; input: NewTodo; projectId: string; targetPosition: 'front'; projectOrderRevision: string[];
      initialQuantityMetric?: MetricDefinition; initialQuantityObservations?: MetricObservation[] }
  | { kind: 'project-reorder'; projectId: string; ids: string[]; expectedRevision: string[] }
  | ({ kind: 'project-transfer' } & ProjectTransferIntent)
  | ({ kind: 'project-undo-transfer' } & ProjectTransferUndoIntent);
export interface ProjectCanonicalPort {
  query: Pick<TodoQuery, 'read' | 'get'>;
  readOrder(projectId: string): Promise<VerifiedProjectOrder>;
  revision(todoId: string): string[];
  /** Atomic, durable, revision-checked command; rejects without partial acknowledgement. */
  commit(commandId: string, operation: ProjectCanonicalOperation): Promise<{ eventId: string }>;
}
export class ProjectWorkspaceActions {
  private readonly canonical: ProjectCanonicalPort;
  constructor(canonical: ProjectCanonicalPort) { this.canonical = canonical; }

  private async verified(projectId: string): Promise<VerifiedProjectOrder> {
    persistentId(projectId);
    const order = await this.canonical.readOrder(projectId);
    if (!order || !order.verified) throw new ProjectWorkspaceConflict('Project order is unverified; preserve intent and show recovery status');
    const activeIds = this.canonical.query.read({ projectId }).map(row => row.todoId);
    requireOrder(activeIds, order.ids);
    return { ids: [...order.ids], revision: [...order.revision], verified: true };
  }

  /** Creation + placement is a single canonical transaction, not two writes. */
  async create(commandId: string, project: ProjectIdentity, todoId: string, title: string,
    quantity?: { definition: MetricDefinition; openingObservation: MetricObservation }): Promise<void> {
    if (!project.hasPersistentId) throw new ProjectWorkspaceConflict('Project requires a persistent canonical identity');
    const input = projectCreateInput(project.stableId, todoId, title);
    const order = await this.verified(project.stableId);
    await this.canonical.commit(commandId, { kind: 'project-create', input,
      projectId: project.stableId, targetPosition: 'front', projectOrderRevision: order.revision,
      ...(quantity ? { initialQuantityMetric: quantity.definition, initialQuantityObservations: [quantity.openingObservation] } : {}) });
  }

  async reorder(commandId: string, projectId: string, observed: VerifiedProjectOrder, requested: string[]): Promise<void> {
    if (!observed.verified) throw new ProjectWorkspaceConflict('Unverified Project reorder base');
    const live = await this.verified(projectId);
    const ids = reconcileProjectOrder(observed.ids, requested, live.ids);
    await this.canonical.commit(commandId, { kind: 'project-reorder', projectId, ids, expectedRevision: live.revision });
  }

  async transfer(commandId: string, todoId: string, targetProjectId: string): Promise<ProjectTransferIntent> {
    const todo = this.canonical.query.get(todoId);
    if (!todo || !todo.projectId) throw new ProjectWorkspaceConflict('Project Todo is missing');
    const source = await this.verified(todo.projectId), target = await this.verified(targetProjectId);
    const intent = prepareProjectTransfer(todo, source.ids, target.ids, targetProjectId,
      source.revision, target.revision, this.canonical.revision(todoId));
    const result = await this.canonical.commit(commandId, { kind: 'project-transfer', ...intent });
    return { ...intent, committedEventId: result.eventId }; // Undo token only after a durable acknowledgement.
  }

  async undoTransfer(commandId: string, token: ProjectTransferIntent, todoId: string): Promise<{ notice: string | null }> {
    if (token.todoId !== todoId) throw new ProjectWorkspaceConflict('Transfer undo identity mismatch');
    const todo = this.canonical.query.get(todoId);
    if (!todo) throw new ProjectWorkspaceConflict('Moved Todo is missing');
    const source = await this.verified(token.sourceProjectId), target = await this.verified(token.targetProjectId);
    const intent = prepareTransferUndo(token, todo, source.ids, target.ids, this.canonical.revision(todoId),
      source.revision, target.revision);
    await this.canonical.commit(commandId, { kind: 'project-undo-transfer', ...intent });
    return { notice: intent.fallbackNotice };
  }
}
