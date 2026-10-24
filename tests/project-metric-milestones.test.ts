import test from "node:test";
import assert from "node:assert/strict";
import { buildProjectHistory } from "../src/data/project-history.ts";
import { projectMetricMilestones, type ProjectMetricMilestone } from "../src/data/project-metric-milestones.ts";
import type { NumericMetricDefinition, NumericMetricRecord } from "../src/data/project-metrics.ts";
import type { ProjectMachineEvent } from "../src/data/project-storage.ts";

function metric(overrides: Partial<NumericMetricDefinition> = {}): NumericMetricDefinition {
  return {
    id: "metric-weight",
    name: "体重",
    dataKind: "record",
    unit: "kg",
    required: true,
    current: null,
    aggregate: "average",
    window: { kind: "rolling-days", days: 7 },
    comparator: "<=",
    target: 70,
    targetMax: null,
    sustain: 1,
    sampleFrequency: "daily",
    legacy: false,
    baseline: 72.8,
    weight: 1,
    needsBaselineConfirmation: false,
    baselineCoverage: null,
    baselineProvisional: false,
    ...overrides
  };
}

function record(metricId: string, date: string, value: number, line = 0): NumericMetricRecord {
  return { metricId, date, value, note: "", line };
}

test("rolling milestone waits for canonical coverage before first strict satisfaction", () => {
  const m = metric();
  const sparse = [
    record(m.id, "2026-09-01", 69),
    record(m.id, "2026-09-02", 69),
    record(m.id, "2026-09-03", 69)
  ];
  assert.deepEqual(projectMetricMilestones([m], sparse, []), []);

  const complete = Array.from({ length: 7 }, (_, index) =>
    record(m.id, `2026-09-0${index + 1}`, 69, index)
  );
  const milestones = projectMetricMilestones([m], complete, []);
  assert.equal(milestones.length, 1);
  assert.equal(milestones[0]?.date, "2026-09-07");
  assert.equal(milestones[0]?.value, 69);
  assert.equal(milestones[0]?.summary, "7日均值 69 kg · 目标 ≤ 70 kg");
});

test("sustain uses canonical historical evaluation instead of raw-record threshold checks", () => {
  const m = metric({
    id: "metric-focus",
    name: "专注时长",
    unit: "min",
    aggregate: "average",
    window: { kind: "natural-week" },
    comparator: ">=",
    target: 60,
    sustain: 2,
    sampleFrequency: "weekly",
    baseline: 45
  });
  const records = [
    record(m.id, "2026-09-01", 62),
    record(m.id, "2026-09-08", 64)
  ];
  const milestones = projectMetricMilestones([m], records, []);
  assert.equal(milestones.length, 1);
  assert.equal(milestones[0]?.date, "2026-09-08");
  assert.equal(milestones[0]?.value, 64);
});

test("between comparator creates one first-entry milestone", () => {
  const m = metric({
    id: "metric-waist",
    name: "腰围",
    unit: "cm",
    required: false,
    aggregate: "latest",
    window: { kind: "all-history" },
    comparator: "between",
    target: 78,
    targetMax: 82,
    sampleFrequency: "manual",
    baseline: 83.1
  });
  const records = [
    record(m.id, "2026-08-20", 83.1),
    record(m.id, "2026-09-01", 82.5),
    record(m.id, "2026-09-09", 81.9),
    record(m.id, "2026-09-12", 80.8)
  ];
  const milestones = projectMetricMilestones([m], records, [m.id]);
  assert.equal(milestones.length, 1);
  assert.equal(milestones[0]?.date, "2026-09-09");
  assert.equal(milestones[0]?.summary, "最新 81.9 cm · 目标 78–82 cm");
});

test("all-history cumulative sum milestone uses judged cumulative value, not raw delta", () => {
  const m = metric({
    id: "metric-pages",
    name: "阅读进度",
    unit: "页",
    aggregate: "sum",
    window: { kind: "all-history" },
    comparator: ">=",
    target: 100,
    baseline: 0
  });
  const records = [
    record(m.id, "2026-09-01", 40),
    record(m.id, "2026-09-02", 30),
    record(m.id, "2026-09-03", 35)
  ];
  const milestone = projectMetricMilestones([m], records, [])[0];
  assert.equal(milestone?.date, "2026-09-03");
  assert.equal(milestone?.value, 105);
  assert.equal(milestone?.valueText, "105 页");
  assert.equal(milestone?.summary, "全期合计 105 页 · 目标 ≥ 100 页");
});

test("admission is required OR featured and ignores optional non-featured metrics", () => {
  const required = metric({ id: "required", name: "必需", aggregate: "latest", window: { kind: "all-history" }, comparator: ">=", target: 1, baseline: 0 });
  const featured = metric({ id: "featured", name: "关键展示", required: false, aggregate: "latest", window: { kind: "all-history" }, comparator: ">=", target: 1, baseline: 0 });
  const ordinary = metric({ id: "ordinary", name: "普通可选", required: false, aggregate: "latest", window: { kind: "all-history" }, comparator: ">=", target: 1, baseline: 0 });
  const records = [
    record(required.id, "2026-09-01", 1),
    record(featured.id, "2026-09-02", 1),
    record(ordinary.id, "2026-09-03", 1)
  ];
  assert.deepEqual(
    projectMetricMilestones([required, featured, ordinary], records, [featured.id]).map((item) => item.metricId),
    ["required", "featured"]
  );
});

test("metric milestone can create a history-only week and sorts after Daily before plan/terminal changes", () => {
  const milestone: ProjectMetricMilestone = {
    metricId: "m1",
    metricName: "体重",
    date: "2026-09-18",
    value: 69.8,
    valueText: "69.8 kg",
    targetText: "≤ 70 kg",
    judgmentLabel: "7日均值",
    title: "体重首次达标",
    summary: "7日均值 69.8 kg · 目标 ≤ 70 kg"
  };
  assert.equal(buildProjectHistory([], [], [milestone])[0]?.weekStart, "2026-09-14");

  const execution = [{
    weekStart: "2026-09-14",
    weekEnd: "2026-09-20",
    days: [{ date: "2026-09-18", text: "完成复核", kind: "result" as const }]
  }];
  const events: ProjectMachineEvent[] = [
    { id: "deadline", date: "2026-09-18", kind: "deadline-changed", title: "调整截止日期", summary: "调整" }
  ];
  assert.deepEqual(
    buildProjectHistory(execution, events, [milestone])[0]?.items.map((item) =>
      item.type === "daily" ? "daily" : item.type === "metric" ? "metric" : item.eventKind
    ),
    ["daily", "metric", "deadline-changed"]
  );
});
