import { nodeProgress, type Todo, type TodoChild } from './model';
import type { MetricEvaluation, MetricDefinition, MetricPeriodValue } from './metric-evaluator';
import { projectMetricDailySeries } from '../data/project-metric-chart';
import type { ProjectProgressPlan } from '../data/project-storage';
import { projectRailProgress } from '../data/project-rail-progress';
import { statisticComparator, parseProjectStatisticMemberId, projectHasOriginalStatistic, projectStatisticMemberId,
  projectStatisticSeries, type ProjectStatistic, type StatisticPoint } from '../data/project-statistics';

export interface ProjectProgressMemberState {
  member: ProjectProgressPlan['members'][number];
  label: string;
  progress: number | null;
  satisfied: boolean;
  /** Snapshot of a derived rule at the evaluation date, in the source unit. */
  statistic?: StatisticPoint | null;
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

/** One index for the editor and evaluation. A removed statistic needs a known
 * local source. Missing, malformed and foreign references are not deletions. */
export function projectPlanMetricIndex<T extends { definition: MetricDefinition }>(projectId: string, metrics: readonly T[]) {
  const sources = new Map<string, T>();
  const choices = new Map<string, { source: T; rule?: ProjectStatistic; label: string }>();
  for (const source of metrics) {
    const { metricId, owner, projectPolicy, name } = source.definition;
    if (owner.kind !== 'project' || owner.projectId !== projectId) continue;
    if (sources.has(metricId)) throw new Error('Duplicate Project metric identity');
    sources.set(metricId, source);
    if (projectPolicy?.state === 'deleted') continue;
    if (projectHasOriginalStatistic(source.definition))
      choices.set(metricId, { source, label: projectPolicy?.originalStatisticName ?? name });
    for (const rule of projectPolicy?.statistics ?? []) {
      const id = projectStatisticMemberId(metricId, rule.id);
      if (choices.has(id)) throw new Error('Duplicate Project statistic identity');
      choices.set(id, { source, rule, label: rule.name });
    }
  }
  function removed(id: string): boolean {
    if (choices.has(id)) return false;
    const ref = parseProjectStatisticMemberId(id);
    const source = sources.get(ref?.sourceId ?? id);
    if (!source) return false;
    const policy = source.definition.projectPolicy;
    return policy?.state === 'deleted' || (ref ? policy?.statistics !== undefined : !projectHasOriginalStatistic(source.definition));
  }
  return { choices, removed };
}

export function usesAutomaticProjectWeights(plan: ProjectProgressPlan | undefined): boolean {
  return !plan || plan.automaticWeights === true || (plan.version !== 2 && plan.members.length === 0);
}

export function projectStatisticHasTarget(definition: MetricDefinition, rule?: ProjectStatistic) {
  if (rule) return rule.target !== null;
  return definition.target !== null && (definition.comparator !== 'none' || !!definition.progressDirection);
}

/** Construct an in-memory default. Only root Todos participate; nodeProgress
 * already incorporates their descendants. Never upgrade a file just by reading it. */
export function automaticProjectProgressPlan(projectId: string, todos: readonly Todo[],
  metrics: readonly { definition: MetricDefinition }[], previous?: ProjectProgressPlan): ProjectProgressPlan {
  const { choices, removed } = projectPlanMetricIndex(projectId, metrics);
  const targets = [...choices].filter(([, { source: { definition }, rule }]) =>
    definition.projectPolicy?.state === 'active' && projectStatisticHasTarget(definition, rule));
  const group = todos.length && targets.length ? 50 : 100;
  const members: ProjectProgressPlan['members'] = [];
  const required = new Map((previous?.members ?? []).filter(m => m.requiredForCompletion)
    .map(m => [m.kind === 'metric' ? 'metric:' + m.metricId : 'todo:' + m.todoId, m]));
  for (const [metricId] of targets) {
    members.push({ kind: 'metric', metricId, includeInProgress: true, weight: group / targets.length,
      requiredForCompletion: required.delete('metric:' + metricId) });
  }
  for (const { todoId } of todos) {
    const flagged = required.delete('todo:' + todoId);
    members.push({ kind: 'todo', todoId, includeInProgress: true, weight: group / todos.length,
      requiredForCompletion: flagged || previous?.version !== 2 });
  }
  // A required child or suspended source can still block closing, independently of its weight.
  for (const member of required.values()) {
    if (member.kind === 'metric' && removed(member.metricId)) continue;
    members.push({ ...member, includeInProgress: false, weight: 0 });
  }
  return { version: 2, automaticWeights: true, members };
}

// An automatic plan may encounter a target without a baseline. In that case
// use the same progress as the statistic rail, only for a confirmed reading.
function automaticFraction(value: number | boolean | null | undefined, target: number | boolean | null,
  comparator: MetricDefinition['comparator'], satisfied: boolean | null | undefined, duration: boolean,
  baselineProgress: number | null) {
  if (satisfied == null || value == null) return null;
  if (satisfied) return 1;
  if (typeof value === 'boolean') return 0;
  const percent = projectRailProgress(value, target, comparator, baselineProgress, duration ? 60 : 1);
  return percent === null ? null : Math.max(0, Math.min(100, percent)) / 100;
}

function evaluateStatistic(definition: MetricDefinition, evaluation: MetricEvaluation | null, rule: ProjectStatistic,
  dailyBySource: Map<string, MetricPeriodValue[]>): StatisticPoint | null {
  if (!evaluation || evaluation.asOf < definition.validFrom) return null;
  const end = definition.validUntil && definition.validUntil < evaluation.asOf ? definition.validUntil : evaluation.asOf;
  // A source's own rolling window may be much shorter than its derived target.
  // Never treat a truncated series or a synthesized empty-window zero as observations.
  let days = dailyBySource.get(definition.metricId);
  if (!days) {
    const history = evaluation.dailyHistory ?? (definition.window.kind === 'all-history' ? evaluation.periods : null);
    if (!history) return null;
    days = projectMetricDailySeries(definition, history);
    dailyBySource.set(definition.metricId, days);
  }
  return projectStatisticSeries(rule, days, [end]).find(point => point.periodKey === end) ?? null;
}

export function evaluateProjectProgressPlan(options: {
  projectId: string;
  plan: ProjectProgressPlan;
  todos: readonly Todo[];
  metrics: readonly { definition: MetricDefinition; evaluation: MetricEvaluation | null }[];
}): ProjectProgressPlanEvaluation {
  const { nodes, parents } = collectTodos(options.todos);
  const metrics = projectPlanMetricIndex(options.projectId, options.metrics);
  const dailyBySource = new Map<string, MetricPeriodValue[]>();
  const identities = new Set<string>();
  const selectedTodoIds = new Set<string>();
  const legacy = options.plan.version !== 2;
  const automatic = options.plan.automaticWeights === true;
  const remaining = options.plan.members.filter(member => {
    if (!Number.isFinite(member.weight) || member.weight < 0 || member.weight > 100)
      throw new Error('Project progress member weight must be between 0 and 100');
    const identity = `${member.kind}:${member.kind === 'metric' ? member.metricId : member.todoId}`;
    if (identities.has(identity)) throw new Error('Project progress plan contains a duplicate member');
    identities.add(identity);
    return member.kind !== 'metric' || !metrics.removed(member.metricId);
  });
  const members: ProjectProgressMemberState[] = remaining.map(member => {
    if (member.kind === 'todo') {
      const todo = nodes.get(member.todoId);
      if (!todo) return { member, label: member.todoId, progress: null, satisfied: false };
      if (legacy || member.includeInProgress === true) selectedTodoIds.add(todo.todoId);
      const progress = nodeProgress(todo);
      return { member, label: todo.title, progress, satisfied: todo.completed };
    }
    const choice = metrics.choices.get(member.metricId);
    if (!choice) {
      if (options.plan.version === 1) return { member, label: member.metricId, progress: null, satisfied: false };
      throw new Error('Project progress plan metric is missing or belongs to another Project');
    }
    const { source: { definition, evaluation }, rule, label } = choice;
    if ((options.plan.version === 1 || !legacy && definition.projectPolicy) && definition.projectPolicy?.state !== 'active')
      return { member, label, progress: null, satisfied: false };
    if (rule) {
      const statistic = evaluateStatistic(definition, evaluation, rule, dailyBySource);
      return { member, label, statistic,
        progress: !statistic || statistic.provisional ? null
          : automatic ? automaticFraction(statistic.value, rule.target, statisticComparator(rule), statistic.achieved,
            definition.measurement === 'duration', statistic.progress)
          : statistic.progress === null ? null : statistic.progress / 100,
        satisfied: statistic?.achieved === true };
    }
    if (legacy && member.requiredForCompletion && definition.comparator === 'none' && !definition.progressDirection) {
      if (options.plan.version === 1) return { member, label, progress: null, satisfied: false };
      throw new Error('Record-only metrics cannot be required for completion');
    }
    return { member, label,
      progress: automatic ? automaticFraction(evaluation?.value, definition.target, definition.progressDirection === 'higher' ? '>='
        : definition.progressDirection === 'lower' ? '<=' : definition.comparator, evaluation?.satisfied,
        definition.measurement === 'duration', evaluation?.progressPercent ?? null)
        : evaluation?.progressPercent == null ? null : evaluation.progressPercent / 100,
      satisfied: evaluation?.satisfied === true };
  });

  for (const id of selectedTodoIds) {
    let parent = parents.get(id) ?? null;
    while (parent) {
      if (selectedTodoIds.has(parent)) throw new Error('Project progress plan cannot include both a Todo and its descendant');
      parent = parents.get(parent) ?? null;
    }
  }
  const included = ({ member }: ProjectProgressMemberState): boolean => {
    if (!legacy && !member.includeInProgress) return false;
    const choice = member.kind === 'metric' && metrics.choices.get(member.metricId);
    return !choice || projectStatisticHasTarget(choice.source.definition, choice.rule);
  };
  const available = members.filter(item => included(item) && item.progress !== null && item.member.weight > 0);
  const knownWeight = available.reduce((sum, item) => sum + item.member.weight, 0);
  // Missing readings reduce coverage. They do not transfer part of a
  // nonempty group's 50% share to the other group.
  const groups = automatic ? ['todo', 'metric'].map(kind => available.filter(item => item.member.kind === kind))
    .filter(group => group.length) : [];
  const progress = !knownWeight ? null : automatic
    ? groups.reduce((sum, group) => sum + group.reduce((n, row) => n + row.progress!, 0) / group.length, 0) / groups.length
    : available.reduce((sum, item) => sum + item.progress! * item.member.weight, 0) / knownWeight;
  const totalWeight = members.filter(included).reduce((sum, item) => sum + item.member.weight, 0);
  const blockers = members.filter(item => item.member.requiredForCompletion && !item.satisfied).map(item => item.label);
  return { progress, completionEligible: !blockers.length, members, knownWeight, totalWeight, blockers };
}
