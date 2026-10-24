import { computeNiceMetricScale, metricMarkerPolicy, metricObservationPosition } from "../data/project-metric-chart";
import { formatMetricValue } from "../data/project-metric-presentation";
import type { MetricTimeSeries, NumericMetricEvaluation } from "../data/project-metrics";

export type MetricSparklineVariant = "micro" | "mini" | "overview";

/** Shared no-axis chart language for Project Situation and Dossier Overview. */
export function renderMetricSparkline(
  parent: HTMLElement,
  series: MetricTimeSeries,
  evaluation: NumericMetricEvaluation,
  variant: MetricSparklineVariant
): void {
  const allPoints = series.judgedEqualsRaw ? series.raw : series.judged;
  const points = allPoints.slice(-9);
  if (!points.length) { parent.createSpan({ text: "—", cls: "smart-homepage-muted" }); return; }
  const width = 240, height = 48, left = 5, right = 235, top = 6, bottom = 42;
  const scale = computeNiceMetricScale(points.map((point) => point.value), { kind: "none" }, 4);
  const x = (index: number) => metricObservationPosition(index, points.length, left, right);
  const y = (value: number) => bottom - (value - scale.min) / Math.max(1e-9, scale.max - scale.min) * (bottom - top);
  const marker = metricMarkerPolicy(points.length);
  const svg = parent.createSvg("svg", { attr: {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: "xMidYMid meet",
    role: "img",
    "aria-label": `${evaluation.metric.name}，${points.length}个判定数据点`,
    class: `is-${variant} is-density-${marker.density}`
  } });
  if (points.length >= 2) svg.createSvg("polyline", { attr: {
    points: points.map((point, index) => `${x(index)},${y(point.value)}`).join(" "),
    class: "sws-metric-spark-line is-primary"
  } });
  points.forEach((point, index) => {
    const latest = index === points.length - 1;
    svg.createSvg("circle", { attr: {
      cx: String(x(index)),
      cy: String(y(point.value)),
      r: String(latest ? marker.latestRadius : marker.ordinaryRadius),
      opacity: String(latest ? 1 : marker.ordinaryOpacity),
      class: `sws-metric-spark-point${latest ? " is-latest" : ""}`,
      "aria-hidden": "true"
    } });
  });
  svg.setAttr("title", `${evaluation.metric.name} · ${formatMetricValue(points.at(-1)!.value, evaluation.metric.unit)}`);
}
