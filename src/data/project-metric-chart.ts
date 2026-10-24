import { dateOnlyOrdinal } from "../utils/date";
import type { MetricTimeSeries } from "./project-metrics";

export type MetricChartDensity = "empty" | "single" | "sparse" | "normal";
export type ProjectMetricChartStyle = "dot-bar" | "dot-line";
export type MetricTargetDirection = "above" | "below" | null;

/** Use discrete stems for a small sample and a connected point-line for a longer series. */
export function defaultProjectMetricChartStyle(sampleCount: number): ProjectMetricChartStyle {
  return sampleCount <= 5 ? "dot-bar" : "dot-line";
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
  const selected = Math.abs(xPositions[lastIndex]! - xPositions[0]!) >= gap ? [0, lastIndex] : [lastIndex];
  for (let index = 1; index < lastIndex; index++) {
    if (selected.every((selectedIndex) => Math.abs(xPositions[index]! - xPositions[selectedIndex]!) >= gap)) selected.push(index);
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
  desiredTicks = 5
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
  const paddedMin = domainMin - rawSpan * 0.12;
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

export function formatMetricTick(value: number, precision: number): string {
  const normalized = Math.abs(value) < Math.pow(10, -precision) / 2 ? 0 : value;
  return normalized.toFixed(precision).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

function minimumObservationSpan(center: number): number {
  const magnitude = Math.max(Math.abs(center), 1e-6);
  return Math.pow(10, Math.floor(Math.log10(magnitude))) * 0.1;
}

function niceStep(roughStep: number): number {
  if (!Number.isFinite(roughStep) || roughStep <= 0) return 1;
  const exponent = Math.floor(Math.log10(roughStep));
  const power = Math.pow(10, exponent);
  const fraction = roughStep / power;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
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
