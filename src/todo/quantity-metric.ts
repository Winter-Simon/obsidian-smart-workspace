import { localDateAt, type MetricDefinition, type MetricObservation, type QuantityOperation } from "./metric-evaluator";
import type { EvaluationWindow, MetricAggregate, MetricComparator, MetricMeasurement, SamplingSchedule } from "./metric-evaluator";

export function newQuantityMetric(options: {
  todoId: string;
  name: string;
  target: number;
  unitCode: string;
  workspaceTimeZone: string;
  at: string;
}): { definition: MetricDefinition; openingObservation: MetricObservation } {
  if (!Number.isFinite(options.target) || options.target <= 0)
    throw new Error("数量目标必须大于零");
  const at = new Date(options.at);
  if (!Number.isFinite(at.getTime()) || at.toISOString() !== options.at) throw new Error("数量目标时间无效");
  if (!options.unitCode.trim()) throw new Error("数量单位不能为空");
  const metricId = "metric-" + options.todoId;
  const operation: QuantityOperation = { kind: "set-total", value: 0 };
  const definition: MetricDefinition = {
    metricId,
    owner: { kind: "todo", todoId: options.todoId },
    workspaceTimeZone: options.workspaceTimeZone,
    name: options.name.trim() + " 数量",
    measurement: "number",
    unitCode: options.unitCode.trim(),
    valueSemantics: "quantity-ledger",
    ruleRevision: 1,
    validFrom: localDateAt(options.at, options.workspaceTimeZone),
    validUntil: null,
    sampling: { kind: "ad-hoc" },
    window: { kind: "all-history" },
    periodAggregate: "latest",
    weekBucketAggregate: "latest",
    windowAggregate: "latest",
    comparator: ">=",
    target: options.target,
    minimumCoverage: 1,
    consecutivePeriods: 1,
    purpose: "milestone",
    baseline: 0,
    emptyAdHocDeltaAsZero: false
  };
  const openingObservation: MetricObservation = {
    observationId: options.todoId + "-quantity-opening",
    commandId: options.todoId + "-quantity-opening",
    metricId,
    definitionRevision: 1,
    periodKey: definition.validFrom,
    occurredAt: options.at,
    recordedAt: options.at,
    value: operation.value,
    unitCode: definition.unitCode,
    source: "manual",
    quantityOperation: operation
  };
  return { definition, openingObservation };
}

export function quantityMetricOperation(options: {
  metric: MetricDefinition;
  operation: QuantityOperation;
  commandId: string;
  at: string;
  revision: number;
}): MetricObservation {
  if (options.metric.valueSemantics !== "quantity-ledger" || typeof options.metric.target !== "number")
    throw new Error("Metric is not a quantity task");
  if (!Number.isSafeInteger(options.operation.value) || options.operation.value < 0)
    throw new Error("数量必须为非负整数");
  const time = new Date(options.at);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== options.at)
    throw new Error("数量录入时间无效");
  return {
    observationId: options.commandId,
    commandId: options.commandId,
    metricId: options.metric.metricId,
    definitionRevision: options.revision,
    periodKey: localDateAt(options.at, options.metric.workspaceTimeZone),
    occurredAt: options.at,
    recordedAt: options.at,
    value: options.operation.value,
    unitCode: options.metric.unitCode,
    source: "manual",
    quantityOperation: options.operation
  };
}

export type ProjectMetricPreset = "quantity" | "period" | "focus";

export function newProjectMetric(options: {
  metricId: string;
  projectId: string;
  name: string;
  preset: ProjectMetricPreset;
  target: number | null;
  unitCode: string | null;
  comparator: MetricComparator;
  progressDirection?: MetricDefinition["progressDirection"];
  baseline?: number | null;
  minimumCoverage: number;
  sampling: SamplingSchedule;
  window: EvaluationWindow;
  aggregate: MetricAggregate;
  projectPolicy?: MetricDefinition["projectPolicy"];
  validFrom?: string;
  validUntil?: string | null;
  consecutivePeriods?: number;
  workspaceTimeZone: string;
  at: string;
}): MetricDefinition {
  const measurement: MetricMeasurement = options.preset === "focus" ? "duration" : "number";
  const unitCode = options.preset === "focus" ? "s" : options.unitCode?.trim() || null;
  const valueSemantics = options.preset === "quantity" || options.preset === "focus" ? "event-delta" : "period-level";
  return {
    metricId: options.metricId,
    owner: { kind: "project", projectId: options.projectId },
    ...(options.projectPolicy ? { projectPolicy: options.projectPolicy, ruleRecordedAt: options.at } : {}),
    workspaceTimeZone: options.workspaceTimeZone,
    sourceMode: options.preset === "focus" ? "focus" : "manual",
    name: options.name.trim(),
    measurement,
    unitCode,
    valueSemantics,
    ruleRevision: 1,
    validFrom: options.validFrom ?? localDateAt(options.at, options.workspaceTimeZone),
    validUntil: options.validUntil ?? null,
    sampling: options.sampling,
    window: options.window,
    periodAggregate: valueSemantics === "event-delta" ? "sum" : "latest",
    weekBucketAggregate: options.projectPolicy || valueSemantics === "event-delta" ? "sum" : options.aggregate,
    windowAggregate: options.aggregate,
    comparator: options.comparator,
    target: options.target,
    ...(options.progressDirection === undefined ? {} : { progressDirection: options.progressDirection }),
    minimumCoverage: options.minimumCoverage,
    consecutivePeriods: options.consecutivePeriods ?? 1,
    purpose: options.comparator === "none" ? "record-only" : "milestone",
    baseline: options.baseline === undefined ? valueSemantics === "event-delta" ? 0 : null : options.baseline,
    emptyAdHocDeltaAsZero: false
  };
}
