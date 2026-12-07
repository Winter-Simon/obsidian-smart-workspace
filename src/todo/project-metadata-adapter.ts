import type { ProjectItem } from '../data/projects';
import { calculateProjectOverallProgress } from '../data/project-progress';
import type { Todo } from './model';
import { projectWorkspace, type VerifiedProjectOrder } from './project-workspace';
import type { TodoQuery } from './store';

/** Only fields owned by the 1.2.17 Project metadata reader. No legacy Todo list. */
export type ProjectCardMetadata = Pick<ProjectItem,
  'id' | 'stableId' | 'hasPersistentId' | 'name' | 'type' | 'status' |
  'description' | 'cover' | 'metricEvaluations' | 'overallWeights' | 'completed' | 'metrics'>;
export interface ProjectMetadataBinding<T extends ProjectCardMetadata> {
  readonly metadata: T;
  readonly status: 'bound' | 'unbound';
  readonly projectId: string | null;
  readonly issue: 'missing-persistent-id' | 'duplicate-persistent-id' | null;
}
const ID_PATTERN = /^[A-Za-z0-9._-]{1,200}$/;

/**
 * Bind ProjectItem.stableId to canonical Todo.projectId ONLY with a unique,
 * validated frontmatter ID. Path/filename/runtimeKey are not substitute IDs.
 * Duplicate historical identities require explicit repair outside this adapter.
 */
export function bindProjectMetadata<T extends ProjectCardMetadata>(sources: readonly T[]): ProjectMetadataBinding<T>[] {
  const counts = new Map<string, number>();
  for (const source of sources) if (source.hasPersistentId && ID_PATTERN.test(source.stableId))
    counts.set(source.stableId, (counts.get(source.stableId) ?? 0) + 1);
  return sources.map(metadata => {
    const valid = metadata.hasPersistentId && ID_PATTERN.test(metadata.stableId);
    const unique = valid && counts.get(metadata.stableId) === 1;
    return { metadata, status: unique ? 'bound' : 'unbound', projectId: unique ? metadata.stableId : null,
      issue: !valid ? 'missing-persistent-id' : unique ? null : 'duplicate-persistent-id' };
  });
}

export interface ProjectOverviewProjection<T extends ProjectCardMetadata> {
  status: 'ready' | 'unbound';
  metadata: T;
  projectId: string | null;
  issue: ProjectMetadataBinding<T>['issue'];
  todos: Todo[];
  activeCount: number;
  completedCount: number;
  todoCount: number;
  todoProgress: number | null;
  metricProgress: number | null;
  overallProgress: number | null;
  progressLabel: string;
  orderStatus: 'verified' | 'fallback' | 'unavailable';
}

/**
 * Pure Project view. Historical metrics remain 1.2.17-owned. Todo progress
 * is computed exclusively from canonical TodoQuery (root weights, child and
 * quantity completion already normalized by TodoQueryIndex).
 */
export function projectOverviewProjection<T extends ProjectCardMetadata>(
  binding: ProjectMetadataBinding<T>,
  query: Pick<TodoQuery, 'read' | 'progress'>,
  order: VerifiedProjectOrder | null,
): ProjectOverviewProjection<T> {
  const base = { metadata: binding.metadata, projectId: binding.projectId, issue: binding.issue };
  if (binding.status !== 'bound' || binding.projectId === null) return {
    ...base, status: 'unbound', todos: [], activeCount: 0, completedCount: 0, todoCount: 0,
    todoProgress: null, metricProgress: null, overallProgress: null,
    progressLabel: '待兼容', orderStatus: 'unavailable',
  };
  const view = projectWorkspace(query, binding.metadata, order, { progressVerified: true });
  const count = query.progress({ projectId: binding.projectId });
  const todoProgress = count.counted ? count.progress * 100 : null;
  // Existing numeric metric evaluations stay with Project metadata owner.
  // Never include legacy ProjectItem.projectTodos as new completion facts.
  const metricProgress = calculateProjectOverallProgress(binding.metadata.metricEvaluations, []).metricBlock;
  const weights = binding.metadata.overallWeights;
  const metricWeight = metricProgress === null ? 0 : Math.max(0, Number.isFinite(weights.metrics) ? weights.metrics : 0);
  const todoWeight = todoProgress === null ? 0 : Math.max(0, Number.isFinite(weights.todos) ? weights.todos : 0);
  const denominator = metricWeight + todoWeight;
  const overallProgress = denominator ? ((metricProgress ?? 0) * metricWeight + (todoProgress ?? 0) * todoWeight) / denominator : null;
  return { ...base, status: 'ready', todos: view.todos, todoCount: view.count,
    activeCount: view.active.length, completedCount: view.completed.length,
    todoProgress, metricProgress, overallProgress,
    progressLabel: overallProgress === null ? '待兼容' : `${Math.round(overallProgress)}%`,
    orderStatus: view.orderStatus };
}
