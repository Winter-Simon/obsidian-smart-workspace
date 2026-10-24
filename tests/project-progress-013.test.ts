import test from "node:test";
import assert from "node:assert/strict";
import { calculateProjectOverallProgress, parseProjectTodoMarkdown, projectTodoItemProgress, projectTodoProgress, setProjectTodoItemCompletion } from "../src/data/project-progress.ts";
import { evaluateNumericMetric, metricIsMaintenance, metricRawProgress, type NumericMetricDefinition, type NumericMetricRecord } from "../src/data/project-metrics.ts";

function metric(overrides: Partial<NumericMetricDefinition> = {}): NumericMetricDefinition {
  return {
    id: "m", name: "指标", dataKind: "record", unit: "", required: true, current: null,
    aggregate: "latest", window: { kind: "all-history" }, comparator: ">=", target: 100,
    targetMax: null, sustain: 1, sampleFrequency: "manual", legacy: false,
    baseline: 0, weight: 1, needsBaselineConfirmation: false, ...overrides
  };
}

function records(values: Array<[string, number]>, metricId = "m"): NumericMetricRecord[] {
  return values.map(([date, value], line) => ({ metricId, date, value, note: "", line }));
}

test("metric progress follows comparator target-set distance for higher, lower and band goals", () => {
  assert.equal(metricRawProgress(metric({ baseline: 50, target: 100, comparator: ">=" }), 75), 50);
  assert.equal(metricRawProgress(metric({ baseline: 110, target: 90, comparator: "<=" }), 100), 50);
  assert.equal(metricRawProgress(metric({ baseline: 120, target: 80, targetMax: 100, comparator: "between" }), 110), 50);
  assert.equal(metricRawProgress(metric({ baseline: 120, target: 80, targetMax: 100, comparator: "between" }), 95), 100);
  assert.equal(metricRawProgress(metric({ baseline: 120, target: 80, targetMax: 100, comparator: "between" }), 70), 50);
  assert.equal(evaluateNumericMetric(metric(), records([["2026-09-10", -20]]), "2026-09-10").contribution, 0);
  const overshoot = evaluateNumericMetric(metric(), records([["2026-09-10", 125]]), "2026-09-10");
  assert.equal(overshoot.rawProgress, 100);
  assert.equal(overshoot.contribution, 100);
});

test("baseline already in target is maintenance: satisfied is 100 and regression is 0", () => {
  const lowerIsBetter = metric({ baseline: 52, target: 60, comparator: "<=" });
  assert.equal(metricIsMaintenance(lowerIsBetter), true);
  assert.equal(metricRawProgress(lowerIsBetter, 52), 100);
  assert.equal(metricRawProgress(lowerIsBetter, 24), 100);
  assert.equal(metricRawProgress(lowerIsBetter, 70), 0);

  const higherIsBetter = metric({ baseline: 100, target: 90, comparator: ">=" });
  assert.equal(metricIsMaintenance(higherIsBetter), true);
  assert.equal(metricRawProgress(higherIsBetter, 120), 100);
  assert.equal(metricRawProgress(higherIsBetter, 80), 0);

  const band = metric({ baseline: 90, target: 80, targetMax: 100, comparator: "between" });
  assert.equal(metricIsMaintenance(band), true);
  assert.equal(metricRawProgress(band, 95), 100);
  assert.equal(metricRawProgress(band, 110), 0);
  assert.equal(metricRawProgress(metric({ baseline: 10, target: 10 }), 10), 100);
  assert.equal(metricRawProgress(metric({ baseline: 10, target: 10 }), 9), 0);
});

test("rolling natural-day coverage is provisional and cannot strictly complete", () => {
  const rolling = metric({ baseline: 0, target: 5, aggregate: "average", window: { kind: "rolling-days", days: 7 } });
  const partial = evaluateNumericMetric(rolling, records([["2026-09-07", 5], ["2026-09-08", 5], ["2026-09-09", 5], ["2026-09-10", 5]]), "2026-09-10");
  assert.deepEqual(partial.coverage, { coveredDays: 4, requiredDays: 7 });
  assert.equal(partial.rawProgress, 100);
  assert.equal(partial.strictSatisfied, false);
  const full = evaluateNumericMetric(rolling, records(Array.from({ length: 7 }, (_, index) => [`2026-09-${String(index + 4).padStart(2, "0")}`, 5])), "2026-09-10");
  assert.equal(full.coverageComplete, true);
  assert.equal(full.strictSatisfied, true);
});

test("专注计划回归：两个 <= 指标都达标时整体进度是 100 而不是 50", () => {
  const zhihu = metric({ id: "zhihu", baseline: 52, target: 60, comparator: "<=", aggregate: "average", window: { kind: "rolling-days", days: 7 } });
  const bilibili = metric({ id: "bili", baseline: 110, target: 90, comparator: "<=", aggregate: "average", window: { kind: "rolling-days", days: 7 } });
  const dates = ["2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19", "2026-09-20", "2026-09-21"];
  const allRecords = [
    ...records(dates.map((date, index) => [date, [43, 40, 11, 16, 26, 13, 17][index]!] as [string, number]), "zhihu"),
    ...records(dates.map((date, index) => [date, [110, 190, 141, 48, 47, 30, 43][index]!] as [string, number]), "bili")
  ];
  const zhihuEvaluation = evaluateNumericMetric(zhihu, allRecords, "2026-09-21");
  const biliEvaluation = evaluateNumericMetric(bilibili, allRecords, "2026-09-21");
  const overall = calculateProjectOverallProgress([zhihuEvaluation, biliEvaluation], []);
  assert.equal(zhihuEvaluation.strictSatisfied, true);
  assert.equal(zhihuEvaluation.contribution, 100);
  assert.equal(biliEvaluation.strictSatisfied, true);
  assert.equal(biliEvaluation.contribution, 100);
  assert.equal(overall.metricBlock, 100);
  assert.equal(overall.value, 100);
});

test("top-level todo weights are equal and children cannot be bypassed by parent checkbox", () => {
  const items = parseProjectTodoMarkdown("# 项目待办\n\n- [x] 父项\n  - [x] 子一\n  - [ ] 子二\n- [x] 独立项\n");
  assert.equal(projectTodoItemProgress(items[0]), 50);
  assert.deepEqual(projectTodoProgress(items), { value: 75, completedTopLevel: 1, totalTopLevel: 2, satisfied: false });
});

test("adding an unfinished todo changes weighted progress only when the todo block was above zero", () => {
  const evaluation = evaluateNumericMetric(metric({ baseline: 0, target: 100 }), records([["2026-09-10", 97]]), "2026-09-10");
  const oneDone = parseProjectTodoMarkdown("- [x] 已完成");
  const oneDoneOnePending = parseProjectTodoMarkdown("- [x] 已完成\n- [ ] 新待办");
  const allPending = parseProjectTodoMarkdown("- [ ] 待办 A\n- [ ] 待办 B");
  const allPendingPlusOne = parseProjectTodoMarkdown("- [ ] 待办 A\n- [ ] 待办 B\n- [ ] 新待办");

  assert.ok(Math.abs(calculateProjectOverallProgress([evaluation], oneDone).value! - 97.9) < 1e-9);
  assert.ok(Math.abs(calculateProjectOverallProgress([evaluation], oneDoneOnePending).value! - 82.9) < 1e-9);
  assert.equal(calculateProjectOverallProgress([evaluation], allPendingPlusOne).value, calculateProjectOverallProgress([evaluation], allPending).value);
  assert.equal(calculateProjectOverallProgress([evaluation], allPending).todoBlock, 0);
});

test("project-level metric/todo weights directly control overall progress", () => {
  const evaluation = evaluateNumericMetric(metric({ baseline: 0, target: 100 }), records([["2026-09-10", 97]]), "2026-09-10");
  const todos = parseProjectTodoMarkdown("- [x] 已完成\n- [ ] 新待办");
  const defaultWeights = calculateProjectOverallProgress([evaluation], todos);
  const customWeights = calculateProjectOverallProgress([evaluation], todos, { metrics: 0.4, todos: 0.6 });

  assert.equal(defaultWeights.todoBlock, 50);
  assert.ok(Math.abs(defaultWeights.value! - 82.9) < 1e-9);
  assert.ok(Math.abs(customWeights.value! - 68.8) < 1e-9);
  assert.deepEqual(customWeights.effectiveWeights, { metrics: 0.4, todos: 0.6 });
});

test("project dossier todo toggles write the selected item and all descendants", () => {
  const content = "# 项目待办\n\n- [ ] 父项\n  - [ ] 子一\n  - [x] 子二\n- [ ] 独立项\n";
  const items = parseProjectTodoMarkdown(content);
  const completed = setProjectTodoItemCompletion(content, items[0]!, true);
  assert.match(completed, /- \[x\] 父项/);
  assert.match(completed, /- \[x\] 子一/);
  assert.match(completed, /- \[x\] 子二/);
  const undone = setProjectTodoItemCompletion(completed, items[0]!, false);
  assert.match(undone, /- \[ \] 父项/);
  assert.match(undone, /- \[ \] 子一/);
  assert.match(undone, /- \[ \] 子二/);
  assert.match(undone, /- \[ \] 独立项/);
});

test("overall defaults to metrics 70 todo 30 and normalizes a missing side", () => {
  const evaluation = evaluateNumericMetric(metric(), records([["2026-09-10", 50]]), "2026-09-10");
  const todos = parseProjectTodoMarkdown("- [x] 一\n- [ ] 二");
  assert.equal(calculateProjectOverallProgress([evaluation], todos).value, 50);
  assert.equal(calculateProjectOverallProgress([evaluation], []).value, 50);
  assert.equal(calculateProjectOverallProgress([], todos).value, 50);
  assert.equal(calculateProjectOverallProgress([], []).value, null);
});

test("仅有带初始值的必要累计指标且无记录时，项目整体进度为 0%", () => {
  const evaluation = evaluateNumericMetric(metric({ aggregate: "sum", baseline: 0, target: 592 }), [], "2026-09-11");
  const overall = calculateProjectOverallProgress([evaluation], []);
  assert.equal(evaluation.value, 0);
  assert.equal(evaluation.rawProgress, 0);
  assert.equal(overall.value, 0);
  assert.equal(overall.metricBlock, 0);
  assert.equal(overall.completionEligible, false);
});

test("running project needs at least one real completion condition", () => {
  const optional = evaluateNumericMetric(metric({ required: false, weight: 0 }), records([["2026-09-10", 100]]), "2026-09-10");
  assert.equal(calculateProjectOverallProgress([], []).completionEligible, false);
  assert.equal(calculateProjectOverallProgress([optional], []).completionEligible, false);
  assert.equal(calculateProjectOverallProgress([], parseProjectTodoMarkdown("- [x] 验收")).completionEligible, true);
});
