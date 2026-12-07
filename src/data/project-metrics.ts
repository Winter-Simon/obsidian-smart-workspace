import { propertyText } from "../utils/property-text";
import { createIdSuffix } from "../utils/stable-id";
import { addDateOnlyDays, dateOnlyOrdinal, startOfDateOnlyWeek, todayDateOnly } from "../utils/date";
import { findHeadingSection, parseSemanticHeading } from "../utils/markdown";
import { formatMetricTarget, formatMetricValue } from "./project-metric-presentation";

export type NumericMetricDataKind = "current" | "record";
export type NumericMetricAggregate = "latest" | "average" | "sum" | "max" | "min";
export type NumericMetricComparator = ">=" | "<=" | "between";
export type NumericMetricSampleFrequency = "daily" | "weekly" | "manual";
export type NumericMetricWindow =
  | { kind: "all-history" }
  | { kind: "rolling-days"; days: number }
  | { kind: "natural-week" };

export interface NumericMetricDefinition {
  id: string;
  name: string;
  dataKind: NumericMetricDataKind;
  unit: string;
  /** Opt-in, derived from explicitly linked archived Focus sessions. */
  focusAutoTrack?: boolean;
  required: boolean;
  current: number | null;
  aggregate: NumericMetricAggregate;
  window: NumericMetricWindow;
  comparator: NumericMetricComparator;
  target: number | null;
  targetMax: number | null;
  sustain: number;
  sampleFrequency: NumericMetricSampleFrequency;
  legacy: boolean;
  /** Fixed project-start baseline; cumulative all-history sums also use it as their current-value origin. */
  baseline: number | null;
  /** Relative weight inside the metric block. Optional metrics default to zero. */
  weight: number;
  needsBaselineConfirmation: boolean;
  baselineCoverage?: { coveredDays: number; requiredDays: number } | null;
  baselineProvisional?: boolean;
}

export interface NumericMetricRecord {
  metricId: string;
  date: string;
  value: number;
  note: string;
  line: number;
}

export interface NumericMetricEvaluation {
  metric: NumericMetricDefinition;
  value: number | null;
  satisfied: boolean;
  requiredPeriods: number;
  satisfiedPeriods: number;
  sampleDue: boolean;
  sampleRecorded: boolean;
  summary: string;
  records: NumericMetricRecord[];
  coverage: { coveredDays: number; requiredDays: number } | null;
  coverageComplete: boolean;
  strictSatisfied: boolean;
  rawProgress: number | null;
  contribution: number | null;
}

export type MetricSeriesRange = 7 | 30 | 90 | "all";
export interface MetricTimeSeriesPoint { date: string; value: number; note?: string; }
export interface MetricTimeSeries {
  raw: MetricTimeSeriesPoint[];
  judged: MetricTimeSeriesPoint[];
  judgedEqualsRaw: boolean;
  target: { kind: "line"; value: number } | { kind: "band"; min: number; max: number } | { kind: "none" };
  latestRawValue: number | null;
  currentJudgedValue: number | null;
  change: number | null;
  sampleCount: number;
  fromDate: string | null;
  toDate: string;
}

export interface LegacyMetricInput {
  label: string;
  current: number | null;
  target: number | null;
  unit: string;
}

const METRIC_MARKER = /<!--\s*sws:metric:([A-Za-z0-9._-]+)\s*-->/;
const RECORD_ROW = /^\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*(-?\d+(?:\.\d+)?)\s*\|\s*(.*?)\s*\|\s*$/;

export function createMetricStableId(randomUuid?: () => string): string {
  const uuid = createIdSuffix(randomUuid);
  return `metric-${uuid.toLocaleLowerCase()}`;
}

export function parseProjectMetricDefinitions(
  frontmatter: Record<string, unknown>,
  legacy?: { input: LegacyMetricInput; output: LegacyMetricInput }
): NumericMetricDefinition[] {
  const source = frontmatter["项目指标"] ?? frontmatter.projectMetrics;
  if (Array.isArray(source)) {
    return source
      .map((value, index) => parseMetricDefinition(value, index))
      .filter((metric): metric is NumericMetricDefinition => Boolean(metric));
  }
  if (!legacy) return [];
  return (["input", "output"] as const)
    .map((kind) => legacyMetricDefinition(kind, legacy[kind]))
    .filter((metric): metric is NumericMetricDefinition => Boolean(metric));
}

export function serializeProjectMetricDefinitions(metrics: NumericMetricDefinition[]): Record<string, unknown>[] {
  return metrics.map((metric) => {
    const result: Record<string, unknown> = {
      id: metric.id,
      "名称": metric.name,
      "数据方式": metric.dataKind,
      "单位": metric.unit,
      "必需": metric.required,
      "比较": metric.comparator,
      "目标": metric.target
    };
    if (metric.focusAutoTrack) result["Focus自动累计"] = true;
    if (metric.comparator === "between") result["目标上限"] = metric.targetMax;
    if (metric.dataKind === "current") result["当前值"] = metric.current;
    else {
      result["统计"] = metric.aggregate;
      result["窗口"] = serializeMetricWindow(metric.window);
      result["连续周期"] = metric.sustain;
      result["采样"] = metric.sampleFrequency;
    }
    result.baseline = metric.baseline;
    result.weight = metric.weight;
    if (metric.needsBaselineConfirmation) result.needsBaselineConfirmation = true;
    return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== null && value !== ""));
  });
}

export function parseProjectMetricRecords(content: string): NumericMetricRecord[] {
  const section = findHeadingSection(content, "## 指标记录");
  if (!section) return [];
  const lines = content.split(/\r?\n/);
  const result: NumericMetricRecord[] = [];
  let metricId = "";
  for (let index = section.startLine + 1; index < section.endLine; index++) {
    const heading = parseSemanticHeading(lines[index]);
    if (heading && heading.level > parseSemanticHeading(lines[section.startLine])!.level) {
      metricId = METRIC_MARKER.exec(lines[index])?.[1] ?? "";
      continue;
    }
    const row = RECORD_ROW.exec(lines[index]);
    if (!metricId || !row || !Number.isFinite(dateOnlyOrdinal(row[1]))) continue;
    const value = Number(row[2]);
    if (!Number.isFinite(value)) continue;
    result.push({ metricId, date: row[1], value, note: unescapeTableCell(row[3]), line: index });
  }
  return result.sort((left, right) => left.date.localeCompare(right.date) || left.line - right.line);
}

export function upsertProjectMetricRecord(
  content: string,
  metric: Pick<NumericMetricDefinition, "id" | "name">,
  date: string,
  value: number,
  note = ""
): string {
  if (!Number.isFinite(dateOnlyOrdinal(date))) throw new Error("指标记录日期无效");
  if (!Number.isFinite(value)) throw new Error("指标记录数值无效");
  let next = ensureMetricRecordSection(content);
  const lines = next.split(/\r?\n/);
  const section = findHeadingSection(next, "## 指标记录")!;
  let headingLine = -1;
  let blockEnd = section.endLine;
  for (let index = section.startLine + 1; index < section.endLine; index++) {
    if (METRIC_MARKER.exec(lines[index])?.[1] !== metric.id) continue;
    headingLine = index;
    blockEnd = section.endLine;
    const level = parseSemanticHeading(lines[index])?.level ?? 3;
    for (let cursor = index + 1; cursor < section.endLine; cursor++) {
      const heading = parseSemanticHeading(lines[cursor]);
      if (heading && heading.level <= level) { blockEnd = cursor; break; }
    }
    break;
  }
  const row = `| ${date} | ${formatMetricNumber(value)} | ${escapeTableCell(note)} |`;
  if (headingLine < 0) {
    const block = [`### ${metric.name} <!-- sws:metric:${metric.id} -->`, "", "| 日期 | 数值 | 备注 |", "| --- | ---: | --- |", row, ""];
    lines.splice(section.endLine, 0, ...block);
    return lines.join("\n");
  }
  const existing = lines.findIndex((line, index) => index > headingLine && index < blockEnd && RECORD_ROW.exec(line)?.[1] === date);
  if (existing >= 0) lines[existing] = row;
  else lines.splice(blockEnd, 0, row);
  return lines.join("\n");
}

export function evaluateNumericMetric(
  metric: NumericMetricDefinition,
  records: NumericMetricRecord[],
  asOf = todayDateOnly()
): NumericMetricEvaluation {
  const owned = records.filter((record) => record.metricId === metric.id && record.date <= asOf);
  const sampleRecorded = sampleExistsForCurrentPeriod(metric, owned, asOf);
  const sampleDue = metric.dataKind === "record" && metric.sampleFrequency !== "manual" && !sampleRecorded;
  if (metric.dataKind === "current") {
    const value = metric.current;
    const conditionSatisfied = metricConditionSatisfied(metric, value);
    const rawProgress = metricRawProgress(metric, value);
    return {
      metric, value, satisfied: conditionSatisfied, strictSatisfied: conditionSatisfied,
      requiredPeriods: 1, satisfiedPeriods: conditionSatisfied ? 1 : 0,
      sampleDue: false, sampleRecorded: false, summary: metricSummary(metric, value, conditionSatisfied ? 1 : 0), records: owned,
      coverage: null, coverageComplete: true, rawProgress,
      contribution: rawProgress === null ? null : clampMetricContribution(rawProgress)
    };
  }
  const { value: currentValue, satisfiedPeriods, requiredPeriods } = evaluateRecordMetricAt(metric, owned, asOf);
  const coverage = metricCoverage(metric, owned, asOf);
  const coverageComplete = coverage === null || coverage.coveredDays >= coverage.requiredDays;
  const conditionSatisfied = satisfiedPeriods >= requiredPeriods;
  const strictSatisfied = conditionSatisfied && coverageComplete;
  const rawProgress = metricRawProgress(metric, currentValue);
  return {
    metric, value: currentValue, satisfied: strictSatisfied, strictSatisfied,
    requiredPeriods, satisfiedPeriods, sampleDue, sampleRecorded,
    summary: metricSummary(metric, currentValue, satisfiedPeriods), records: owned,
    coverage, coverageComplete, rawProgress,
    contribution: rawProgress === null ? null : clampMetricContribution(rawProgress)
  };
}

/**
 * Progress is measured by normalized distance to the comparator's target set.
 * This keeps >=, <= and between symmetric and avoids inferring direction from
 * the sign of (target - baseline). If the baseline already belongs to the
 * target set, the metric is a maintenance metric: satisfied = 100, failed = 0.
 * Raw values remain unclamped so callers can still inspect regressions.
 */
export function metricRawProgress(
  metric: Pick<NumericMetricDefinition, "baseline" | "target" | "targetMax" | "comparator">,
  current: number | null
): number | null {
  if (current == null || metric.baseline == null) return null;
  const baselineDistance = metricTargetDistance(metric, metric.baseline);
  const currentDistance = metricTargetDistance(metric, current);
  if (baselineDistance === null || currentDistance === null) return null;
  if (baselineDistance === 0) return currentDistance === 0 ? 100 : 0;
  return (1 - currentDistance / baselineDistance) * 100;
}

/** Distance from a value to the metric's accepted target set. */
export function metricTargetDistance(
  metric: Pick<NumericMetricDefinition, "target" | "targetMax" | "comparator">,
  value: number | null
): number | null {
  if (value == null || metric.target == null) return null;
  if (metric.comparator === ">=") return Math.max(0, metric.target - value);
  if (metric.comparator === "<=") return Math.max(0, value - metric.target);
  if (metric.targetMax == null) return null;
  const lower = Math.min(metric.target, metric.targetMax);
  const upper = Math.max(metric.target, metric.targetMax);
  if (value < lower) return lower - value;
  if (value > upper) return value - upper;
  return 0;
}

export function metricIsMaintenance(
  metric: Pick<NumericMetricDefinition, "baseline" | "target" | "targetMax" | "comparator">
): boolean {
  if (metric.baseline == null) return false;
  return metricTargetDistance(metric, metric.baseline) === 0;
}

export function clampMetricContribution(rawProgress: number): number {
  return Math.max(0, Math.min(100, rawProgress));
}

export function effectiveMetricTarget(
  metric: Pick<NumericMetricDefinition, "baseline" | "target" | "targetMax" | "comparator">
): number | null {
  if (metric.baseline === null || metric.target === null) return null;
  if (metric.comparator !== "between") return metric.target;
  if (metric.targetMax === null) return null;
  const lower = Math.min(metric.target, metric.targetMax);
  const upper = Math.max(metric.target, metric.targetMax);
  if (metric.baseline >= lower && metric.baseline <= upper) return metric.baseline;
  return metric.baseline < lower ? lower : upper;
}

/** Rolling coverage counts distinct natural dates with a record; missing is never zero. */
export function metricCoverage(
  metric: Pick<NumericMetricDefinition, "window" | "id">,
  records: NumericMetricRecord[],
  asOf = todayDateOnly()
): { coveredDays: number; requiredDays: number } | null {
  if (metric.window.kind !== "rolling-days") return null;
  const requiredDays = Math.max(1, Math.trunc(metric.window.days));
  const dates = new Set(recordsForWindow(metric.window, records.filter((record) => record.metricId === metric.id), asOf).map((record) => record.date));
  return { coveredDays: dates.size, requiredDays };
}

/** Canonical read-only series used by completion evaluation and every project chart. */
export function buildMetricTimeSeries(
  metric: NumericMetricDefinition,
  records: NumericMetricRecord[],
  range: MetricSeriesRange = 30,
  asOf = todayDateOnly()
): MetricTimeSeries {
  const fromDate = range === "all" ? null : addDateOnlyDays(asOf, -range + 1);
  const raw = records
    .filter((record) => record.metricId === metric.id && record.date <= asOf && (!fromDate || record.date >= fromDate))
    .sort((left, right) => left.date.localeCompare(right.date) || left.line - right.line)
    .map((record) => ({ date: record.date, value: record.value, note: record.note }));
  const allOwned = records.filter((record) => record.metricId === metric.id && record.date <= asOf);
  const judgedEqualsRaw = metric.aggregate === "latest";
  const judged = judgedEqualsRaw ? [] : raw.map((point) => ({
    date: point.date,
    value: evaluateRecordMetricAt(metric, allOwned, point.date).value
  })).filter((point): point is MetricTimeSeriesPoint => point.value !== null);
  const target = metric.target === null
    ? { kind: "none" } as const
    : metric.comparator === "between" && metric.targetMax !== null
      ? { kind: "band", min: Math.min(metric.target, metric.targetMax), max: Math.max(metric.target, metric.targetMax) } as const
      : { kind: "line", value: metric.target } as const;
  const latestRawValue = raw.at(-1)?.value ?? null;
  const currentJudgedValue = evaluateRecordMetricAt(metric, allOwned, asOf).value;
  return {
    raw,
    judged,
    judgedEqualsRaw,
    target,
    latestRawValue,
    currentJudgedValue,
    change: raw.length >= 2 ? raw.at(-1)!.value - raw[0].value : null,
    sampleCount: raw.length,
    fromDate,
    toDate: asOf
  };
}

function evaluateRecordMetricAt(metric: NumericMetricDefinition, owned: NumericMetricRecord[], asOf: string): { value: number | null; satisfiedPeriods: number; requiredPeriods: number } {
  const requiredPeriods = Math.max(1, Math.trunc(metric.sustain || 1));
  let satisfiedPeriods = 0;
  let anchor = asOf;
  let currentValue: number | null = null;
  for (let period = 0; period < requiredPeriods; period++) {
    const windowRecords = recordsForWindow(metric.window, owned, anchor);
    const aggregate = aggregateMetricRecords(metric.aggregate, windowRecords);
    // Sum metrics with an explicit baseline are cumulative: baseline is the
    // starting state even before the first delta record. Other aggregates
    // intentionally keep missing data as unknown (null).
    const value = metric.aggregate === "sum" && metric.window.kind === "all-history" && metric.baseline !== null
      ? metric.baseline + (aggregate ?? 0)
      : aggregate;
    if (period === 0) currentValue = value;
    if (!metricConditionSatisfied(metric, value)) break;
    satisfiedPeriods++;
    const previous = previousMetricPeriodAnchor(metric.window, anchor);
    if (!previous) break;
    anchor = previous;
  }
  return { value: currentValue, satisfiedPeriods, requiredPeriods };
}

export function evaluateProjectMetrics(
  metrics: NumericMetricDefinition[],
  records: NumericMetricRecord[],
  asOf = todayDateOnly()
): NumericMetricEvaluation[] {
  return metrics.map((metric) => evaluateNumericMetric(metric, records, asOf));
}

export function requiredProjectMetricsSatisfied(evaluations: NumericMetricEvaluation[]): boolean {
  return evaluations.filter((item) => item.metric.required).every((item) => item.strictSatisfied);
}

export function currentMetricPercent(metric: NumericMetricDefinition): number | null {
  if (metric.dataKind !== "current" || metric.current === null || metric.target === null || metric.comparator !== ">=" || metric.target <= 0) return null;
  return Math.max(0, Math.min(100, metric.current / metric.target * 100));
}

export function metricDailyDelta(metric: NumericMetricDefinition, remainingDays: number): number | null {
  if (metric.dataKind !== "current" || metric.current === null || metric.target === null || remainingDays <= 0) return null;
  if (metric.comparator === ">=") return metric.target > metric.current ? (metric.target - metric.current) / remainingDays : null;
  if (metric.comparator === "<=") return metric.current > metric.target ? (metric.current - metric.target) / remainingDays : null;
  return null;
}

/** Apply only the quantity change that has not already been committed to the metric. */
export function metricCurrentAfterQuantityCommit(
  current: number,
  comparator: NumericMetricComparator,
  previousCommitted: number,
  nextQuantity: number
): number {
  const delta = nextQuantity - previousCommitted;
  return current + (comparator === "<=" ? -delta : delta);
}

export function metricConditionSatisfied(metric: NumericMetricDefinition, value: number | null): boolean {
  if (value === null || metric.target === null) return false;
  if (metric.comparator === ">=") return value >= metric.target;
  if (metric.comparator === "<=") return value <= metric.target;
  return metric.targetMax !== null && value >= Math.min(metric.target, metric.targetMax) && value <= Math.max(metric.target, metric.targetMax);
}

export function recordsForWindow(window: NumericMetricWindow, records: NumericMetricRecord[], asOf: string): NumericMetricRecord[] {
  if (window.kind === "all-history") return records.filter((record) => record.date <= asOf);
  if (window.kind === "natural-week") {
    const start = startOfDateOnlyWeek(asOf);
    return start ? records.filter((record) => record.date >= start && record.date <= asOf) : [];
  }
  const start = addDateOnlyDays(asOf, -Math.max(1, window.days) + 1);
  return start ? records.filter((record) => record.date >= start && record.date <= asOf) : [];
}

export function aggregateMetricRecords(aggregate: NumericMetricAggregate, records: NumericMetricRecord[]): number | null {
  if (!records.length) return null;
  const values = records.map((record) => record.value);
  if (aggregate === "latest") return [...records].sort((left, right) => left.date.localeCompare(right.date) || left.line - right.line).at(-1)!.value;
  if (aggregate === "sum") return values.reduce((sum, value) => sum + value, 0);
  if (aggregate === "max") return Math.max(...values);
  if (aggregate === "min") return Math.min(...values);
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function serializeMetricWindow(window: NumericMetricWindow): string {
  if (window.kind === "rolling-days") return `rolling-${window.days}-days`;
  return window.kind;
}

export function parseMetricWindow(value: unknown): NumericMetricWindow {
  const raw = propertyText(value ?? "all-history").trim().toLocaleLowerCase();
  if (raw === "natural-week" || raw === "自然周") return { kind: "natural-week" };
  const rolling = /^(?:rolling[-_ ]?|最近)(\d+)(?:[-_ ]?days?|日)?$/.exec(raw);
  if (rolling) return { kind: "rolling-days", days: Math.max(1, Number(rolling[1])) };
  return { kind: "all-history" };
}

function parseMetricDefinition(value: unknown, index: number): NumericMetricDefinition | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const dataKind = normalizeDataKind(raw["数据方式"] ?? raw.dataKind ?? raw.data);
  const comparator = normalizeComparator(raw["比较"] ?? raw.comparator);
  const aggregate = normalizeAggregate(raw["统计"] ?? raw.aggregate);
  const target = numberOrNull(raw["目标"] ?? raw.target ?? raw.min);
  const targetMax = numberOrNull(raw["目标上限"] ?? raw.targetMax ?? raw.max);
  const id = text(raw.id ?? raw["ID"]);
  return {
    id: id || `metric-legacy-index-${index + 1}`,
    name: text(raw["名称"] ?? raw.name) || `指标 ${index + 1}`,
    dataKind,
    unit: text(raw["单位"] ?? raw.unit),
    focusAutoTrack: truth(raw.focusAutoTrack ?? raw["Focus自动累计"]),
    required: raw["必需"] === undefined && raw.required === undefined ? true : truth(raw["必需"] ?? raw.required),
    current: dataKind === "current" ? numberOrNull(raw["当前值"] ?? raw.current) : null,
    aggregate,
    window: parseMetricWindow(raw["窗口"] ?? raw.window),
    comparator,
    target,
    targetMax,
    sustain: Math.max(1, Math.trunc(numberOrNull(raw["连续周期"] ?? raw.sustain) ?? 1)),
    sampleFrequency: normalizeFrequency(raw["采样"] ?? raw.sampleFrequency ?? raw.frequency),
    legacy: false,
    baseline: numberOrNull(raw.baseline ?? raw["基线"]),
    weight: normalizedMetricWeight(raw.weight ?? raw["权重"], truth(raw["必需"] ?? raw.required ?? true)),
    needsBaselineConfirmation: truth(raw.needsBaselineConfirmation ?? raw["需确认基线"]),
    baselineCoverage: parseBaselineCoverage(raw.baselineCoverage),
    baselineProvisional: truth(raw.baselineProvisional)
  };
}

function legacyMetricDefinition(kind: "input" | "output", source: LegacyMetricInput): NumericMetricDefinition | null {
  if (source.current === null && source.target === null && !source.label && !source.unit) return null;
  return {
    id: `metric-legacy-${kind}`,
    name: source.label || (kind === "input" ? "输入" : "输出"),
    dataKind: "current",
    unit: source.unit,
    required: true,
    current: source.current,
    aggregate: "latest",
    window: { kind: "all-history" },
    comparator: ">=",
    target: source.target,
    targetMax: null,
    sustain: 1,
    sampleFrequency: "manual",
    legacy: true,
    baseline: source.current !== null && source.target !== null && source.target >= source.current ? 0 : null,
    weight: 1,
    needsBaselineConfirmation: source.current !== null && source.target !== null && source.target < source.current
  };
}

function normalizedMetricWeight(value: unknown, required: boolean): number {
  const parsed = numberOrNull(value);
  return parsed === null ? (required ? 1 : 0) : Math.max(0, parsed);
}

function parseBaselineCoverage(value: unknown): { coveredDays: number; requiredDays: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const coveredDays = Math.max(0, Math.trunc(numberOrNull(raw.coveredDays) ?? 0));
  const requiredDays = Math.max(1, Math.trunc(numberOrNull(raw.requiredDays) ?? 1));
  return { coveredDays, requiredDays };
}

function ensureMetricRecordSection(content: string): string {
  if (findHeadingSection(content, "## 指标记录")) return content;
  const log = findHeadingSection(content, "# 项目日志");
  if (!log) return `${content.trimEnd()}\n\n## 指标记录\n`;
  const lines = content.split(/\r?\n/);
  lines.splice(log.startLine, 0, "## 指标记录", "");
  return lines.join("\n");
}

function previousMetricPeriodAnchor(window: NumericMetricWindow, anchor: string): string | null {
  if (window.kind === "natural-week") {
    const start = startOfDateOnlyWeek(anchor);
    return start ? addDateOnlyDays(start, -1) : null;
  }
  if (window.kind === "rolling-days") return addDateOnlyDays(anchor, -Math.max(1, window.days));
  return null;
}

function sampleExistsForCurrentPeriod(metric: NumericMetricDefinition, records: NumericMetricRecord[], asOf: string): boolean {
  if (metric.sampleFrequency === "manual") return false;
  if (metric.sampleFrequency === "daily") return records.some((record) => record.date === asOf);
  const start = startOfDateOnlyWeek(asOf);
  return Boolean(start && records.some((record) => record.date >= start && record.date <= asOf));
}

function metricSummary(metric: NumericMetricDefinition, value: number | null, satisfiedPeriods: number): string {
  const current = value === null ? "暂无记录" : formatMetricValue(value, metric.unit);
  const target = metric.target === null ? "未设置" : formatMetricTarget(metric);
  if (metric.dataKind === "current") {
    return `${metric.name}：${current} · 目标 ${target}`;
  }
  const prefix = metric.window.kind === "natural-week" ? "本周" : metric.window.kind === "rolling-days" ? `${metric.window.days}日${aggregateLabel(metric.aggregate)}` : aggregateLabel(metric.aggregate);
  const sustain = metric.sustain > 1 ? ` · 连续达标 ${satisfiedPeriods}/${metric.sustain}` : "";
  return `${metric.name}：${prefix} ${current} · 目标 ${target}${sustain}`;
}

function aggregateLabel(value: NumericMetricAggregate): string {
  return ({ latest: "最新", average: "均值", sum: "合计", max: "最高", min: "最低" } as const)[value];
}

function normalizeDataKind(value: unknown): NumericMetricDataKind {
  const raw = propertyText(value ?? "current").trim().toLocaleLowerCase();
  return raw === "record" || raw === "recorded-series" || raw === "记录" || raw === "记录型" ? "record" : "current";
}

function normalizeAggregate(value: unknown): NumericMetricAggregate {
  const raw = propertyText(value ?? "latest").trim().toLocaleLowerCase();
  return (["latest", "average", "sum", "max", "min"] as const).find((item) => item === raw) ?? ({ 最新: "latest", 平均: "average", 均值: "average", 合计: "sum", 最大: "max", 最高: "max", 最小: "min", 最低: "min" } as Record<string, NumericMetricAggregate>)[raw] ?? "latest";
}

function normalizeComparator(value: unknown): NumericMetricComparator {
  const raw = propertyText(value ?? ">=").trim().toLocaleLowerCase();
  if (raw === "<=" || raw === "lte" || raw === "不高于") return "<=";
  if (raw === "between" || raw === "range" || raw === "区间") return "between";
  return ">=";
}

function normalizeFrequency(value: unknown): NumericMetricSampleFrequency {
  const raw = propertyText(value ?? "manual").trim().toLocaleLowerCase();
  if (raw === "daily" || raw === "每日") return "daily";
  if (raw === "weekly" || raw === "每周") return "weekly";
  return "manual";
}

function text(value: unknown): string { return propertyText(value ?? "").trim(); }
function truth(value: unknown): boolean { return value === true || ["true", "yes", "1", "是"].includes(String(value).trim().toLocaleLowerCase()); }
function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function formatMetricNumber(value: number): string { return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4))); }
function escapeTableCell(value: string): string { return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim(); }
function unescapeTableCell(value: string): string { return value.replace(/\\\|/g, "|").trim(); }
