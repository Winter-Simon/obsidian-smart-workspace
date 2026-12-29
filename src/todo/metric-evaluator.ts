import { trimCache } from "../utils/bounded-cache";
import { validProjectStatistics, type ProjectStatistic } from "../data/project-statistics";

export type MetricValue = number | boolean;
export type MetricMeasurement = "boolean" | "number" | "duration";
export type MetricValueSemantics = "event-delta" | "period-level" | "boolean-state" | "quantity-ledger";
export type MetricComparator = ">" | ">=" | "=" | "<=" | "<" | "none";
export type MetricProgressDirection = "higher" | "lower";
export type MetricAggregate = "latest" | "sum" | "average" | "max" | "min" | "any" | "all";
export type QuantityOperation = { kind: "set-total" | "add-delta"; value: number };
export type MetricSourceMode = "manual" | "focus" | "mixed";

export type SamplingSchedule =
  | { kind: "ad-hoc" }
  | { kind: "every-n-days"; interval: number; anchorDate: string }
  | { kind: "weekly"; weekdays: number[]; activeWeeks: number | null; weekStartsOn: number }
  | { kind: "custom"; dates: string[] };

export type EvaluationWindow =
  | { kind: "all-history" }
  | { kind: "rolling-days"; days: number }
  | { kind: "calendar-weeks"; weeks: number; weekStartsOn: number; excludeCurrent?: boolean }
  | { kind: "schedule-periods"; count: number };

export const PROJECT_METRIC_ZONE = "Asia/Shanghai";

export interface ProjectMetricPolicy {
  /** Optional: old project rules remain readable without migration. */
  statistics?: ProjectStatistic[];
  retainOriginalStatistic?: true;
  originalStatisticName?: string;
  version: 1;
  preset: "quantity" | "period" | "focus";
  term: "inherit" | "independent";
  missing: "allow" | "require-complete";
  bucket: "day" | "week";
  state: "active" | "archived" | "deleted";
}

export interface MetricDefinition {
  projectPolicy?: ProjectMetricPolicy;
  ruleRecordedAt?: string;
  metricId: string;
  owner: { kind: "todo"; todoId: string } | { kind: "project"; projectId: string };
  workspaceTimeZone: string;
  sourceMode?: MetricSourceMode;
  name: string;
  measurement: MetricMeasurement;
  unitCode: string | null;
  valueSemantics: MetricValueSemantics;
  ruleRevision: number;
  validFrom: string;
  validUntil: string | null;
  sampling: SamplingSchedule;
  window: EvaluationWindow;
  periodAggregate: MetricAggregate;
  weekBucketAggregate: MetricAggregate;
  windowAggregate: MetricAggregate;
  comparator: MetricComparator;
  target: MetricValue | null;
  /** Explicit normalized-progress direction. Undefined keeps legacy comparator inference. */
  progressDirection?: MetricProgressDirection | null;
  minimumCoverage: number;
  consecutivePeriods: number;
  purpose: "milestone" | "maintenance" | "record-only";
  baseline: number | null;
  emptyAdHocDeltaAsZero: boolean;
}

export interface MetricObservation {
  observationId: string;
  commandId: string;
  metricId: string;
  definitionRevision: number;
  periodKey: string | null;
  occurredAt: string;
  recordedAt: string;
  value: MetricValue | null;
  unitCode: string | null;
  source: "manual" | "focus" | "import";
  note?: string;
  quantityOperation?: QuantityOperation;
  correctsObservationId?: string;
  retractsObservationId?: string;
}

export type MetricEvaluationStatus =
  | "not-started"
  | "no-target"
  | "insufficient-data"
  | "in-progress"
  | "met"
  | "not-met"
  | "expired"
  | "recorded";

export type MetricEvaluationReason =
  | "before-validity"
  | "after-validity"
  | "target-required"
  | "no-observations"
  | "coverage-below-minimum"
  | "insufficient-consecutive-history"
  | "consecutive-periods-not-met"
  | "target-met"
  | "target-not-met"
  | "recorded-without-target";

export interface MetricPeriodValue {
  periodKey: string;
  value: MetricValue | null;
  observationCount: number;
}

export type MetricValueState = "missing" | "zero" | "value" | "not-applicable";

export interface MetricEvaluation {
  metricId: string;
  ruleRevision: number;
  asOf: string;
  status: MetricEvaluationStatus;
  reason: MetricEvaluationReason;
  value: MetricValue | null;
  valueState: MetricValueState;
  target: MetricValue | null;
  satisfied: boolean | null;
  progressPercent: number | null;
  coverage: { sampled: number; expected: number; ratio: number } | null;
  requiredConsecutivePeriods: number;
  satisfiedConsecutivePeriods: number;
  periods: MetricPeriodValue[];
  /** Full daily observations, independent of the current evaluation window; populated for chart consumers. */
  dailyHistory?: MetricPeriodValue[];
  trend?: MetricPeriodValue[];
  effectiveObservationIds: string[];
}

export class MetricEvaluationError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "MetricEvaluationError";
  }
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

function fail(code: string, message: string): never {
  throw new MetricEvaluationError(code, message);
}

// A long project revisits the same ISO strings across the ledger and its
// rolling windows. Cache only successful, time-zone independent parsing.
const validDates = new Set<string>();
const validTimestamps = new Set<string>();
function validDate(value: string, field: string): void {
  if (validDates.has(value)) return;
  if (!DATE_ONLY.test(value)) fail("invalid-date", `${field} must be YYYY-MM-DD`);
  const time = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value)
    fail("invalid-date", `${field} is not a calendar date`);
  validDates.add(value);
  trimCache(validDates, 4096);
}

function validTimestamp(value: string, field: string): void {
  if (validTimestamps.has(value)) return;
  if (typeof value !== "string" || !TIMESTAMP.test(value) || !Number.isFinite(Date.parse(value)))
    fail("invalid-timestamp", `${field} must be an ISO timestamp with an explicit offset`);
  validDate(value.slice(0, 10), `${field} date`);
  validTimestamps.add(value);
  trimCache(validTimestamps, 4096);
}

function utcDay(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / 86_400_000;
}

function dateFromUtcDay(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

function addDays(date: string, count: number): string {
  return dateFromUtcDay(utcDay(date) + count);
}

function weekday(date: string): number {
  return new Date(utcDay(date) * 86_400_000).getUTCDay();
}

function weekStart(date: string, startsOn: number): string {
  return addDays(date, -((weekday(date) - startsOn + 7) % 7));
}

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      });
    } catch {
      fail("invalid-time-zone", `Unknown IANA time zone: ${timeZone}`);
    }
    formatters.set(timeZone, formatter);
    trimCache(formatters, 64);
  }
  return formatter;
}

export function localDateAt(timestamp: string, timeZone: string): string {
  validTimestamp(timestamp, "timestamp");
  const parts = dateFormatter(timeZone).formatToParts(new Date(timestamp));
  const values = new Map(parts.map(part => [part.type, part.value]));
  const date = `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
  validDate(date, "localized timestamp date");
  return date;
}

export function localDateNoon(date: string, timeZone: string): string {
  validDate(date, "date");
  const [year, month, day] = date.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day, 12);
  const localFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  });
  let instant = target;
  for (let attempt = 0; attempt < 3; attempt++) {
    const values = new Map(localFormatter.formatToParts(new Date(instant)).map(part => [part.type, Number(part.value)]));
    const represented = Date.UTC(values.get("year")!, values.get("month")! - 1, values.get("day"),
      values.get("hour"), values.get("minute"), values.get("second"));
    instant += target - represented;
  }
  const result = new Date(instant).toISOString();
  if (localDateAt(result, timeZone) !== date)
    fail("invalid-local-date", "Local date cannot be represented in the workspace time zone");
  return result;
}

/** Find the first instant of the local date, including dates with a midnight offset change. */
export function localDateStart(date: string, timeZone: string): string {
  let end = Date.parse(localDateNoon(date, timeZone));
  let start = end - 36 * 3_600_000;
  while (end - start > 1) {
    const mid = Math.floor((start + end) / 2);
    if (localDateAt(new Date(mid).toISOString(), timeZone) < date) start = mid;
    else end = mid;
  }
  return new Date(end).toISOString();
}

function stableJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(",")}}`;
  }
  fail("invalid-json", "Metric input must contain finite JSON values");
}

function validAggregate(aggregate: MetricAggregate, measurement: MetricMeasurement): void {
  if (!["latest", "sum", "average", "max", "min", "any", "all"].includes(aggregate))
    fail("invalid-aggregate", "Unknown metric aggregate");
  const booleanAggregate = aggregate === "any" || aggregate === "all";
  if ((booleanAggregate && measurement !== "boolean") ||
      (measurement === "boolean" && !["latest", "any", "all"].includes(aggregate)))
    fail("invalid-aggregate", "Boolean metrics use latest/any/all and numeric metrics use latest/sum/average/max/min");
}

export function validateMetricDefinition(metric: MetricDefinition): void {
  if (!metric || typeof metric !== "object") fail("invalid-definition", "Metric definition is required");
  if (!/^[A-Za-z0-9._-]{1,200}$/.test(metric.metricId)) fail("invalid-id", "Invalid metricId");
  dateFormatter(metric.workspaceTimeZone);
  if (!metric.owner || (metric.owner.kind !== "todo" && metric.owner.kind !== "project") ||
      !/^[A-Za-z0-9._-]{1,200}$/.test(metric.owner.kind === "todo" ? metric.owner.todoId : metric.owner.projectId))
    fail("invalid-owner", "Metric owner must have a stable Todo or Project ID");
  if (typeof metric.name !== "string" || !metric.name.trim()) fail("invalid-name", "Metric name is required");
  if (metric.sourceMode !== undefined && !["manual", "focus", "mixed"].includes(metric.sourceMode))
    fail("invalid-source-mode", "Unknown metric source mode");
  if (metric.sourceMode === "focus" && (metric.measurement !== "duration" || metric.unitCode !== "s"))
    fail("invalid-source-mode", "Focus source mode requires a duration metric in seconds");
  if (!["boolean", "number", "duration"].includes(metric.measurement)) fail("invalid-measurement", "Unknown metric measurement");
  if (metric.measurement === "duration" && metric.unitCode !== "s") fail("invalid-unit", "Duration metrics use canonical seconds");
  if (metric.measurement === "boolean" && metric.unitCode !== null) fail("invalid-unit", "Boolean metrics do not have a unit");
  if (metric.measurement !== "boolean" && (!metric.unitCode || !metric.unitCode.trim())) fail("invalid-unit", "Numeric metrics require a unit code");
  if (metric.valueSemantics === "boolean-state" && metric.measurement !== "boolean") fail("invalid-semantics", "boolean-state requires a boolean metric");
  if (metric.valueSemantics === "quantity-ledger" && metric.measurement !== "number") fail("invalid-semantics", "quantity-ledger requires a number metric");
  if (metric.valueSemantics !== "boolean-state" && metric.measurement === "boolean") fail("invalid-semantics", "Boolean metrics require boolean-state semantics");
  if (!["event-delta", "period-level", "boolean-state", "quantity-ledger"].includes(metric.valueSemantics)) fail("invalid-semantics", "Unknown metric value semantics");
  if (!["milestone", "maintenance", "record-only"].includes(metric.purpose)) fail("invalid-purpose", "Unknown metric purpose");
  if (!Number.isSafeInteger(metric.ruleRevision) || metric.ruleRevision < 1) fail("invalid-revision", "ruleRevision must be a positive integer");
  validDate(metric.validFrom, "validFrom");
  if (metric.validUntil !== null) {
    validDate(metric.validUntil, "validUntil");
    if (metric.validUntil < metric.validFrom) fail("invalid-validity", "validUntil precedes validFrom");
  }
  if (![">", ">=", "=", "<=", "<", "none"].includes(metric.comparator)) fail("invalid-comparator", "Unknown metric comparator");
  const hasExplicitProgressDirection = metric.progressDirection !== undefined && metric.progressDirection !== null;
  if (metric.comparator === "none" && metric.target !== null && !hasExplicitProgressDirection)
    fail("invalid-target", "A target with comparator none requires an explicit normalized-progress direction");
  if (metric.comparator !== "none" && metric.target === null) fail("invalid-target", "A target is required for this comparator");
  if (hasExplicitProgressDirection && metric.target === null) fail("invalid-target", "Normalized progress requires a target");
  if (metric.measurement === "boolean" && metric.comparator !== "=" && metric.comparator !== "none")
    fail("invalid-comparator", "Boolean metrics support equality or record-only evaluation");
  if (metric.target !== null) {
    if (metric.measurement === "boolean" ? typeof metric.target !== "boolean" : typeof metric.target !== "number" || !Number.isFinite(metric.target))
      fail("invalid-target", "Target type must match the metric measurement");
    if (metric.measurement === "duration" && !Number.isSafeInteger(metric.target))
      fail("invalid-target", "Duration targets use integer seconds");
  }
  if (!Number.isFinite(metric.minimumCoverage) || metric.minimumCoverage < 0 || metric.minimumCoverage > 1)
    fail("invalid-coverage", "minimumCoverage must be between 0 and 1");
  if (!Number.isSafeInteger(metric.consecutivePeriods) || metric.consecutivePeriods < 1)
    fail("invalid-period-count", "consecutivePeriods must be a positive integer");
  if (metric.consecutivePeriods > 1 && metric.sampling.kind === "ad-hoc")
    fail("invalid-period-count", "Consecutive evaluation requires a scheduled sampling period");
  if (metric.progressDirection !== undefined && metric.progressDirection !== null &&
      !["higher", "lower"].includes(metric.progressDirection))
    fail("invalid-progress-direction", "Progress direction must be higher or lower");
  if (metric.baseline !== null && !Number.isFinite(metric.baseline)) fail("invalid-baseline", "baseline must be finite");
  if (metric.measurement === "boolean" && metric.baseline !== null) fail("invalid-baseline", "Boolean metrics cannot have a numeric baseline");
  if (hasExplicitProgressDirection) {
    if (metric.measurement === "boolean") fail("invalid-progress-direction", "Boolean metrics cannot use normalized numeric progress");
    if (typeof metric.target !== "number") fail("invalid-progress-direction", "Normalized progress requires a numeric target");
    if (metric.baseline !== null &&
        (metric.progressDirection === "higher" ? metric.baseline >= metric.target : metric.baseline <= metric.target))
      fail("invalid-progress-direction", "Baseline must lie on the opposite side of the target from the progress direction");
  }
  if (metric.measurement === "duration" && metric.baseline !== null && !Number.isSafeInteger(metric.baseline))
    fail("invalid-baseline", "Duration baselines use integer seconds");
  if (metric.emptyAdHocDeltaAsZero &&
      (metric.valueSemantics !== "event-delta" || metric.sampling.kind !== "ad-hoc" || metric.comparator === "none"))
    fail("invalid-empty-window-policy", "Empty ad-hoc zero is only valid for targeted event-delta metrics");
  validAggregate(metric.periodAggregate, metric.measurement);
  validAggregate(metric.weekBucketAggregate, metric.measurement);
  validAggregate(metric.windowAggregate, metric.measurement);
  if (metric.valueSemantics === "event-delta" && metric.periodAggregate !== "sum")
    fail("invalid-aggregate", "event-delta metrics sum events within each sampling period");
  if (metric.valueSemantics === "quantity-ledger" && (metric.sampling.kind !== "ad-hoc" ||
      metric.window.kind !== "all-history" || metric.windowAggregate !== "latest" || metric.periodAggregate !== "latest"))
    fail("invalid-aggregate", "quantity-ledger uses an ad-hoc all-history latest projection");
  if (metric.valueSemantics === "period-level" && metric.periodAggregate === "sum")
    fail("invalid-aggregate", "period-level metrics cannot sum repeated measurements");
  validateSampling(metric.sampling, metric.validFrom);
  if (metric.sampling.kind === "custom" && metric.validUntil !== null && metric.sampling.dates.some(date => date > metric.validUntil!))
    fail("invalid-sampling", "Custom sampling date exceeds metric validity");
  validateWindow(metric.window);
  if (metric.purpose === "record-only" && metric.comparator !== "none")
    fail("invalid-purpose", "record-only metrics must use comparator none");
  const policy = metric.projectPolicy;
  if (metric.ruleRecordedAt !== undefined) validTimestamp(metric.ruleRecordedAt, "ruleRecordedAt");
  if (policy !== undefined && (!policy || policy.version !== 1 || metric.owner.kind !== "project" || metric.workspaceTimeZone !== PROJECT_METRIC_ZONE ||
      (policy.originalStatisticName !== undefined && (typeof policy.originalStatisticName!=='string'||!policy.originalStatisticName.trim()||policy.originalStatisticName.length>80)) ||
      (policy.statistics !== undefined && !validProjectStatistics(policy.statistics)) ||
      !["quantity", "period", "focus"].includes(policy.preset) ||
      !["inherit", "independent"].includes(policy.term) ||
      !["allow", "require-complete"].includes(policy.missing) ||
      !["day", "week"].includes(policy.bucket) ||
      !["active", "archived", "deleted"].includes(policy.state) ||
      (policy.preset === "focus") !== (metric.sourceMode === "focus") ||
      metric.valueSemantics !== (policy.preset === "period" ? "period-level" : "event-delta") ||
      (metric.window.kind === "calendar-weeks" && metric.window.weekStartsOn !== 1) ||
      (metric.sampling.kind === "weekly" && metric.sampling.weekStartsOn !== 1)))
    fail("invalid-project-policy", "Invalid project metric policy");
  stableJson(metric);
}

function validateSampling(schedule: SamplingSchedule, validFrom: string): void {
  if (!schedule || typeof schedule !== "object") fail("invalid-sampling", "Sampling schedule is required");
  if (schedule.kind === "ad-hoc") return;
  if (schedule.kind === "every-n-days") {
    if (!Number.isSafeInteger(schedule.interval) || schedule.interval < 1) fail("invalid-sampling", "Sampling interval must be a positive integer");
    validDate(schedule.anchorDate, "sampling anchorDate");
    return;
  }
  if (schedule.kind === "weekly") {
    if (!Array.isArray(schedule.weekdays) || !schedule.weekdays.length || schedule.weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6) ||
        new Set(schedule.weekdays).size !== schedule.weekdays.length ||
        !Number.isInteger(schedule.weekStartsOn) || schedule.weekStartsOn < 0 || schedule.weekStartsOn > 6 ||
        (schedule.activeWeeks !== null && (!Number.isSafeInteger(schedule.activeWeeks) || schedule.activeWeeks < 1)))
      fail("invalid-sampling", "Weekly schedule has invalid weekdays, week start, or duration");
    return;
  }
  if (schedule.kind === "custom") {
    if (!Array.isArray(schedule.dates)) fail("invalid-sampling", "Custom sampling dates must be an array");
    schedule.dates.forEach(date => validDate(date, "custom sampling date"));
    if (new Set(schedule.dates).size !== schedule.dates.length) fail("invalid-sampling", "Custom sampling dates must be unique");
    if (schedule.dates.some(date => date < validFrom)) fail("invalid-sampling", "Custom sampling date precedes metric validity");
    return;
  }
  fail("invalid-sampling", "Unknown sampling schedule");
}

function validateWindow(window: EvaluationWindow): void {
  if (!window || typeof window !== "object") fail("invalid-window", "Evaluation window is required");
  if (window.kind === "all-history") return;
  if (window.kind === "rolling-days") {
    if (!Number.isSafeInteger(window.days) || window.days < 1) fail("invalid-window", "rolling-days must be positive");
    return;
  }
  if (window.kind === "calendar-weeks") {
    if (!Number.isSafeInteger(window.weeks) || window.weeks < 1 ||
        !Number.isInteger(window.weekStartsOn) || window.weekStartsOn < 0 || window.weekStartsOn > 6)
      fail("invalid-window", "calendar-weeks has invalid count or week start");
    return;
  }
  if (window.kind === "schedule-periods" && Number.isSafeInteger(window.count) && window.count > 0) return;
  fail("invalid-window", "Unknown or invalid evaluation window");
}

function observationPeriodKey(observation: MetricObservation, timeZone: string): string {
  const period = observation.periodKey ?? localDateAt(observation.occurredAt, timeZone);
  validDate(period, "observation periodKey");
  return period;
}

function validateObservation(observation: MetricObservation, metric: MetricDefinition, timeZone: string): void {
  if (!observation || typeof observation !== "object") fail("invalid-observation", "Metric observation is required");
  if (!/^[A-Za-z0-9._-]{1,200}$/.test(observation.observationId) || !/^[A-Za-z0-9._-]{1,200}$/.test(observation.commandId))
    fail("invalid-observation-id", "Observation and command IDs must be stable identifiers");
  if (observation.metricId !== metric.metricId) fail("wrong-metric", "Observation belongs to another metric");
  if (!Number.isSafeInteger(observation.definitionRevision) || observation.definitionRevision < 1 || observation.definitionRevision > metric.ruleRevision)
    fail("invalid-revision", "Observation definition revision is outside the evaluated rule history");
  validTimestamp(observation.occurredAt, "occurredAt");
  validTimestamp(observation.recordedAt, "recordedAt");
  dateFormatter(timeZone);
  const periodKey = observationPeriodKey(observation, timeZone);
  if (!metric.projectPolicy && observation.definitionRevision === metric.ruleRevision && !observation.correctsObservationId &&
      !observation.retractsObservationId &&
      (periodKey < metric.validFrom || (metric.validUntil !== null && periodKey > metric.validUntil)))
    fail("observation-outside-validity", "Observation period is outside metric validity");
  if (!metric.projectPolicy && observation.definitionRevision === metric.ruleRevision && metric.sampling.kind !== "ad-hoc" &&
      !observation.correctsObservationId && !observation.retractsObservationId && !scheduled(periodKey, metric))
    fail("observation-off-schedule", "Observation period is not included in the sampling schedule");
  if (!["manual", "focus", "import"].includes(observation.source)) fail("invalid-source", "Unknown observation source");
  if (observation.value === null) {
    if (!observation.retractsObservationId || observation.correctsObservationId)
      fail("invalid-observation-value", "Only a retraction may omit its value");
    return;
  }
  if (metric.projectPolicy?.preset === "focus" && observation.source === "manual" && !observation.note?.trim())
    fail("missing-focus-note", "人工专注补记需要说明");
  if (metric.projectPolicy && metric.measurement === "duration" && typeof observation.value === "number" && observation.value < 0)
    fail("invalid-duration", "专注时长不能为负值");
  if (observation.retractsObservationId) fail("invalid-retraction", "Retraction events cannot carry a value");
  if (metric.valueSemantics === "quantity-ledger") {
    if (!observation.quantityOperation || !["set-total", "add-delta"].includes(observation.quantityOperation.kind) ||
        !Number.isFinite(observation.quantityOperation.value) || observation.quantityOperation.value < 0 ||
        observation.value !== observation.quantityOperation.value)
      fail("invalid-quantity-operation", "Quantity observations require a non-negative set-total or add-delta operation");
  } else if (observation.quantityOperation !== undefined) {
    fail("invalid-quantity-operation", "Only quantity-ledger observations have an operation kind");
  }
  if (metric.measurement === "boolean") {
    if (typeof observation.value !== "boolean" || observation.unitCode !== null)
      fail("invalid-observation-value", "Boolean observation type or unit is invalid");
  } else if (typeof observation.value !== "number" || !Number.isFinite(observation.value) ||
      observation.unitCode !== metric.unitCode && !(metric.valueSemantics === "quantity-ledger" &&
        observation.definitionRevision < metric.ruleRevision && typeof observation.unitCode === "string" && observation.unitCode.trim().length > 0)) {
    fail("invalid-observation-value", "Numeric observation must be finite and use the current metric unit or a retained historical quantity unit");
  }
  if (metric.measurement === "duration" && typeof observation.value === "number" && !Number.isSafeInteger(observation.value))
    fail("invalid-duration", "Duration observations use integer seconds");
  if (observation.correctsObservationId === observation.observationId || observation.retractsObservationId === observation.observationId)
    fail("invalid-revision-link", "An observation cannot revise itself");
}

// Only immutable flat JSON rows can reuse their exact duplicate-detection
// payload. UI drafts, getters and nested operations are always evaluated anew.
const frozenPayloads = new WeakMap<MetricObservation, string>();
function observationPayload(row: MetricObservation): string {
  const cached = frozenPayloads.get(row);
  if (cached !== undefined) return cached;
  const payload = stableJson(row);
  if (Object.isFrozen(row) && Object.values(Object.getOwnPropertyDescriptors(row)).every(
    d => "value" in d && (d.value === null || typeof d.value !== "object")
  )) frozenPayloads.set(row, payload);
  return payload;
}

function normalizeObservations(
  metric: MetricDefinition,
  observations: readonly MetricObservation[],
  timeZone: string
): MetricObservation[] {
  const byId = new Map<string, MetricObservation>();
  const commandPayloads = new Map<string, string>();
  for (const observation of observations) {
    validateObservation(observation, metric, timeZone);
    const existing = byId.get(observation.observationId);
    if (existing && stableJson(existing) !== stableJson(observation)) fail("duplicate-observation-id", "Observation ID has conflicting content");
    byId.set(observation.observationId, observation);
    const payload = observationPayload(observation);
    const command = commandPayloads.get(observation.commandId);
    if (command && command !== payload) fail("idempotency-conflict", "A command ID was reused with different content");
    commandPayloads.set(observation.commandId, payload);
  }

  const uniqueCommands = new Map<string, MetricObservation>();
  for (const observation of byId.values()) uniqueCommands.set(observation.commandId, observation);
  const uniqueById = new Map([...uniqueCommands.values()].map(observation => [observation.observationId, observation]));
  const successorByTarget = new Map<string, MetricObservation>();
  for (const observation of uniqueById.values()) {
    const targetId = observation.correctsObservationId ?? observation.retractsObservationId;
    if (!targetId) continue;
    const target = uniqueById.get(targetId);
    if (!target || target.metricId !== observation.metricId) fail("invalid-revision-link", "Revision target is missing or belongs to another metric");
    if (observationPeriodKey(target, timeZone) !== observationPeriodKey(observation, timeZone))
      fail("revision-period-mismatch", "Corrections and retractions must keep the original sampling period");
    if (Date.parse(observation.recordedAt) < Date.parse(target.recordedAt))
      fail("revision-order", "A revision cannot be recorded before its target");
    if (observation.definitionRevision < target.definitionRevision)
      fail("revision-order", "A revision cannot use an older definition revision than its target");
    if (successorByTarget.has(targetId)) fail("revision-fork", "An observation cannot have competing corrections or retractions");
    successorByTarget.set(targetId, observation);
  }

  for (const observation of uniqueById.values()) {
    const visited = new Set<string>();
    let current: MetricObservation | undefined = observation;
    while (current) {
      if (visited.has(current.observationId)) fail("revision-cycle", "Observation revision chain contains a cycle");
      visited.add(current.observationId);
      const targetId: string | undefined = current.correctsObservationId ?? current.retractsObservationId;
      current = targetId ? uniqueById.get(targetId) : undefined;
    }
  }

  const superseded = new Set(successorByTarget.keys());
  return [...uniqueById.values()]
    .filter(observation => !superseded.has(observation.observationId) && observation.value !== null)
    .sort((left, right) => observationPeriodKey(left, timeZone).localeCompare(observationPeriodKey(right, timeZone)) ||
      left.observationId.localeCompare(right.observationId));
}

function scheduled(date: string, metric: MetricDefinition): boolean {
  const sampling = metric.sampling;
  if (sampling.kind === "ad-hoc") return false;
  if (sampling.kind === "custom") return sampling.dates.includes(date);
  if (sampling.kind === "every-n-days") {
    const elapsed = utcDay(date) - utcDay(sampling.anchorDate);
    return elapsed >= 0 && elapsed % sampling.interval === 0;
  }
  const start = weekStart(metric.validFrom, sampling.weekStartsOn);
  const index = Math.floor((utcDay(weekStart(date, sampling.weekStartsOn)) - utcDay(start)) / 7);
  return index >= 0 && (sampling.activeWeeks === null || index < sampling.activeWeeks) && sampling.weekdays.includes(weekday(date));
}

export function projectMetricSampleDue(metric: MetricDefinition, date: string): boolean {
  return date >= metric.validFrom && (metric.validUntil === null || date <= metric.validUntil) && scheduled(date, metric);
}

function windowStart(metric: MetricDefinition, asOf: string, includeAsOf = false): string {
  const window = metric.window;
  if (window.kind === "all-history") return metric.validFrom;
  if (window.kind === "rolling-days")
    return window.days > utcDay(asOf) - utcDay(metric.validFrom) ? metric.validFrom : addDays(asOf, 1 - window.days);
  if (window.kind === "calendar-weeks") {
    const start = utcDay(weekStart(asOf, window.weekStartsOn)) - (window.excludeCurrent ? 7 : 0);
    return dateFromUtcDay(Math.max(utcDay(metric.validFrom), start - 7 * (window.weeks - 1)));
  }
  const due: string[] = [];
  const end = utcDay(asOf) + (includeAsOf ? 1 : 0);
  for (let day = utcDay(metric.validFrom); day < end; day++) {
    const date = dateFromUtcDay(day);
    if (scheduled(date, metric)) due.push(date);
  }
  return due.slice(-window.count)[0] ?? asOf;
}

function windowIncludes(metric: MetricDefinition, date: string, asOf: string, includeAsOf: boolean): boolean {
  if (metric.window.kind === "calendar-weeks" && metric.window.excludeCurrent)
    return date < weekStart(asOf, metric.window.weekStartsOn);
  return date < asOf || (date === asOf && (includeAsOf || metric.window.kind !== "schedule-periods"));
}

function expectedPeriods(metric: MetricDefinition, start: string, asOf: string, includeAsOf = false, limitToWindow = true): string[] {
  if (metric.sampling.kind === "ad-hoc") return [];
  const dates: string[] = [];
  const end = utcDay(asOf) + (includeAsOf ? 1 : 0);
  for (let day = utcDay(start); day < end; day++) {
    const date = dateFromUtcDay(day);
    if ((!limitToWindow || windowIncludes(metric, date, asOf, true)) && date >= metric.validFrom && (metric.validUntil === null || date <= metric.validUntil) && scheduled(date, metric)) dates.push(date);
  }
  if (limitToWindow && metric.window.kind === "schedule-periods") return dates.slice(-metric.window.count);
  return dates;
}

interface ExactNumber {
  numerator: bigint;
  denominator: bigint;
}

type CalculationValue = ExactNumber | boolean;
type CalculatedPeriod = Omit<MetricPeriodValue, "value"> & { value: CalculationValue };

function exactNumber(value: number): ExactNumber {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return scale >= 0
    ? { numerator: digits, denominator: 10n ** BigInt(scale) }
    : { numerator: digits * 10n ** BigInt(-scale), denominator: 1n };
}

function compareNumbers(left: ExactNumber, right: ExactNumber): bigint {
  return left.numerator * right.denominator - right.numerator * left.denominator;
}

function addNumbers(left: ExactNumber, right: ExactNumber): ExactNumber {
  const denominator = left.denominator * right.denominator;
  const numerator = left.numerator * right.denominator + right.numerator * left.denominator;
  let dividend = denominator;
  let divisor = numerator < 0n ? -numerator : numerator;
  while (divisor) [dividend, divisor] = [divisor, dividend % divisor];
  return { numerator: numerator / dividend, denominator: denominator / dividend };
}

function displayValue(value: CalculationValue | null): MetricValue | null {
  if (value === null || typeof value === "boolean") return value;
  if (value.numerator === 0n) return 0;
  const magnitude = value.numerator < 0n ? -value.numerator : value.numerator;
  // Generate enough decimal digits for display without converting either operand to Number first.
  const scale = 20 + value.denominator.toString().length - magnitude.toString().length;
  const digits = scale >= 0
    ? magnitude * 10n ** BigInt(scale) / value.denominator
    : magnitude / (value.denominator * 10n ** BigInt(-scale));
  const rounded = Number(`${value.numerator < 0n ? "-" : ""}${digits}e${-scale}`);
  if (!Number.isFinite(rounded)) fail("numeric-overflow", "Metric value exceeds the supported numeric range");
  return rounded;
}

function aggregate(values: readonly CalculationValue[], operation: MetricAggregate): CalculationValue | null {
  if (!values.length) return null;
  if (operation === "latest") return values.at(-1)!;
  if (operation === "any") return values.some(value => value === true);
  if (operation === "all") return values.every(value => value === true);
  const numbers = values.map(value => {
    if (typeof value === "boolean") fail("invalid-aggregate-value", `${operation} requires numeric values`);
    return value;
  });
  if (operation === "max" || operation === "min") {
    return numbers.reduce((best, value) =>
      (operation === "max" ? compareNumbers(value, best) > 0n : compareNumbers(value, best) < 0n) ? value : best);
  }
  const sum = numbers.reduce(addNumbers);
  return operation === "sum" ? sum : { ...sum, denominator: sum.denominator * BigInt(numbers.length) };
}

function aggregateByPeriod(
  metric: MetricDefinition,
  observations: readonly MetricObservation[],
  timeZone: string
): CalculatedPeriod[] {
  const grouped = new Map<string, MetricObservation[]>();
  for (const observation of observations) {
    const periodKey = observationPeriodKey(observation, timeZone);
    if (!grouped.has(periodKey)) grouped.set(periodKey, []);
    grouped.get(periodKey)!.push(observation);
  }
  let quantityBalance = exactNumber(0);
  return [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([periodKey, periodObservations]) => {
    const ordered = [...periodObservations].sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt) ||
      Date.parse(left.recordedAt) - Date.parse(right.recordedAt) || left.observationId.localeCompare(right.observationId));
    const values = ordered.map(({ value }) => typeof value === "number" ? exactNumber(value) : value!);
    const operation = metric.valueSemantics === "event-delta" ? "sum" : metric.periodAggregate;
    let value: CalculationValue | null;
    if (metric.valueSemantics === "quantity-ledger") {
      for (const observation of ordered) {
        const entry = observation.quantityOperation!;
        quantityBalance = entry.kind === "set-total" ? exactNumber(entry.value) : addNumbers(quantityBalance, exactNumber(entry.value));
      }
      value = quantityBalance;
    } else value = aggregate(values, operation);
    if (value === null) fail("empty-period", "An observed sampling period produced no value");
    return { periodKey, value, observationCount: values.length };
  });
}

function compare(value: CalculationValue, metric: MetricDefinition): boolean | null {
  if (metric.progressDirection !== undefined && metric.progressDirection !== null) {
    const direction = metricProgressDirection(metric);
    if (direction === null || typeof value === "boolean" || typeof metric.target !== "number") return null;
    const difference = compareNumbers(value, exactNumber(metric.target));
    return direction === "increase" ? difference >= 0n : difference <= 0n;
  }
  if (metric.comparator === "none") return null;
  if (typeof value === "boolean") return value === metric.target;
  if (typeof metric.target !== "number") fail("comparison-type", "A numeric target is required");
  const difference = compareNumbers(value, exactNumber(metric.target));
  if (metric.comparator === ">") return difference > 0n;
  if (metric.comparator === ">=") return difference >= 0n;
  if (metric.comparator === "=") return difference === 0n;
  if (metric.comparator === "<=") return difference <= 0n;
  return difference < 0n;
}

export function metricProgressDirection(metric: MetricDefinition): "increase" | "decrease" | null {
  const { baseline, comparator, target } = metric;
  if (metric.measurement === "boolean" || baseline === null || typeof target !== "number") return null;
  if (metric.progressDirection === "higher") return baseline < target ? "increase" : null;
  if (metric.progressDirection === "lower") return baseline > target ? "decrease" : null;
  if (metric.progressDirection === null) return null;
  if ((comparator === ">" || comparator === ">=") && baseline < target) return "increase";
  if ((comparator === "<" || comparator === "<=") && baseline > target) return "decrease";
  return null;
}

function progressPercent(value: CalculationValue | null, metric: MetricDefinition): number | null {
  const direction = metricProgressDirection(metric);
  if (direction === null || value === null || typeof value === "boolean") return null;
  const target = exactNumber(metric.target as number);
  const baseline = exactNumber(metric.baseline!);
  const increasing = direction === "increase";
  const baselineGap = increasing ? compareNumbers(target, baseline) : compareNumbers(baseline, target);
  const remainingGap = increasing ? compareNumbers(target, value) : compareNumbers(value, target);
  if (remainingGap < 0n) return 100;
  if (remainingGap === 0n) return !metric.progressDirection && (metric.comparator === ">" || metric.comparator === "<") ? 99.9 : 100;
  const total = baselineGap * value.denominator;
  const remaining = remainingGap * baseline.denominator;
  if (remaining >= total) return 0;
  return displayValue({ numerator: 100n * (total - remaining), denominator: total }) as number;
}

function aggregateWindow(periods: readonly CalculatedPeriod[], metric: MetricDefinition, asOf: string, includeAsOf = false): CalculationValue | null {
  const start = windowStart(metric, asOf, includeAsOf);
  const selected = periods.filter(period => period.periodKey >= start && period.periodKey <= asOf &&
    windowIncludes(metric, period.periodKey, asOf, includeAsOf) && period.value !== null);
  let values: CalculationValue[];
  if (metric.projectPolicy ? metric.projectPolicy.bucket === "week" : metric.window.kind === "calendar-weeks") {
    const weeks = new Map<string, CalculationValue[]>();
    for (const period of selected) {
      const key = weekStart(period.periodKey, metric.projectPolicy ? 1 : metric.window.kind === "calendar-weeks" ? metric.window.weekStartsOn : 1);
      if (!weeks.has(key)) weeks.set(key, []);
      weeks.get(key)!.push(period.value);
    }
    values = [...weeks.entries()].sort(([left], [right]) => left.localeCompare(right))
      .map(([, weekValues]) => aggregate(weekValues, metric.weekBucketAggregate))
      .filter((value): value is CalculationValue => value !== null);
  } else {
    values = selected.map(period => period.value);
  }
  if (!values.length && metric.valueSemantics === "event-delta" && metric.sampling.kind === "ad-hoc" && metric.emptyAdHocDeltaAsZero)
    return exactNumber(0);
  return aggregate(values, metric.windowAggregate);
}

function reason(status: MetricEvaluationStatus): MetricEvaluationReason {
  if (status === "not-started") return "no-observations";
  if (status === "no-target") return "target-required";
  if (status === "insufficient-data") return "coverage-below-minimum";
  if (status === "in-progress") return "insufficient-consecutive-history";
  if (status === "expired") return "after-validity";
  if (status === "recorded") return "recorded-without-target";
  return status === "met" ? "target-met" : "target-not-met";
}

export function evaluateMetric(
  metric: MetricDefinition,
  observations: readonly MetricObservation[],
  options: { asOf: string; timeZone: string; knownAt?: string; trend?: boolean; includeDailyHistory?: boolean }
): MetricEvaluation {
  validateMetricDefinition(metric);
  if (!Array.isArray(observations)) fail("invalid-observations", "Metric observations must be an array");
  if (!options || typeof options !== "object" || typeof options.asOf !== "string" || typeof options.timeZone !== "string")
    fail("invalid-evaluation-options", "Evaluation requires asOf and IANA timeZone");
  validDate(options.asOf, "asOf");
  dateFormatter(options.timeZone);
  if (options.timeZone !== metric.workspaceTimeZone)
    fail("workspace-time-zone-mismatch", "Metric evaluation must use its fixed Workspace time zone");
  const knownAt = options.knownAt;
  if (knownAt !== undefined) validTimestamp(knownAt, "knownAt");
  const normalized = normalizeObservations(metric, knownAt === undefined ? observations :
    observations.filter((observation: MetricObservation) => {
      validTimestamp(observation?.recordedAt, "recordedAt");
      return Date.parse(observation.recordedAt) <= Date.parse(knownAt);
    }), options.timeZone);
  const end = metric.validUntil !== null && options.asOf > metric.validUntil ? metric.validUntil : options.asOf;
  const expired = metric.validUntil !== null && options.asOf > metric.validUntil;
  const start = windowStart(metric, end, expired);
  const throughEnd = normalized.filter(observation => {
    const date = observationPeriodKey(observation, options.timeZone);
    return date >= metric.validFrom && date <= end;
  });
  const metricObservations = metric.valueSemantics === "quantity-ledger"
    ? normalized.filter(observation => observationPeriodKey(observation, options.timeZone) <= end)
    : throughEnd;
  const allObservedPeriods = aggregateByPeriod(metric, metricObservations, options.timeZone);
  const allObservedByDate = new Map(allObservedPeriods.map(period => [period.periodKey, period]));
  const observedPeriods = allObservedPeriods.filter(period => period.periodKey >= start &&
    windowIncludes(metric, period.periodKey, end, expired));
  const observedByDate = new Map(observedPeriods.map(period => [period.periodKey, period]));
  const expected = expectedPeriods(metric, start, end, expired);
  const periodDates = [...new Set([...observedByDate.keys(), ...expected])].sort();
  const periods: MetricPeriodValue[] = periodDates.map(periodKey => {
    const observed = observedByDate.get(periodKey);
    return { periodKey, value: displayValue(observed?.value ?? null), observationCount: observed?.observationCount ?? 0 };
  });
  // Plans can need the full daily input without recomputing the source trend for every date.
  const dailyHistory: MetricPeriodValue[] | undefined = options.trend || options.includeDailyHistory ? [...new Set([
    ...expectedPeriods(metric, metric.validFrom, end, true, false),
    ...[...allObservedByDate.keys()].filter(periodKey =>
      metric.valueSemantics === "quantity-ledger" || periodKey >= metric.validFrom),
  ])].sort().map(periodKey => {
    const observed = allObservedByDate.get(periodKey);
    return { periodKey, value: displayValue(observed?.value ?? null), observationCount: observed?.observationCount ?? 0 };
  }) : undefined;
  const sampled = expected.filter(date => allObservedByDate.has(date)).length;
  const coverage = expected.length ? { sampled, expected: expected.length, ratio: sampled / expected.length } : null;
  const calculated = aggregateWindow(allObservedPeriods, metric, end, expired);
  const value = displayValue(calculated);
  const met = calculated === null ? null : compare(calculated, metric);
  const hasTarget = metric.comparator !== "none" || (metric.progressDirection !== undefined && metric.progressDirection !== null);
  const beforeValidity = options.asOf < metric.validFrom;
  const valueState: MetricValueState = value === null
    ? beforeValidity || expired || (expected.length === 0 && metric.sampling.kind !== "ad-hoc") ? "not-applicable" : "missing"
    : typeof value === "number" && value === 0 ? "zero" : "value";
  const minimumCoverage = metric.projectPolicy?.missing === "require-complete" ? 1 : metric.minimumCoverage;
  const enoughCoverage = coverage === null || coverage.ratio >= minimumCoverage;
  const recentDue = metric.consecutivePeriods > 1
    ? expectedPeriods(metric, metric.validFrom, end, expired, false).slice(-metric.consecutivePeriods)
    : [];
  let satisfiedConsecutivePeriods = 0;
  let consecutiveCoverageComplete = true;
  for (const date of [...recentDue].reverse()) {
    if (!allObservedByDate.has(date)) {
      consecutiveCoverageComplete = false;
      break;
    }
    const periodStart = windowStart(metric, date, true);
    const windowExpected = expectedPeriods(metric, periodStart, date, true);
    const windowSampled = windowExpected.filter(periodDate => allObservedByDate.has(periodDate)).length;
    if (windowExpected.length && windowSampled / windowExpected.length < minimumCoverage) {
      consecutiveCoverageComplete = false;
      break;
    }
    const currentWindowValue = aggregateWindow(allObservedPeriods, metric, date, true);
    if (currentWindowValue === null || compare(currentWindowValue, metric) !== true) break;
    satisfiedConsecutivePeriods++;
  }
  let status: MetricEvaluationStatus;
  if (beforeValidity) status = "not-started";
  else if (hasTarget && metric.target === null) status = "no-target";
  else if ((coverage !== null && !enoughCoverage) || !consecutiveCoverageComplete) status = "insufficient-data";
  else if (hasTarget && metric.consecutivePeriods > 1) {
    status = recentDue.length < metric.consecutivePeriods ? "in-progress" :
      satisfiedConsecutivePeriods >= metric.consecutivePeriods ? "met" : "not-met";
  }
  else if (value === null) status = expected.length ? "insufficient-data" : throughEnd.length ? "in-progress" : "not-started";
  else if (!hasTarget) status = "recorded";
  else status = met ? "met" : "not-met";
  return {
    metricId: metric.metricId,
    ruleRevision: metric.ruleRevision,
    asOf: options.asOf,
    status: expired ? "expired" : status,
    reason: beforeValidity ? "before-validity" : expired ? "after-validity" :
      status === "in-progress" && value === null && metric.consecutivePeriods === 1 ? "no-observations" : reason(status),
    value,
    valueState,
    target: metric.target,
    satisfied: !hasTarget || !["met", "not-met"].includes(status)
      ? null
      : status === "met",
    progressPercent: progressPercent(calculated, metric),
    coverage,
    requiredConsecutivePeriods: metric.consecutivePeriods,
    satisfiedConsecutivePeriods,
    periods,
    ...(dailyHistory ? { dailyHistory } : {}),
    ...(options.trend ? { trend: periods.map(period => ({ ...period,
      value: period.value === null ? null : displayValue(aggregateWindow(allObservedPeriods, metric, period.periodKey, true)),
    })) } : {}),
    effectiveObservationIds: throughEnd.filter(observation => {
      const period = observationPeriodKey(observation, options.timeZone);
      return period >= start && windowIncludes(metric, period, end, expired);
    }).map(observation => observation.observationId)
  };
}
