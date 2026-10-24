import {
  evaluateNumericMetric,
  type NumericMetricDefinition,
  type NumericMetricRecord
} from "./project-metrics";
import {
  formatMetricTarget,
  formatMetricValue,
  metricJudgmentLabel
} from "./project-metric-presentation";

export interface ProjectMetricMilestone {
  metricId: string;
  metricName: string;
  date: string;
  value: number;
  valueText: string;
  targetText: string;
  judgmentLabel: string;
  title: string;
  summary: string;
}

/**
 * Read-only analysis projection. Metric definitions and records remain the only facts.
 *
 * A metric enters Project History only when it is required or explicitly featured,
 * and only at the first recorded date whose canonical evaluation is strictly satisfied.
 * The current metric definition is intentionally used to interpret historical records.
 */
export function projectMetricMilestones(
  metrics: readonly NumericMetricDefinition[],
  records: readonly NumericMetricRecord[],
  featuredMetricIds: readonly string[]
): ProjectMetricMilestone[] {
  const featured = new Set(featuredMetricIds);
  return metrics
    .filter((metric) => metric.dataKind === "record" && (metric.required || featured.has(metric.id)))
    .map((metric) => firstMetricMilestone(metric, records))
    .filter((item): item is ProjectMetricMilestone => item !== null)
    .sort((left, right) => left.date.localeCompare(right.date) || left.metricName.localeCompare(right.metricName));
}

function firstMetricMilestone(
  metric: NumericMetricDefinition,
  records: readonly NumericMetricRecord[]
): ProjectMetricMilestone | null {
  const dates = [...new Set(records
    .filter((record) => record.metricId === metric.id)
    .map((record) => record.date))]
    .sort((left, right) => left.localeCompare(right));

  for (const date of dates) {
    const evaluation = evaluateNumericMetric(metric, [...records], date);
    if (!evaluation.strictSatisfied || evaluation.value === null) continue;
    const valueText = formatMetricValue(evaluation.value, metric.unit);
    const targetText = formatMetricTarget(metric);
    const judgmentLabel = metricJudgmentLabel(metric);
    return {
      metricId: metric.id,
      metricName: metric.name,
      date,
      value: evaluation.value,
      valueText,
      targetText,
      judgmentLabel,
      title: `${metric.name}首次达标`,
      summary: `${judgmentLabel} ${valueText} · 目标 ${targetText}`
    };
  }
  return null;
}
