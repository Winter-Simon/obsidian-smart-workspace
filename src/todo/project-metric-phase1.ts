import { canonical } from "./model";
import { parseProjectStatisticMemberId } from "../data/project-statistics";
import { evaluateProjectProgressPlan } from "./project-progress-plan";
import { formatDate } from "../utils/date";
import type { ProjectItem } from "../data/projects";
import type { FocusSession } from "../focus/types";
import { evaluateMetric, localDateAt, PROJECT_METRIC_ZONE, type MetricDefinition, type MetricObservation } from "./metric-evaluator";
import { focusMetricObservations } from "./project-focus-metric";
import type { ProjectProgressPlan } from "../data/project-storage";
import type { TodoQuery } from "./store";

export { PROJECT_METRIC_ZONE };

export function projectMetricTerm(project: ProjectItem, fallback: string) {
  const start = project.startDate ? formatDate(project.startDate)
    : Number.isFinite(project.file.stat?.ctime) ? localDateAt(new Date(project.file.stat.ctime).toISOString(), PROJECT_METRIC_ZONE)
      : fallback;
  return { validFrom: start, validUntil: project.dueDate ? formatDate(project.dueDate) : null };
}

export function phaseOneProjectMetrics(query: TodoQuery, projectId: string, { includeDeleted = false } = {}) {
  return query.metricsForOwner({ kind: "project", projectId })
    .filter(({ definition }) => definition.projectPolicy?.version === 1 &&
      (includeDeleted || definition.projectPolicy.state !== "deleted"));
}

export function effectiveProjectMetricDefinition(definition: MetricDefinition, project: ProjectItem): MetricDefinition {
  const policy = definition.projectPolicy;
  const term = policy?.term === "inherit" ? projectMetricTerm(project, definition.validFrom) : null;
  const sampling = definition.sampling;
  return term ? { ...definition, ...term,
    sampling: sampling.kind === "every-n-days" ? { ...sampling, anchorDate: term.validFrom } : sampling,
  } : definition;
}

export function evaluateProjectMetric(
  state: ReturnType<typeof phaseOneProjectMetrics>[number],
  project: ProjectItem,
  sessions: readonly FocusSession[] | null,
  asOf: string,
  knownAt?: string,
  trend: boolean | "history" = false,
) {
  const definition = effectiveProjectMetricDefinition(state.definition, project);
  if (definition.projectPolicy?.state === "deleted" || (definition.projectPolicy?.preset === "focus" && sessions === null))
    return { definition, evaluation: null };
  const focus = focusMetricObservations(definition, (sessions ?? []).filter(session =>
    knownAt === undefined || (session.endedAt !== null && session.endedAt <= Date.parse(knownAt))));
  const evaluation = evaluateMetric(definition, [...state.observations, ...focus], {
    asOf, knownAt, trend: trend === true, includeDailyHistory: trend === "history", timeZone: definition.workspaceTimeZone,
  });
  return { definition, evaluation };
}

export interface ProjectMetricAchievementEvent {
  date: string;
  recordedAt: string;
  value: number | boolean | null;
  target: number | boolean | null;
  ruleRevision: number;
}

function achievementRuleKey(definition: MetricDefinition): string {
  return canonical({
    workspaceTimeZone: definition.workspaceTimeZone,
    measurement: definition.measurement,
    valueSemantics: definition.valueSemantics,
    validFrom: definition.validFrom,
    validUntil: definition.validUntil,
    sampling: definition.sampling,
    window: definition.window,
    periodAggregate: definition.periodAggregate,
    weekBucketAggregate: definition.weekBucketAggregate,
    windowAggregate: definition.windowAggregate,
    comparator: definition.comparator,
    target: definition.target,
    progressDirection: definition.progressDirection ?? null,
    baseline: definition.baseline,
    minimumCoverage: definition.minimumCoverage,
    consecutivePeriods: definition.consecutivePeriods,
    emptyAdHocDeltaAsZero: definition.emptyAdHocDeltaAsZero,
    projectPolicy: definition.projectPolicy ? {
      preset: definition.projectPolicy.preset,
      term: definition.projectPolicy.term,
      missing: definition.projectPolicy.missing,
      bucket: definition.projectPolicy.bucket,
    } : null,
  });
}

/** Replays immutable observations as they were known at each write time. Later corrections can lower
 * current progress without erasing a previously recorded attainment event. */
export function projectMetricAchievementHistory(
  definition: MetricDefinition,
  observations: readonly MetricObservation[],
  options: { timeZone?: string; definitionAt?: (knownAt: string) => MetricDefinition | null; definitionChangeTimes?: readonly string[] } = {},
): ProjectMetricAchievementEvent[] {
  const knownTimes = [...new Set([
    ...observations.map(item => item.recordedAt),
    ...(options.definitionChangeTimes ?? []),
  ])].sort((left, right) => Date.parse(left) - Date.parse(right));
  const events: ProjectMetricAchievementEvent[] = [];
  let previouslyAchieved = false;
  let previousRuleKey: string | null = null;
  for (const knownAt of knownTimes) {
    const historical = options.definitionAt ? options.definitionAt(knownAt) : definition;
    if (!historical || historical.metricId !== definition.metricId) continue;
    const timeZone = options.timeZone ?? historical.workspaceTimeZone;
    const recordedPeriods = observations.filter(item => item.recordedAt === knownAt)
      .map(item => item.periodKey ?? localDateAt(item.occurredAt, timeZone)).sort();
    const validRecordedPeriods = recordedPeriods.filter(period =>
      period >= historical.validFrom && (historical.validUntil === null || period <= historical.validUntil));
    const asOf = validRecordedPeriods.at(-1) ?? recordedPeriods.at(-1) ?? localDateAt(knownAt, timeZone);
    const evaluation = evaluateMetric(historical, observations, {
      asOf, knownAt, timeZone: historical.workspaceTimeZone,
    });
    const ruleKey = achievementRuleKey(historical);
    if (ruleKey !== previousRuleKey) previouslyAchieved = false;
    const achieved = evaluation.status !== "expired" && evaluation.satisfied === true;
    if (achieved && !previouslyAchieved) events.push({
      date: asOf, recordedAt: knownAt, value: evaluation.value, target: evaluation.target,
      ruleRevision: historical.ruleRevision,
    });
    previouslyAchieved = achieved;
    previousRuleKey = ruleKey;
  }
  return events;
}

export function evaluatePhaseOneProject(query: TodoQuery, project: ProjectItem, sessions: readonly FocusSession[] | null,
  at: string, asOf = localDateAt(at, PROJECT_METRIC_ZONE), knownAt?: string) {
  if (project.phaseOnePlanInvalid) throw new Error("Invalid Project progress plan");
  // An explicit empty v2 plan does not opt back into the v1 all-Todos rule.
  const plan = project.phaseOnePlan?.version === 2 || (project.phaseOnePlan?.version === 1 && project.phaseOnePlan.members.length)
    ? project.phaseOnePlan : null;
  const todos = query.read({ projectId: project.stableId });
  const historySources = new Set<string>();
  for (const member of plan?.members ?? []) {
    if (member.kind !== "metric") continue;
    const ref = parseProjectStatisticMemberId(member.metricId);
    if (ref) historySources.add(ref.sourceId);
  }
  const metrics = phaseOneProjectMetrics(query, project.stableId, { includeDeleted: true })
    .map(state => {
      const { metricId, window, valueSemantics } = state.definition;
      const needsHistory = historySources.has(metricId) && (window.kind !== "all-history" || valueSemantics === "quantity-ledger");
      return evaluateProjectMetric(state, project, sessions, asOf, knownAt, needsHistory ? "history" : false);
    });
  const evaluation = plan ? evaluateProjectProgressPlan({ plan, projectId: project.stableId, todos, metrics }) : null;
  // Only the point at close belongs in the snapshot. The full daily input is transient.
  for (const metric of metrics) if (metric.evaluation?.dailyHistory) delete metric.evaluation.dailyHistory;
  const effectivePlan = plan && evaluation ? { ...plan, members: evaluation.members.map(item => item.member) } : plan;
  const blockers = projectCompletionBlockers(effectivePlan, todos, evaluation?.blockers ?? []);
  const todoFacts = todos.map(todo => ({ todoId: todo.todoId, title: todo.title, completed: todo.completed }));
  return { version: 1 as const, recordedAt: at, asOf, plan: effectivePlan, evaluation,
    metrics: metrics.filter(item => item.definition.projectPolicy?.state !== "deleted"), todoFacts, blockers };
}

export function projectPlanUsesLegacyTodoCompletionRule(plan: ProjectProgressPlan | null): boolean {
  const legacy = plan?.version !== 2;
  const hasRequiredTodo = plan?.members.some(member => member.kind === "todo" && member.requiredForCompletion);
  return legacy && !hasRequiredTodo;
}

export function projectCompletionBlockers(
  plan: ProjectProgressPlan | null,
  todos: readonly { title: string; completed: boolean }[],
  planBlockers: readonly string[],
): string[] {
  // Different required members can share a label. The legacy fallback only
  // applies when there are no explicit required Todo members.
  return [
    ...planBlockers,
    ...(projectPlanUsesLegacyTodoCompletionRule(plan) ? todos.filter(todo => !todo.completed).map(todo => todo.title) : []),
  ];
}

export type ProjectEvaluationSnapshot = ReturnType<typeof evaluatePhaseOneProject>;

/** Fields needed to display a saved metric, including historical definitions. */
export interface ProjectMetricDisplayDefinition {
  measurement: string;
  unitCode?: string | null;
  windowAggregate?: string;
  projectPolicy?: { bucket?: string; state?: string } | null;
}

export function projectMetricUnit(definition: ProjectMetricDisplayDefinition): string {
  const unit = definition.measurement === "duration" ? "分钟" : definition.unitCode ?? "";
  return definition.windowAggregate === "average" ? unit + (definition.projectPolicy?.bucket === "week" ? "/周" : "/日") : unit;
}

export function projectMetricDisplayValue(definition: Pick<ProjectMetricDisplayDefinition, "measurement">, value: number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return definition.measurement === "duration" ? (Number(value) / 60).toFixed(1)
    : typeof value === "number" ? String(Number(value.toFixed(2))) : String(value);
}
