import test from "node:test";
import assert from "node:assert/strict";
import { shouldAnimateTodoMotion, todoMotionDeltas } from "../src/render/todo-motion.ts";
import { RenderInstrumentation } from "../src/data/render-instrumentation.ts";

test("Todo FLIP 只为 stable key 的真实位置变化生成 delta", () => {
  const before = new Map([
    ["a", { top: 0, left: 0 }],
    ["b", { top: 40, left: 0 }],
    ["gone", { top: 80, left: 0 }]
  ]);
  const after = new Map([
    ["b", { top: 0, left: 0 }],
    ["a", { top: 40, left: 0 }],
    ["new", { top: 80, left: 0 }]
  ]);
  assert.deepEqual(todoMotionDeltas(before, after), [
    { key: "b", x: 0, y: 40 },
    { key: "a", x: 0, y: -40 }
  ]);
});

test("Todo FLIP 对 unchanged / new / removed key 安全 no-op", () => {
  const rects = new Map([["same", { top: 10, left: 20 }]]);
  assert.deepEqual(todoMotionDeltas(rects, new Map([
    ["same", { top: 10, left: 20 }],
    ["new", { top: 50, left: 20 }]
  ])), []);
});

test("Dispatch Queue 的 Y-only FLIP 忽略横向几何抖动", () => {
  const before = new Map([
    ["vertical", { top: 10, left: 20 }],
    ["x-jitter", { top: 50, left: 20 }]
  ]);
  const after = new Map([
    ["vertical", { top: 30, left: 23 }],
    ["x-jitter", { top: 50, left: 24 }]
  ]);
  assert.deepEqual(todoMotionDeltas(before, after, { axis: "y" }), [
    { key: "vertical", x: 0, y: -20 }
  ]);
  assert.deepEqual(todoMotionDeltas(before, after, { axis: "xy" }), [
    { key: "vertical", x: -3, y: -20 },
    { key: "x-jitter", x: -4, y: 0 }
  ]);
});

test("Todo FLIP reduced-motion 路径不依赖 transform 动画", () => {
  assert.equal(shouldAnimateTodoMotion(true), false);
  assert.equal(shouldAnimateTodoMotion(false), true);
});

test("Todo completion settles immediately without exit or compaction animation", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  const motion = await readFile(new URL("../src/render/todo-motion.ts", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.doesNotMatch(source, /animateTodoCompletionExit|TODO_COMPLETION_COMPACT_MS|cancelTodoCompletionExit/);
  assert.doesNotMatch(motion, /is-completion-exiting|TODO_COMPLETION_EXIT_MS/);
  assert.doesNotMatch(styles, /is-completion-exiting/);
  const begin = source.indexOf('checkbox.addEventListener("change", async');
  const block = source.slice(begin, source.indexOf("const children = todo.children", begin));
  assert.ok(block.indexOf("onCompletionSettled?.(row, todo, requested)") < block.indexOf("await plugin.completeTodo"));
  assert.match(block, /onCompletionSettled\?\.\(row, todo, priorComplete\)/);
});

test("Todo interaction instrumentation records input, persistence and patch timing", () => {
  const timing = new RenderInstrumentation();
  const generation = timing.beginTodoInteraction(10);
  timing.markTodoPersisted(generation, 25);
  timing.markTodoPatchStart(generation, 30);
  timing.markTodoPatchEnd(generation, 54);
  assert.deepEqual(timing.todoInteractionSnapshot(), [{
    generation, inputAt: 10, persistedAt: 25, patchStartedAt: 30, patchEndedAt: 54,
    inputToPersistMs: 15, inputToPatchEndMs: 44
  }]);
});

test("Todo renderer 使用 stable todo key 而不是数组 index", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  const calendar = await readFile(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.match(source, /row\.dataset\.swsTodoKey = queueTodoKey\(todo\)/);
  assert.match(source, /function queueTodoKey[\s\S]*todo\.stableId/);
  assert.match(calendar, /row\.dataset\.swsTodoKey = todo\.stableId/);
  assert.match(source, /row\.dataset\.swsTodoKey = child\.stableId/);
  assert.match(calendar, /row\.dataset\.swsTodoKey = child\.stableId/);
});

test("Todo completion keeps same-frame optimistic feedback and rollback", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  assert.match(source, /todoTitle\.toggleClass\("smart-homepage-done", requested\)/);
  assert.match(source, /childTitle\.toggleClass\("smart-homepage-done", requested\)/);
  assert.match(source, /catch \(error\) \{[\s\S]*checkbox\.checked = priorComplete;[\s\S]*onCompletionSettled\?\.\(row, todo, priorComplete\)/);
});

test("Todo completion settles locally before persisting, with rollback and no full-page replacement", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  const main = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
  const completeMethod = main.slice(main.indexOf("async completeTodo("), main.indexOf("async openJourneyModal", main.indexOf("async completeTodo(")));
  assert.match(completeMethod, /await setTodayTodoCompleted/);
  assert.match(completeMethod, /markTodoPersisted\(timing\)/);
  assert.match(completeMethod, /invalidateCalendarData\(todo\.file\.path\)/);
  assert.match(completeMethod, /scheduleTodayTodoSecondaryRefresh\(\)/);
  assert.doesNotMatch(completeMethod, /refreshHomepageModules/);
  assert.match(source, /onCompletionSettled\?\.\(row, todo, requested\)/);
  assert.doesNotMatch(source, /if \(plugin\.settings\.hideCompletedTodos\) row\.remove\(\)/);
  assert.match(source, /insertByRank\(ensureCompletedDetails\(\), row, todo\.important\)/);
});

test("Todo secondary dispatch refresh is deferred and never replaces the Today module", async () => {
  const { readFile } = await import("node:fs/promises");
  const main = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
  const start = main.indexOf("private scheduleTodayTodoSecondaryRefresh");
  const end = main.indexOf("private async performModuleRefresh", start);
  const secondary = main.slice(start, end);
  assert.match(secondary, /window\.setTimeout\([\s\S]*?, 0\)/);
  assert.match(secondary, /loadProjectDispatchData\(this\.app, this\.settings\)/);
  assert.match(secondary, /this\.cacheDispatchData\(dispatch\)/);
  assert.match(secondary, /patchFeedbackStrip/);
  assert.doesNotMatch(secondary, /refreshHomepageModules|replaceWith|renderDispatchModule/);
});

test("Todo reorder retains a separate transform-only FLIP motion", async () => {
  const { readFile } = await import("node:fs/promises");
  const motion = await readFile(new URL("../src/render/todo-motion.ts", import.meta.url), "utf8");
  assert.match(motion, /duration = options\.duration \?\? 160/);
  assert.match(motion, /removeProperty\("transform"\)/);
});
