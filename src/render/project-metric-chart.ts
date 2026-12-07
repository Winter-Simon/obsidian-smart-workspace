import {
  computeNiceMetricScale, formatMetricTick, metricDatePosition, metricMarkerPolicy,
  metricObservationPosition, selectMetricXTicks, type PhaseOneProjectMetricChartStyle
} from "../data/project-metric-chart";
import { formatMetricValue } from "../data/project-metric-presentation";
import type { MetricTimeSeries, NumericMetricEvaluation } from "../data/project-metrics";
import type { MetricPeriodValue } from "../todo/metric-evaluator";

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

/** Daily buckets include planned missing dates, so draw each run independently. */
export function renderDailyProjectMetricTrend(parent: HTMLElement, periods: readonly MetricPeriodValue[],
  target: number | null, name: string): void {
  const recent = periods.slice(-35);
  const values = recent.flatMap(point => typeof point.value === "number" ? [point.value] : []);
  if (target !== null) values.push(target);
  if (!values.length) return;
  const scale = computeNiceMetricScale(values, { kind: "none" }, 4);
  const svg = parent.createSvg("svg", { attr: { viewBox: "0 0 240 64", role: "img", "aria-label": `${name}趋势` } });
  const y = (value: number) => 57 - (value - scale.min) / Math.max(1e-9, scale.max - scale.min) * 50;
  if (target !== null) svg.createSvg("line", { attr: { x1: "5", x2: "235", y1: String(y(target)), y2: String(y(target)),
    stroke: "currentColor", "stroke-dasharray": "4 3" } });
  let prior: { x: number; y: number } | null = null;
  recent.forEach((period, index) => {
    if (typeof period.value !== "number") { prior = null; return; }
    const point = { x: metricObservationPosition(index, recent.length, 5, 235), y: y(period.value) };
    if (prior) svg.createSvg("line", { attr: { x1: String(prior.x), x2: String(point.x), y1: String(prior.y), y2: String(point.y),
      class: "sws-metric-spark-line is-primary" } });
    svg.createSvg("circle", { attr: { cx: String(point.x), cy: String(point.y), r: "2", class: "sws-metric-spark-point" } });
    prior = point;
  });
}

export interface PhaseOneProjectMetricTrendOptions {
  name: string;
  unit: string;
  target: number | null;
  style: PhaseOneProjectMetricChartStyle;
  /** Human-readable range label for the accessible description only. */
  rangeLabel?: string;
  observedDays?: ReadonlySet<string>;
}

/**
 * V3 detailed trend. X uses real calendar dates (never equal index spacing), a
 * null period stays a missing gap and never interpolates, a real zero is drawn,
 * and the target line uses the same scale as the data so it is always accurate.
 */
export function renderPhaseOneProjectMetricTrend(
  parent: HTMLElement,
  periods: readonly MetricPeriodValue[],
  options: PhaseOneProjectMetricTrendOptions
): void {
  const width = 560, height = 184;
  const left = 46, right = 540, top = 16, bottom = 154;
  const dates = periods.length ? [periods[0]!.periodKey, periods.at(-1)!.periodKey] : [];
  const numeric = periods.flatMap(period => typeof period.value === "number" ? [period.value] : []);
  if (!numeric.length) { parent.createSpan({ text: "暂无数据", cls: "smart-homepage-muted" }); return; }
  const scaleValues = numeric;
  const target = options.target === null ? { kind: "none" as const } : { kind: "line" as const, value: options.target };
  const scale = computeNiceMetricScale(scaleValues, target, 5, numeric.every(value => value >= 0) && (options.target === null || options.target >= 0));
  const y = (value: number) => bottom - (value - scale.min) / Math.max(1e-9, scale.max - scale.min) * (bottom - top);
  const svg = parent.createSvg("svg", { attr: {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: "xMidYMid meet",
    role: "img",
    class: "sws-project-metric-trend-svg",
    width: String(width), height: String(height),
    "data-chart-style": options.style,
    "data-scale-min": String(scale.min), "data-scale-max": String(scale.max),
    "aria-label": `${options.name}${options.rangeLabel ? `，${options.rangeLabel}` : ""}，${periods.length}个采样周期`,
  } });

  for (const tick of scale.ticks) {
    const ty = y(tick);
    svg.createSvg("line", { attr: { x1: String(left), x2: String(right), y1: String(ty), y2: String(ty), class: "sws-project-metric-chart-grid" } });
    const label = svg.createSvg("text", { attr: { x: String(left - 5), y: String(ty + 3), "text-anchor": "end", class: "sws-project-metric-chart-tick" } }) as SVGTextElement;
    label.textContent = formatMetricTick(tick, scale.precision);
  }

  const xPositions = periods.map(period => metricDatePosition(period.periodKey, dates, left, right));
  const tickIndices = selectMetricXTicks(xPositions, 52);
  for (const index of tickIndices) {
    const label = svg.createSvg("text", { attr: { x: String(xPositions[index]), y: String(bottom + 12), "text-anchor": "middle", class: "sws-project-metric-chart-date" } }) as SVGTextElement;
    label.textContent = shortDate(periods[index]!.periodKey);
  }

  const targetVisible = options.target !== null && options.target >= scale.min && options.target <= scale.max;
  if (options.target !== null && targetVisible) {
    const ty = y(options.target);
    svg.createSvg("line", { attr: { x1: String(left), x2: String(right), y1: String(ty), y2: String(ty), class: "sws-project-metric-chart-target" } });
    const label = svg.createSvg("text", { attr: { x: String(right), y: String(ty - 4), "text-anchor": "end", class: "sws-project-metric-chart-tick" } });
    label.textContent = "目标 " + formatMetricTick(options.target, 2);
  }

  if (options.target !== null && !targetVisible) {
    parent.createDiv({ cls: "sws-project-chart-target-cue", text: `目标 ${formatMetricTick(options.target, 2)} ${options.unit} · 位于图示范围${options.target < scale.min ? "下方" : "上方"}` });
  }
  const points = periods.map((period, index) => typeof period.value === "number" ? {
    x: xPositions[index]!, y: y(period.value),
    recorded: options.observedDays?.has(period.periodKey) ?? period.observationCount > 0,
    label: period.periodKey + " · " + formatMetricTick(period.value, 2) + " " + options.unit,
  } : null);
  type Point = NonNullable<(typeof points)[number]>;
  const marker = (point: Point, radius: string) => {
    const dot = svg.createSvg("circle", { attr: { cx: String(point.x), cy: String(point.y), r: radius,
      class: "sws-project-metric-chart-point", tabindex: "0", "aria-label": point.label } });
    dot.classList.toggle("is-subtle", radius === "2.6");
    dot.createSvg("title").textContent = point.label;
    const showPoint = () => { readout.textContent = point.label; };
    dot.addEventListener("focus", showPoint);
    dot.addEventListener("pointerenter", showPoint);
    dot.addEventListener("click", showPoint);
  };
  const readout = parent.createDiv({ cls: "sws-project-chart-point-reading", attr: { "aria-live": "polite" },
    text: points.filter(point => point !== null).at(-1)?.label });

  let run: Point[] = [];
  const drawRun = () => {
    if (run.length >= 2) svg.createSvg("path", { attr: {
      d: run.map((point, index) => index === 0 ? `M${point.x} ${point.y}` : `L${point.x} ${point.y}`).join(" "),
      class: "sws-project-metric-chart-line",
    } });
    for (const point of run) if (point.recorded || point === points.at(-1))
      marker(point, point === points.at(-1) ? "3.5" : "2.6");
    run = [];
  };
  for (const point of points) {
    if (point) run.push(point);
    else drawRun();
  }
  drawRun();
}

function shortDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  return `${date.slice(5, 7)}-${date.slice(8, 10)}`;
}
