import { addDateOnlyDays, dateOnlyOrdinal } from "../utils/date";
import type { MetricTimeSeries } from "./project-metrics";
import type { MetricDefinition, MetricPeriodValue } from "../todo/metric-evaluator";

export type MetricChartDensity = "empty" | "single" | "sparse" | "normal";
export type ProjectMetricChartStyle = "dot-bar" | "dot-line";
export type MetricTargetDirection = "above" | "below" | null;
export type PhaseOneProjectMetricChartStyle = "line";
export type ProjectMetricRangeDays = 7 | 14 | 30 | null;

/** Use discrete stems for a small sample and a connected point-line for a longer series. */
export function defaultProjectMetricChartStyle(sampleCount: number): ProjectMetricChartStyle {
  return sampleCount <= 5 ? "dot-bar" : "dot-line";
}

export function isCumulativeProjectMetric(definition: MetricDefinition): boolean {
  return definition.window.kind === "all-history" && definition.windowAggregate === "sum";
}

/** Project charts always show a direct point-line; sample density never changes the visual grammar. */
export function phaseOneProjectMetricChartStyle(
  _definition: MetricDefinition,
  _periods: readonly MetricPeriodValue[],
  _rangeDays: ProjectMetricRangeDays
): PhaseOneProjectMetricChartStyle {
  return "line";
}

/** Daily view: event-delta is already a daily increment; a quantity ledger is a running balance. */
export function projectMetricDailySeries(
  definition: MetricDefinition,
  periods: readonly MetricPeriodValue[],
): MetricPeriodValue[] {
  if (definition.valueSemantics !== "quantity-ledger") return periods.map(period => ({ ...period }));
  let previous = 0;
  return periods.map(period => {
    if (typeof period.value !== "number") return { ...period };
    const delta = period.value - previous;
    previous = period.value;
    return { ...period, value: delta };
  }).filter(period => period.periodKey >= definition.validFrom);
}

/** Filter a period series by real calendar window; null means the full history. */
export function filterProjectMetricPeriods(
  periods: readonly MetricPeriodValue[],
  rangeDays: ProjectMetricRangeDays,
  today: string
): MetricPeriodValue[] {
  if (rangeDays === null) return [...periods];
  const start = addDateOnlyDays(today, -(rangeDays - 1));
  if (!start) return [...periods];
  return periods.filter(period => period.periodKey >= start);
}

export interface MetricChartDensityPresentation {
  density: MetricChartDensity;
  maxWidth: number;
}

export interface MetricMarkerPolicy {
  density: "single" | "sparse" | "regular" | "dense";
  ordinaryRadius: number;
  latestRadius: number;
  ordinaryOpacity: number;
}

export interface MetricNiceScale {
  min: number;
  max: number;
  step: number;
  ticks: number[];
  precision: number;
  targetOnScale: boolean;
  targetDirection: MetricTargetDirection;
}

const TARGET_NEAR_OBSERVATION_SPANS = 1.5;
const TARGET_MAX_DOMAIN_MULTIPLIER = 3.5;

/** Visual density is based on actual samples, never on the selected date range. */
export function metricChartDensity(sampleCount: number): MetricChartDensityPresentation {
  if (sampleCount <= 0) return { density: "empty", maxWidth: 0 };
  if (sampleCount === 1) return { density: "single", maxWidth: 420 };
  if (sampleCount === 2) return { density: "sparse", maxWidth: 460 };
  if (sampleCount === 3) return { density: "sparse", maxWidth: 540 };
  if (sampleCount === 4) return { density: "sparse", maxWidth: 620 };
  return { density: "normal", maxWidth: 860 };
}

export function metricMarkerPolicy(sampleCount: number): MetricMarkerPolicy {
  if (sampleCount <= 1) return { density: "single", ordinaryRadius: 3.5, latestRadius: 4, ordinaryOpacity: 1 };
  if (sampleCount <= 4) return { density: "sparse", ordinaryRadius: 3, latestRadius: 4, ordinaryOpacity: 1 };
  if (sampleCount <= 14) return { density: "regular", ordinaryRadius: 2.4, latestRadius: 3.4, ordinaryOpacity: 0.82 };
  return { density: "dense", ordinaryRadius: 2, latestRadius: 3.5, ordinaryOpacity: 0.08 };
}

/** Pure calendar-day positioning. Date-only values never pass through local timezone parsing. */
export function metricDatePosition(date: string, dates: string[], start: number, end: number): number {
  const ordinals = dates.map(dateOnlyOrdinal).filter(Number.isFinite);
  const ordinal = dateOnlyOrdinal(date);
  if (!Number.isFinite(ordinal) || ordinals.length <= 1) return (start + end) / 2;
  const first = Math.min(...ordinals);
  const last = Math.max(...ordinals);
  if (first === last) return (start + end) / 2;
  return start + (ordinal - first) / (last - first) * (end - start);
}

/** No-axis sparkline positioning: observations are equally spaced regardless of date gaps. */
export function metricObservationPosition(index: number, count: number, start: number, end: number): number {
  if (count <= 1) return (start + end) / 2;
  const safeIndex = Math.max(0, Math.min(count - 1, Math.trunc(index)));
  return start + safeIndex / (count - 1) * (end - start);
}

/**
 * Keep the first/last detailed-chart labels, then admit chronological candidates only
 * when their rendered centers have enough space. Point geometry is intentionally external.
 */
export function selectMetricXTicks(xPositions: number[], minimumGap: number): number[] {
  if (!xPositions.length) return [];
  if (xPositions.length === 1) return [0];
  const gap = Math.max(0, minimumGap);
  const lastIndex = xPositions.length - 1;
  const selected = Math.abs(xPositions[lastIndex] - xPositions[0]) >= gap ? [0, lastIndex] : [lastIndex];
  for (let index = 1; index < lastIndex; index++) {
    if (selected.every((selectedIndex) => Math.abs(xPositions[index] - xPositions[selectedIndex]) >= gap)) selected.push(index);
  }
  return [...new Set(selected)].sort((left, right) => left - right);
}

/**
 * Nice observational scale with soft target inclusion. The target is context: a far target
 * becomes an edge cue instead of flattening the visible data variation.
 */
export function computeNiceMetricScale(
  sourceValues: number[],
  target: MetricTimeSeries["target"],
  desiredTicks = 5,
  nonnegative = false
): MetricNiceScale {
  const values = sourceValues.filter(Number.isFinite);
  if (!values.length) return { min: 0, max: 1, step: 0.25, ticks: [0, 0.25, 0.5, 0.75, 1], precision: 2, targetOnScale: false, targetDirection: null };

  const observedMin = Math.min(...values);
  const observedMax = Math.max(...values);
  const observedCenter = (observedMin + observedMax) / 2;
  const observedSpan = Math.max(observedMax - observedMin, minimumObservationSpan(observedCenter));
  const nearDistance = Math.max(observedSpan * TARGET_NEAR_OBSERVATION_SPANS, Math.abs(observedCenter) * 0.01);
  let domainMin = observedMin;
  let domainMax = observedMax;
  let targetOnScale = false;
  let targetDirection: MetricTargetDirection = null;

  if (target.kind === "line") {
    targetOnScale = target.value >= observedMin - nearDistance && target.value <= observedMax + nearDistance;
    if (targetOnScale) {
      domainMin = Math.min(domainMin, target.value);
      domainMax = Math.max(domainMax, target.value);
    } else {
      targetDirection = target.value < observedMin ? "below" : "above";
    }
  } else if (target.kind === "band") {
    const candidateMin = Math.min(domainMin, target.min);
    const candidateMax = Math.max(domainMax, target.max);
    const overlapsNearDomain = target.max >= observedMin - nearDistance && target.min <= observedMax + nearDistance;
    targetOnScale = overlapsNearDomain && candidateMax - candidateMin <= observedSpan * TARGET_MAX_DOMAIN_MULTIPLIER;
    if (targetOnScale) {
      domainMin = candidateMin;
      domainMax = candidateMax;
    } else if (target.max < observedMin) {
      targetDirection = "below";
    } else if (target.min > observedMax) {
      targetDirection = "above";
    } else {
      targetDirection = Math.abs(target.max - observedCenter) < Math.abs(target.min - observedCenter) ? "above" : "below";
    }
  }

  const rawSpan = Math.max(domainMax - domainMin, observedSpan);
  const paddedMin = nonnegative && domainMin >= 0 ? Math.max(0, domainMin - rawSpan * 0.12) : domainMin - rawSpan * 0.12;
  const paddedMax = domainMax + rawSpan * 0.12;
  let step = niceStep((paddedMax - paddedMin) / Math.max(3, desiredTicks - 1));
  let min = Math.floor(paddedMin / step) * step;
  let max = Math.ceil(paddedMax / step) * step;
  if (min === max) max = min + step;
  let ticks = scaleTicks(min, max, step);
  while (ticks.length > Math.max(3, desiredTicks)) {
    step = nextNiceStep(step);
    min = Math.floor(paddedMin / step) * step;
    max = Math.ceil(paddedMax / step) * step;
    ticks = scaleTicks(min, max, step);
  }
  min = ticks[0] ?? min;
  max = ticks.at(-1) ?? max;
  return { min, max, step, ticks, precision: tickPrecision(step), targetOnScale, targetDirection };
}

/** Fit the trend to observed variation without letting a remote target flatten it. */
export function completionScale(values: readonly number[]): MetricNiceScale {
  const high = Math.max(1, ...values.filter(Number.isFinite));
  const step = Math.max(1, Math.ceil(niceStep(high / 5)));
  const max = Math.ceil(high / step) * step;
  return {
    min: 0, max, step, ticks: Array.from({ length: max / step + 1 }, (_, index) => index * step),
    precision: 0, targetOnScale: false, targetDirection: null,
  };
}

export function computeDeskTrendScale(values: number[], target: number | null): MetricNiceScale {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return computeNiceMetricScale([], { kind: 'none' }, 6);
  const reference = target !== null && Number.isFinite(target) ? target : null;
  const low = Math.min(...finite), high = Math.max(...finite);
  const span = high - low;
  // A constant line has no variation to emphasize. Give it a readable band
  // and derive the ticks from that band, not the observed value alone.
  const fitsVariation = span >= Math.max(1e-12, Math.abs(low) * Number.EPSILON * 12);
  const padding = fitsVariation ? span / 12 : low === 0 && span === 0 ? 1
    : Math.max(minimumObservationSpan(low), Math.abs(low) * .025);
  // A target can borrow padding from either end. Beyond 1.5 spans the
  // renderer gives it a separate broken-axis marker, outside the data scale.
  const include = fitsVariation && reference !== null && reference >= low - span / 2 && reference <= high + span / 2;
  const dataMin = include ? Math.min(low, reference) : low;
  const dataMax = include ? Math.max(high, reference) : high;
  const margin = include ? Math.max(0, Math.min(padding, (span * 1.5 - (dataMax - dataMin)) / 2)) : padding;
  const paddedMin = dataMin >= 0 ? Math.max(0, dataMin - margin) : dataMin - margin;
  const paddedMax = dataMax + margin;
  const axis = !fitsVariation ? computeNiceMetricScale([paddedMin, paddedMax], { kind: 'none' }, 6, low >= 0) : (() => {
    const step = niceStep((paddedMax - paddedMin) / 4, 'down');
    const ticks = scaleTicks(Math.ceil(paddedMin / step) * step, paddedMax, step)
      .filter(tick => tick >= paddedMin && tick <= paddedMax);
    return { min: paddedMin, max: paddedMax, step, ticks, precision: tickPrecision(step) };
  })();
  const { min, max } = axis;
  const targetOnScale = reference !== null && reference >= min && reference <= max;
  const targetDirection = reference === null || targetOnScale ? null : reference < min ? 'below' : 'above';
  return { ...axis, targetOnScale, targetDirection };
}

export function formatMetricTick(value: number, precision: number): string {
  const normalized = Math.abs(value) < Math.pow(10, -precision) / 2 ? 0 : value;
  return normalized.toFixed(precision).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

function minimumObservationSpan(center: number): number {
  const magnitude = Math.max(Math.abs(center), 1e-6);
  return Math.pow(10, Math.floor(Math.log10(magnitude))) * 0.1;
}

function niceStep(roughStep: number, round: 'up' | 'down' = 'up'): number {
  if (!Number.isFinite(roughStep) || roughStep <= 0) return 1;
  const exponent = Math.floor(Math.log10(roughStep));
  const power = Math.pow(10, exponent);
  const fraction = roughStep / power;
  const niceFraction = round === 'down'
    ? fraction >= 10 ? 10 : fraction >= 5 ? 5 : fraction >= 2.5 ? 2.5 : fraction >= 2 ? 2 : 1
    : fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return niceFraction * power;
}

function nextNiceStep(step: number): number {
  const exponent = Math.floor(Math.log10(step));
  const power = Math.pow(10, exponent);
  const fraction = step / power;
  if (fraction < 2 - 1e-9) return 2 * power;
  if (fraction < 2.5 - 1e-9) return 2.5 * power;
  if (fraction < 5 - 1e-9) return 5 * power;
  return 10 * power;
}

function scaleTicks(min: number, max: number, step: number): number[] {
  const precision = tickPrecision(step);
  const ticks: number[] = [];
  for (let value = min, guard = 0; value <= max + step * 0.01 && guard < 12; value += step, guard++) ticks.push(roundToPrecision(value, precision));
  return ticks;
}

function tickPrecision(step: number): number {
  const exponent = Math.floor(Math.log10(step));
  const fraction = step / Math.pow(10, exponent);
  return Math.max(0, -exponent + (Math.abs(fraction - 2.5) < 1e-9 ? 1 : 0));
}

function roundToPrecision(value: number, precision: number): number {
  const factor = Math.pow(10, precision);
  return Math.round(value * factor) / factor;
}
