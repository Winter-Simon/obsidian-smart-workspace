import type {
  NumericMetricAggregate,
  NumericMetricComparator,
  NumericMetricDefinition,
  NumericMetricEvaluation,
  NumericMetricSampleFrequency
} from "./project-metrics";

const AGGREGATE_LABELS: Record<NumericMetricAggregate, string> = {
  latest: "最新值",
  average: "平均值",
  sum: "合计",
  max: "最高值",
  min: "最低值"
};

const SAMPLE_LABELS: Record<NumericMetricSampleFrequency, string> = {
  daily: "每日记录",
  weekly: "每周记录",
  manual: "手动记录"
};

function formatDraftNumber(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "待填写";
  return formatMetricNumber(value, 2);
}

function metricTargetPhrase(metric: NumericMetricDefinition): string {
  const unit = metric.unit.trim() ? ` ${metric.unit.trim()}` : "";
  const target = formatDraftNumber(metric.target);
  if (metric.comparator === "between") return `介于 ${target}～${formatDraftNumber(metric.targetMax)}${unit}`;
  return `${metricComparatorSymbol(metric.comparator)} ${target}${unit}`;
}

function recordWindowPhrase(metric: NumericMetricDefinition): string {
  if (metric.window.kind === "rolling-days") return `最近 ${Math.max(1, Math.trunc(metric.window.days || 1))} 天`;
  if (metric.window.kind === "natural-week") return "本自然周";
  return "全部历史";
}

/** Pure draft presentation only; never participates in serialization or evaluation. */
export function metricRuleSummary(metric: NumericMetricDefinition): string {
  const name = metric.name.trim() || "未命名指标";
  const condition = metricTargetPhrase(metric);
  if (metric.dataKind === "current") return `判定：${name}当前值 ${condition}`;
  const sustain = metric.sustain > 1 ? `，连续 ${Math.max(1, Math.trunc(metric.sustain))} 个统计周期` : "";
  return `判定：${recordWindowPhrase(metric)}${name}${AGGREGATE_LABELS[metric.aggregate]} ${condition}${sustain} · ${SAMPLE_LABELS[metric.sampleFrequency]}`;
}

export function metricComparatorLabel(comparator: NumericMetricComparator): string {
  if (comparator === ">=") return "至少达到";
  if (comparator === "<=") return "不高于";
  return "介于";
}

export function metricComparatorSymbol(comparator: NumericMetricComparator): "≥" | "≤" | "介于" {
  if (comparator === ">=") return "≥";
  if (comparator === "<=") return "≤";
  return "介于";
}

export function formatMetricNumber(value: number, maximumFractionDigits = 2): string {
  const normalized = Object.is(value, -0) ? 0 : Number(value.toFixed(maximumFractionDigits));
  const text = Number.isInteger(normalized) ? String(normalized) : String(normalized);
  return text.startsWith("-") ? `−${text.slice(1)}` : text;
}

export function formatMetricValue(value: number, unit: string, maximumFractionDigits = 2): string {
  const suffix = unit.trim() ? ` ${unit.trim()}` : "";
  return `${formatMetricNumber(value, maximumFractionDigits)}${suffix}`;
}

export function formatMetricDelta(value: number, unit: string, maximumFractionDigits = 2): string {
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${formatMetricValue(value, unit, maximumFractionDigits)}`;
}

export function formatMetricTarget(metric: Pick<NumericMetricDefinition, "comparator" | "target" | "targetMax" | "unit">): string {
  if (metric.target === null) return "—";
  const unit = metric.unit.trim() ? ` ${metric.unit.trim()}` : "";
  if (metric.comparator === "between") return `${formatMetricNumber(metric.target)}–${formatMetricNumber(metric.targetMax ?? metric.target)}${unit}`;
  return `${metricComparatorSymbol(metric.comparator)} ${formatMetricNumber(metric.target)}${unit}`;
}

export function metricJudgmentLabel(metric: Pick<NumericMetricDefinition, "dataKind" | "window" | "aggregate">): string {
  if (metric.dataKind === "current") return "当前值";
  if (metric.aggregate === "latest") return "最新";
  const aggregate = ({ latest: "最新", average: "均值", sum: "合计", max: "最高", min: "最低" } as const)[metric.aggregate];
  if (metric.window.kind === "rolling-days") return `${metric.window.days}日${aggregate}`;
  if (metric.window.kind === "natural-week") return `本周${aggregate}`;
  return `全期${aggregate}`;
}

/** Read-only evidence wording derived from the canonical evaluation result. */
export function metricEvidenceStatus(evaluation: Pick<NumericMetricEvaluation, "metric" | "value" | "satisfied" | "satisfiedPeriods" | "requiredPeriods">): string {
  const { metric } = evaluation;
  if (evaluation.value === null) return metric.dataKind === "record" ? "当前：暂无记录 · 待采样" : "当前：暂无数值 · 待采样";
  const current = `当前：${formatMetricValue(evaluation.value, metric.unit)}`;
  if (metric.target === null) return `${current} · 待设置目标`;
  if (evaluation.satisfied) return "已达成";
  if (evaluation.satisfiedPeriods > 0) return `${current} · 待持续验证 ${evaluation.satisfiedPeriods}/${evaluation.requiredPeriods}`;
  return `${current} · 未达标`;
}
