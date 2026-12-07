import { nodeProgress, type Todo, type TodoChild } from './model';
import type { MetricEvaluation, MetricDefinition } from './metric-evaluator';
import type { ProjectProgressPlan } from '../data/project-storage';
import { projectHasOriginalStatistic } from '../data/project-statistics';

export interface ProjectProgressMemberState {
  member: ProjectProgressPlan['members'][number];
  label: string;
  progress: number | null;
  satisfied: boolean;
}

export interface ProjectProgressPlanEvaluation {
  progress: number | null;
  completionEligible: boolean;
  knownWeight: number;
  totalWeight: number;
  blockers: string[];
  members: ProjectProgressMemberState[];
}

function collectTodos(roots: readonly Todo[]): { nodes: Map<string, TodoChild>; parents: Map<string, string | null> } {
  const nodes = new Map<string, TodoChild>();
  const parents = new Map<string, string | null>();
  const visit = (node: TodoChild, parentId: string | null): void => {
    if (nodes.has(node.todoId)) throw new Error('Project Todo tree contains duplicate identities');
    nodes.set(node.todoId, node);
    parents.set(node.todoId, parentId);
    node.children.forEach(child => visit(child, node.todoId));
  };
  roots.forEach(root => visit(root, null));
  return { nodes, parents };
}

export function evaluateProjectProgressPlan(options: {
  projectId: string;
  plan: ProjectProgressPlan;
  todos: readonly Todo[];
  metrics: readonly { definition: MetricDefinition; evaluation: MetricEvaluation | null }[];
}): ProjectProgressPlanEvaluation {
  const { nodes, parents } = collectTodos(options.todos);
  const metrics = new Map(options.metrics.map(item => [item.definition.metricId, item]));
  const identities = new Set<string>();
  const selectedTodoIds: string[] = [];
  const legacy = options.plan.version !== 2;
  // An explicitly removed statistic drops its weight and completion requirement.
  // Missing/foreign metrics still follow validation; source-only definitions
  // retain records but do not supply the legacy statistic this plan references.
  const remaining = options.plan.members.filter(member => {
    if (member.kind !== 'metric') return true;
    const definition = metrics.get(member.metricId)?.definition;
    return definition?.owner.kind !== 'project' || definition.owner.projectId !== options.projectId ||
      (definition.projectPolicy?.state !== 'deleted' && projectHasOriginalStatistic(definition));
  });
  const members: ProjectProgressMemberState[] = remaining.map(member => {
    if (!Number.isFinite(member.weight) || member.weight < 0) throw new Error('Project progress member weight must be non-negative');
    const identity = `${member.kind}:${member.kind === 'metric' ? member.metricId : member.todoId}`;
    if (identities.has(identity)) throw new Error('Project progress plan contains a duplicate member');
    identities.add(identity);
    if (member.kind === 'todo') {
      const todo = nodes.get(member.todoId);
      if (!todo) return { member, label: member.todoId, progress: null, satisfied: false };
      if (legacy || member.includeInProgress === true) selectedTodoIds.push(todo.todoId);
      const progress = nodeProgress(todo);
      return { member, label: todo.title, progress, satisfied: todo.completed };
    }
    const metric = metrics.get(member.metricId);
    if (options.plan.version === 1 && (!metric || metric.definition.projectPolicy?.state !== 'active'))
      return { member, label: metric?.definition.name ?? member.metricId, progress: null, satisfied: false };
    if (!metric || metric.definition.owner.kind !== 'project' || metric.definition.owner.projectId !== options.projectId)
      throw new Error('Project progress plan metric is missing or belongs to another Project');
    if (!legacy && metric.definition.projectPolicy && metric.definition.projectPolicy.state !== 'active')
      return { member, label: metric.definition.name, progress: null, satisfied: false };
    if (legacy && member.requiredForCompletion && metric.definition.comparator === 'none' && !metric.definition.progressDirection) {
      if (options.plan.version === 1) return { member, label: metric.definition.name, progress: null, satisfied: false };
      throw new Error('Record-only metrics cannot be required for completion');
    }
    const evaluation = metric.evaluation;
    return { member, label: metric.definition.projectPolicy?.originalStatisticName ?? metric.definition.name,
      progress: evaluation?.progressPercent === null || evaluation?.progressPercent === undefined ? null : evaluation.progressPercent / 100,
      satisfied: evaluation?.satisfied === true };
  });

  for (const id of selectedTodoIds) {
    let parent = parents.get(id) ?? null;
    while (parent) {
      if (selectedTodoIds.includes(parent)) throw new Error('Project progress plan cannot include both a Todo and its descendant');
      parent = parents.get(parent) ?? null;
    }
  }
  const included = (item: ProjectProgressMemberState): boolean =>
    legacy || item.member.includeInProgress === true;
  const available = members.filter(item => included(item) && item.progress !== null && item.member.weight > 0);
  const knownWeight = available.reduce((sum, item) => sum + item.member.weight, 0);
  const progress = knownWeight ? available.reduce((sum, item) => sum + item.progress! * item.member.weight, 0) / knownWeight : null;
  const totalWeight = members.filter(included).reduce((sum, item) => sum + item.member.weight, 0);
  const blockers = members.filter(item => item.member.requiredForCompletion && !item.satisfied).map(item => item.label);
  return { progress, completionEligible: !blockers.length, members, knownWeight, totalWeight, blockers };
}
