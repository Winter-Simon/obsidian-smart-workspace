import type { MetricComparator } from '../todo/metric-evaluator';

/** A visual scale for the metric rail, not a new judgment or project progress weight. */
export function projectRailProgress(
  value: number | boolean | null | undefined, target: number | boolean | null,
  comparator: MetricComparator, baselineProgress: number | null, unitScale = 1,
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || typeof target !== 'number' || !Number.isFinite(target) || comparator === 'none') return null;
  const exact = comparator === '=';
  const lower = comparator === '<=' || comparator === '<';
  const gap = exact ? Math.abs(value - target) : lower ? value - target : target - value;
  if (gap === 0 && (comparator === '<' || comparator === '>')) return 99.9;
  if (!exact && baselineProgress !== null) return baselineProgress;
  if (gap <= 0) return 100;
  // Without a baseline: progress from zero where it is on the correct side
  // of the target; otherwise normalize the remaining distance by its scale.
  // A zero target uses one display unit so division by zero never fakes a result.
  if (!exact && (lower ? target < 0 : target > 0)) return Math.max(0, 100 * (value / target));
  return 100 / (1 + gap / (Math.abs(target) || unitScale));
}

export function projectRailProgressLabel(percent: number): string {
  if (percent >= 99.5 && percent < 100) return `${Math.min(99.9, Math.round(percent * 10) / 10)}%`;
  return `${Math.round(percent)}%`;
}
