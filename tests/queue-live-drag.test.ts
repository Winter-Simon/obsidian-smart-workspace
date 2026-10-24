import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  QUEUE_DRAG_THRESHOLD_PX,
  queueAutoScrollVelocity,
  queueDragDistanceExceeded,
  queueDropPlan,
  queueInsertionIndex,
  queueSiblingTranslations
} from "../src/render/queue-live-drag.ts";

test("drag threshold preserves clicks until a real 5px movement", () => {
  assert.equal(QUEUE_DRAG_THRESHOLD_PX, 5);
  assert.equal(queueDragDistanceExceeded(10, 10, 13, 13), false);
  assert.equal(queueDragDistanceExceeded(10, 10, 13, 14), true);
});

test("variable-height row midpoints determine the final insertion index", () => {
  const midpoints = [20, 70, 155, 260];
  assert.equal(queueInsertionIndex(69, midpoints, 1), 1);
  assert.equal(queueInsertionIndex(156, midpoints, 1), 2);
  assert.equal(queueInsertionIndex(999, midpoints, 1), 3);
  assert.equal(queueInsertionIndex(-20, midpoints, 3), 0);
});

test("only crossed same-group siblings make a dragged-height visual slot", () => {
  assert.deepEqual(queueSiblingTranslations(5, 1, 4, 73), [0, 0, -73, -73, -73]);
  assert.deepEqual(queueSiblingTranslations(5, 4, 1, 73), [0, 73, 73, 73, 0]);
  assert.deepEqual(queueSiblingTranslations(5, 2, 2, 73), [0, 0, 0, 0, 0]);
});

test("drop plan resolves one canonical before/after mutation", () => {
  const items = ["A", "B", "C", "D"];
  assert.deepEqual(queueDropPlan(items, 1, 3), { target: "D", placement: "after" });
  assert.deepEqual(queueDropPlan(items, 3, 1), { target: "B", placement: "before" });
  assert.equal(queueDropPlan(items, 2, 2), null);
});

test("edge auto-scroll is bounded and quiet in the viewport center", () => {
  assert.equal(queueAutoScrollVelocity(200, 100, 500), 0);
  assert.equal(queueAutoScrollVelocity(100, 100, 500), -18);
  assert.equal(queueAutoScrollVelocity(500, 100, 500), 18);
  assert.ok(queueAutoScrollVelocity(130, 100, 500) < 0);
  assert.ok(queueAutoScrollVelocity(470, 100, 500) > 0);
});

test("controller integration keeps interactions, groups, lifecycle and FLIP responsibilities separate", async () => {
  const controller = await readFile(new URL("../src/render/queue-live-drag.ts", import.meta.url), "utf8");
  const todos = await readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  const homepage = await readFile(new URL("../src/render/homepage.ts", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

  for (const excluded of ["input", "button", "select", "textarea", "a", "summary", "details", "contenteditable", "smart-workspace-quantity-controls", "smart-homepage-subtodo"]) {
    assert.match(controller, new RegExp(excluded));
  }
  assert.match(controller, /pointerType\s*!==\s*"touch"/);
  assert.match(controller, /row\.setPointerCapture/);
  assert.match(controller, /pointercancel/);
  assert.match(controller, /keyEvent\.key\s*!==\s*"Escape"/);
  assert.match(controller, /requestAnimationFrame\(autoScrollFrame\)/);
  assert.equal((controller.match(/options\.onCommit\(/g) ?? []).length, 1, "一次 session 只有一个 canonical commit callsite");

  assert.match(todos, /aria-label[^\n]*拖动排序|dragLabel/);
  assert.match(todos, /const activeTodos = \[\.\.\.keyTodos, \.\.\.ordinaryTodos\]/);
  assert.match(todos, /entries:\s*activeTodos/);
  assert.match(todos, /title: "今日待办"/);
  assert.doesNotMatch(todos, /setText\("执行序列"\)/);

  assert.match(css, /\.smart-workspace-duty-section-title\.is-queue-divider/);
  assert.match(css, /\.smart-homepage-todo\.is-queue-dragging/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*is-queue-live-dragging/);
  assert.match(homepage, /animateTodoReorder, captureTodoRects/);
  assert.match(todos, /placeTodoInQueue\(moving, target, placement, \{ motion: "none" \}\)/);
  assert.equal((todos.match(/placeTodoInQueue\(moving, target, placement, \{ motion: "none" \}\)/g) ?? []).length, 1);
  assert.match(homepage, /todoRefreshMotionAxis\(options, "y"\)/);
  assert.match(homepage, /animateTodoReorder\(fresh, before, \{ axis: motionAxis \}\)/);
  assert.match(homepage, /todoRefreshMotionAxis\(options, "xy"\)/);
  assert.doesNotMatch(todos, /sourceLabel\(plugin, todo, sectionContext\)/);
  assert.match(todos, /showQueueDragHandle/);
  assert.match(todos, /pointer: coarse/);
});
