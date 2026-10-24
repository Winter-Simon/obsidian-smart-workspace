import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { replaceTodoBlockDetails } from "../src/data/todo-edit.ts";
import { parseTodayTodosCore } from "../src/data/todo-parse.ts";
import { defaultReminderForTodo, reminderDraftFromValue, serializeReminderDraft } from "../src/data/todo-reminder.ts";
import { buildMetricTimeSeries, evaluateNumericMetric, type NumericMetricDefinition, type NumericMetricRecord } from "../src/data/project-metrics.ts";

const file = { path: "日记/2026-09-09.md", basename: "2026-09-09" } as any;

test("0.12.9 rich editor atomically replaces child draft while preserving stable and source metadata", () => {
  const source = [
    "# 待办",
    "- [ ] 父项 <!-- sws-todo:P -->",
    "    <small>任务描述：旧</small>",
    "    - [x] 保留 <!-- user-note --> <!-- sws-todo:C1 --> <!-- sws-source:keep -->",
    "    - [ ] 删除 <!-- sws-todo:C2 -->",
    "    - 提醒时间：2026-09-09 09:00"
  ].join("\n");
  const todo = parseTodayTodosCore(source, "# 待办", file)[0]!;
  const updated = replaceTodoBlockDetails(source, todo.line, {
    title: "父项新", description: "新", quantity: null, reminderAt: "2026-09-09 10:00", important: false,
    children: [
      { stableId: "C1", title: "保留新", quantity: null, completed: true, depth: 1 },
      { title: "新增", quantity: { current: 0, total: 3, unit: "次" }, completed: false, depth: 1 }
    ]
  }, "P", () => "C3");
  assert.match(updated, /保留新 <!-- user-note --> <!-- sws-todo:C1 --> <!-- sws-source:keep -->/);
  assert.match(updated, /新增:0\/3次 <!-- sws-todo:C3 -->/);
  assert.doesNotMatch(updated, /sws-todo:C2/);
  assert.equal(parseTodayTodosCore(updated, "# 待办", file)[0]!.children.length, 2);
});

test("reminder draft uses existing value then schedule/path and never invents now plus one hour", () => {
  const base = { file, scheduleDate: "2026-09-12", reminderAt: "" } as any;
  assert.deepEqual(defaultReminderForTodo(base, { diaryFolder: "日记", today: "2026-09-09" }), { date: "2026-09-12", time: "" });
  assert.deepEqual(defaultReminderForTodo({ ...base, scheduleDate: "" }, { diaryFolder: "日记", today: "2026-09-08" }), { date: "2026-09-09", time: "" });
  assert.deepEqual(defaultReminderForTodo({ ...base, reminderAt: "2026-09-10 07:45" }, { diaryFolder: "日记" }), { date: "2026-09-10", time: "07:45" });
  assert.deepEqual(reminderDraftFromValue("2026-09-10 07:45"), { date: "2026-09-10", time: "07:45" });
  assert.equal(serializeReminderDraft({ date: "2026-09-10", time: "" }), null);
});

function metric(overrides: Partial<NumericMetricDefinition> = {}): NumericMetricDefinition {
  return {
    id: "m", name: "体重", dataKind: "record", unit: "kg", required: true, current: null,
    aggregate: "average", window: { kind: "rolling-days", days: 3 }, comparator: "<=", target: 70,
    targetMax: null, sustain: 1, sampleFrequency: "daily", legacy: false, ...overrides
  };
}

const records: NumericMetricRecord[] = [
  ["2026-09-05", 74], ["2026-09-07", 72], ["2026-09-08", 71], ["2026-09-09", 70]
].map(([date, value], line) => ({ metricId: "m", date: String(date), value: Number(value), note: line === 3 ? "晨起" : "", line }));

test("shared metric series matches completion evaluator and missing dates are not zero-filled", () => {
  const definition = metric();
  const series = buildMetricTimeSeries(definition, records, 30, "2026-09-09");
  const evaluation = evaluateNumericMetric(definition, records, "2026-09-09");
  assert.equal(series.raw.length, 4);
  assert.deepEqual(series.raw.map((point) => point.date), ["2026-09-05", "2026-09-07", "2026-09-08", "2026-09-09"]);
  assert.equal(series.currentJudgedValue, 71);
  assert.equal(series.judged.at(-1)?.value, evaluation.value);
  assert.deepEqual(series.target, { kind: "line", value: 70 });
  assert.equal(series.raw.at(-1)?.note, "晨起");
});

test("latest judgment collapses duplicate series and between produces a target band", () => {
  const latest = buildMetricTimeSeries(metric({ aggregate: "latest" }), records, 7, "2026-09-09");
  assert.equal(latest.judgedEqualsRaw, true);
  assert.deepEqual(latest.judged, []);
  const between = buildMetricTimeSeries(metric({ comparator: "between", target: 68, targetMax: 72 }), records, "all", "2026-09-09");
  assert.deepEqual(between.target, { kind: "band", min: 68, max: 72 });
});

test("render contracts expose Calendar live pointer reorder, Dispatch transfer reuse, correction locks and conditional Data tab", async () => {
  const [calendar, dispatch, main, dossier, styles] = await Promise.all([
    readFile(new URL("../src/render/calendar.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/dossier.ts", import.meta.url), "utf8"),
    readFile(new URL("../styles.css", import.meta.url), "utf8")
  ]);
  assert.match(calendar, /attachQueueLiveDrag/);
  assert.match(calendar, /calendarFilter !== "all"/);
  assert.match(calendar, /motion: "none"/);
  assert.match(calendar, /修正历史/);
  assert.match(dispatch, /plugin\.transferCalendarTodo/);
  assert.match(dispatch, /移到明天/);
  assert.match(main, /calendarCorrectionDate = null/);
  assert.match(main, /todo\.source !== "ordinary"/);
  assert.match(dossier, /\["总览", "思论", "数据", "历史"\]/);
  assert.match(dossier, /buildMetricTimeSeries/);
  assert.match(dossier, /原始记录/);
  assert.match(styles, /prefers-reduced-motion[\s\S]*sws-project-data-tooltip/);
  assert.doesNotMatch(styles, /sws-project-mini-trends|sws-project-trends-toggle/);
});
