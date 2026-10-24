import test from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { createDailySidecar, dailySidecarPath, readDailySidecar } from "../src/data/daily-sidecar.ts";
import { readDailyTodoInstances } from "../src/data/daily-todo-store.ts";
import { setTodayTodoCompleted, setTodayTodoQuantity } from "../src/data/diary.ts";
import { calculateTodayProgress, defaultTodayProgressWeights } from "../src/feedback/today-progress.ts";
import { buildTodayScoreItems } from "../src/data/today-score.ts";
import { childProgress, finishCompletionGroup, groupCompletionState, restoreCompletionGroup } from "../src/data/todo-completion.ts";
import type { HabitDefinition } from "../src/data/habits.ts";
import type { DailyTodo } from "../src/data/daily-sidecar.ts";

const date = "2026-10-19";
const diary = `日记/${date}.md`;
const settings = { diaryFolder: "日记", todoHeading: "# 待办" } as never;
const habit: HabitDefinition = {
  taskId: "EXERCISE", currentName: "每日锻炼", createdAt: date, effectiveFrom: date,
  status: "active", archivedAt: "", historicalNames: [], activePeriods: [{ from: date, to: "" }]
};

function fixture() {
  const root = createDailySidecar(date, diary);
  const exercise: DailyTodo = {
    id: "EXERCISE-TODO", title: "每日锻炼", completed: true, important: false,
    description: "", reminderAt: "", quantity: null, source: "daily-template",
    dailyTaskId: "EXERCISE", linkedProjectId: "", estimatedMinutes: null, finance: null,
    children: [
      { id: "SQUATS", title: "深蹲", completed: false, quantity: { current: 4, total: 30, unit: "次" }, depth: 1 },
      { id: "CARDIO", title: "有氧运动", completed: false, quantity: null, depth: 1 },
      { id: "CRUNCH", title: "卷腹", completed: false, quantity: { current: 0, total: 200, unit: "次" }, depth: 1 },
      { id: "PUSH", title: "俯卧撑", completed: false, quantity: { current: 0, total: 150, unit: "次" }, depth: 1 }
    ]
  };
  root.dailyTodos.push(exercise);
  const files = new Map<string, string>([[dailySidecarPath(date), JSON.stringify(root)]]);
  const adapter = {
    exists: async (p: string) => files.has(p),
    read: async (p: string) => files.get(p) ?? "",
    write: async (p: string, value: string) => { files.set(p, value); },
    mkdir: async () => {},
    list: async () => ({ files: [], folders: [] })
  };
  const app = { vault: { adapter, getAbstractFileByPath: () => null } } as unknown as App;
  const current = async () => (await readDailyTodoInstances(app, settings, date))[0]!;
  const saved = async () => (await readDailySidecar(app, date))!.dailyTodos[0]!;
  const progress = async () => calculateTodayProgress(buildTodayScoreItems([await current()], [habit], date), defaultTodayProgressWeights()).value;
  return { app, current, saved, progress };
}

test("legacy checked parent cannot hide four unfinished exercise children", async () => {
  const f = fixture();
  const todo = await f.current();
  assert.equal(todo.completed, false);
  assert.equal(groupCompletionState(todo.children), "partial");
  assert.ok(await f.progress() < 100);
});

test("one atomic bulk completion fills quantity leaves, reaches 100%, and undo restores original numbers", async () => {
  const f = fixture();
  const before = (await f.saved()).children;
  await setTodayTodoCompleted(f.app, settings, await f.current(), true);
  const completed = await f.saved();
  assert.equal(completed.completed, true);
  assert.equal(groupCompletionState(completed.children), "complete");
  assert.deepEqual(completed.children.map(x => x.quantity?.current), [30, undefined, 200, 150]);
  assert.equal(await f.progress(), 100);
  assert.deepEqual(completed.bulkCompletionUndo?.children.map(x => x.quantity?.current), [4, undefined, 0, 0]);
  // A real reload must recover the snapshot from journal/sidecar, not a UI-only map.
  await setTodayTodoCompleted(f.app, settings, await f.current(), false);
  const restored = await f.saved();
  assert.deepEqual(restored.children.map(x => x.quantity?.current), before.map(x => x.quantity?.current));
  assert.equal(restored.completed, false);
  assert.equal(restored.bulkCompletionUndo, undefined);
  assert.ok(await f.progress() < 100);
});

test("later manual quantity edit invalidates undo snapshot; reopen never erases newly recorded work", async () => {
  const f = fixture();
  await setTodayTodoCompleted(f.app, settings, await f.current(), true);
  const owner = await f.current();
  await setTodayTodoQuantity(f.app, settings, owner.file, {
    id: "SQUATS", taskText: "深蹲", depth: 1, lineHint: 0
  }, 12, 30);
  const edited = await f.saved();
  assert.equal(edited.bulkCompletionUndo, undefined);
  await assert.rejects(async () => setTodayTodoCompleted(f.app, settings, await f.current(), false), /没有可撤销|逐项调整/);
  assert.equal((await f.saved()).children[0].quantity?.current, 12);
});

test("refuse unsafe undo after child identity changes", () => {
  const children = [{ id: "A", completed: false, quantity: { current: 3, total: 5, unit: "" } }];
  const snapshot = finishCompletionGroup(children, "2026-10-19T08:00:00Z");
  children[0].id = "CHANGED";
  assert.throws(() => restoreCompletionGroup(children, snapshot), /子任务已变化/);
  assert.equal(children[0].quantity?.current, 5);
  assert.equal(childProgress({ completed: false, quantity: { current: 2, total: 4, unit: "" } }), .5);
});

test("nested intermediates never double-count in parent tri-state", () => {
  const flat = [
    { id: "SECTION", depth: 1, completed: false, quantity: null },
    { id: "LEAF-A", depth: 2, completed: true, quantity: null },
    { id: "LEAF-B", depth: 2, completed: false, quantity: { current: 2, total: 4, unit: "次" } }
  ];
  assert.equal(groupCompletionState(flat), "partial");
  flat[2].quantity!.current = 4;
  assert.equal(groupCompletionState(flat), "complete");
});
