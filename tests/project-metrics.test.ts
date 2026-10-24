import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateMetricRecords,
  createMetricStableId,
  evaluateNumericMetric,
  metricCurrentAfterQuantityCommit,
  metricDailyDelta,
  parseProjectMetricDefinitions,
  parseProjectMetricRecords,
  serializeProjectMetricDefinitions,
  upsertProjectMetricRecord,
  type NumericMetricDefinition,
  type NumericMetricRecord
} from "../src/data/project-metrics.ts";

function metric(overrides: Partial<NumericMetricDefinition> = {}): NumericMetricDefinition {
  return {
    id: "metric-weight", name: "体重", dataKind: "record", unit: "kg", required: true,
    current: null, aggregate: "average", window: { kind: "rolling-days", days: 7 },
    comparator: "<=", target: 70, targetMax: null, sustain: 1, sampleFrequency: "daily", legacy: false,
    ...overrides
  };
}

function records(values: Array<[string, number]>, metricId = "metric-weight"): NumericMetricRecord[] {
  return values.map(([date, value], line) => ({ metricId, date, value, note: "", line }));
}

test("多 Numeric Metric 可解析、序列化且不限制为 input/output 两项", () => {
  const definitions = parseProjectMetricDefinitions({
    项目指标: [
      { id: "m1", 名称: "章节", 数据方式: "current", 当前值: 3, 比较: ">=", 目标: 10 },
      { id: "m2", 名称: "体重", 数据方式: "record", 统计: "average", 窗口: "rolling-7-days", 比较: "<=", 目标: 70, 采样: "daily" },
      { id: "m3", 名称: "测试", 数据方式: "record", 统计: "min", 窗口: "all-history", 比较: "<=", 目标: 240, 采样: "manual" }
    ]
  });
  assert.equal(definitions.length, 3);
  assert.deepEqual(definitions.map((item) => item.id), ["m1", "m2", "m3"]);
  const saved = serializeProjectMetricDefinitions(definitions);
  assert.equal(saved.length, 3);
  assert.equal(saved[1]["窗口"], "rolling-7-days");
});

test("current metric 支持 >=、<= 与 between，daily delta 不制造 universal percent", () => {
  assert.equal(evaluateNumericMetric(metric({ dataKind: "current", current: 8, comparator: ">=", target: 8 }), []).satisfied, true);
  assert.equal(evaluateNumericMetric(metric({ dataKind: "current", current: 68, comparator: "<=", target: 70 }), []).satisfied, true);
  assert.equal(evaluateNumericMetric(metric({ dataKind: "current", current: 72, comparator: "between", target: 70, targetMax: 75 }), []).satisfied, true);
  assert.equal(metricDailyDelta(metric({ dataKind: "current", current: 4, target: 10, comparator: ">=" }), 3), 2);
  assert.equal(metricDailyDelta(metric({ dataKind: "record", current: null, target: 10 }), 3), null);
});

test("quantity contribution 只应用 new minus committed，重放与 target 变化不重复累计", () => {
  assert.equal(metricCurrentAfterQuantityCommit(12, ">=", 0, 1), 13);
  assert.equal(metricCurrentAfterQuantityCommit(13, ">=", 1, 1), 13);
  assert.equal(metricCurrentAfterQuantityCommit(13, ">=", 1, 3), 15);
  assert.equal(metricCurrentAfterQuantityCommit(15, ">=", 3, 2), 14);
  assert.equal(metricCurrentAfterQuantityCommit(20, "<=", 2, 5), 17);
});

test("record metric 计算 rolling average、min、max 和 natural week", () => {
  const source = records([["2026-08-30", 100], ["2026-09-01", 72], ["2026-09-02", 68], ["2026-09-05", 70]]);
  const rolling = evaluateNumericMetric(metric(), source, "2026-09-05");
  assert.equal(rolling.value, 77.5);
  assert.equal(rolling.satisfied, false);
  assert.equal(evaluateNumericMetric(metric({ aggregate: "min", window: { kind: "all-history" } }), source, "2026-09-05").value, 68);
  assert.equal(evaluateNumericMetric(metric({ aggregate: "max", window: { kind: "all-history" } }), source, "2026-09-05").value, 100);
  assert.equal(evaluateNumericMetric(metric({ aggregate: "average", window: { kind: "natural-week" } }), source, "2026-09-05").value, 70);
  assert.equal(aggregateMetricRecords("sum", source), 310);
});

test("累计 sum 指标从显式初始值起算，普通/rolling 缺记录仍保持 unknown", () => {
  const cumulative = metric({ id: "pages", name: "读书进度", unit: "页", aggregate: "sum", window: { kind: "all-history" }, baseline: 0, target: 592, comparator: ">=" });
  const zero = evaluateNumericMetric(cumulative, [], "2026-09-11");
  assert.equal(zero.value, 0);
  assert.equal(zero.rawProgress, 0);
  assert.equal(zero.contribution, 0);

  const started = metric({ id: "pages", aggregate: "sum", window: { kind: "all-history" }, baseline: 100, target: 592, comparator: ">=" });
  assert.equal(evaluateNumericMetric(started, [], "2026-09-11").value, 100);
  assert.equal(evaluateNumericMetric(started, records([["2026-09-09", 20], ["2026-09-10", 35]], "pages"), "2026-09-11").value, 155);

  assert.equal(evaluateNumericMetric(metric({ aggregate: "average", window: { kind: "all-history" }, baseline: 0 }), [], "2026-09-11").value, null);
  assert.equal(evaluateNumericMetric(metric({ aggregate: "sum", window: { kind: "all-history" }, baseline: null }), [], "2026-09-11").value, null);
  assert.equal(evaluateNumericMetric(metric({ aggregate: "average", window: { kind: "rolling-days", days: 7 }, baseline: 0 }), [], "2026-09-11").value, null);
});

test("普通 latest 与 rolling sum 即使有基线也不会把缺记录解释为零", () => {
  const ordinary = metric({ id: "ordinary", aggregate: "latest", window: { kind: "all-history" }, baseline: 0 });
  assert.equal(evaluateNumericMetric(ordinary, [], "2026-09-11").value, null);
  const rolling = metric({ id: "rolling-sum", aggregate: "sum", window: { kind: "rolling-days", days: 7 }, baseline: 100 });
  assert.equal(evaluateNumericMetric(rolling, [], "2026-09-11").value, null);
});

test("sustain 按连续完整窗口判定，不把一次达标伪装为连续达标", () => {
  const source = records([
    ["2026-08-23", 65], ["2026-08-30", 66],
    ["2026-08-31", 68], ["2026-09-05", 70]
  ]);
  const evaluation = evaluateNumericMetric(metric({ window: { kind: "rolling-days", days: 7 }, sustain: 2 }), source, "2026-09-05");
  assert.equal(evaluation.value, 68);
  assert.equal(evaluation.coverageComplete, false);
  assert.equal(evaluation.strictSatisfied, false);
});

test("sample frequency 只派生到期记录动作，manual 永不到期", () => {
  const dailyMissing = evaluateNumericMetric(metric({ sampleFrequency: "daily" }), records([["2026-09-04", 69]]), "2026-09-05");
  const dailyDone = evaluateNumericMetric(metric({ sampleFrequency: "daily" }), records([["2026-09-05", 69]]), "2026-09-05");
  const weeklyDone = evaluateNumericMetric(metric({ sampleFrequency: "weekly" }), records([["2026-09-01", 69]]), "2026-09-05");
  const manual = evaluateNumericMetric(metric({ sampleFrequency: "manual" }), [], "2026-09-05");
  assert.equal(dailyMissing.sampleDue, true);
  assert.equal(dailyDone.sampleDue, false);
  assert.equal(weeklyDone.sampleDue, false);
  assert.equal(manual.sampleDue, false);
});

test("record history 保持在 Markdown 且 metric rename 后仍按 stable ID 归属", () => {
  let content = "# 项目正文\n\n## 指标记录\n\n### 旧名称 <!-- sws:metric:metric-weight -->\n\n| 日期 | 数值 | 备注 |\n| --- | ---: | --- |\n| 2026-09-04 | 71.2 | 晨起 |\n\n# 项目日志\n";
  content = upsertProjectMetricRecord(content, { id: "metric-weight", name: "新名称" }, "2026-09-05", 70.5, "复测");
  content = upsertProjectMetricRecord(content, { id: "metric-weight", name: "再次改名" }, "2026-09-05", 70.1, "最终");
  const parsed = parseProjectMetricRecords(content);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].metricId, "metric-weight");
  assert.equal(parsed[1].value, 70.1);
  assert.equal(parsed[1].note, "最终");
  assert.equal((content.match(/2026-09-05/g) ?? []).length, 1);
});

test("legacy input/output 兼容映射但不破坏性写回", () => {
  const legacy = parseProjectMetricDefinitions({}, {
    input: { label: "阅读", current: 3, target: 10, unit: "章" },
    output: { label: "笔记", current: 2, target: 5, unit: "篇" }
  });
  assert.deepEqual(legacy.map((item) => item.id), ["metric-legacy-input", "metric-legacy-output"]);
  assert.ok(legacy.every((item) => item.legacy));
  assert.match(createMetricStableId(() => "ABC"), /^metric-abc$/);
});
