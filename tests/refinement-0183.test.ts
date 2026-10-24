import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { calculateStreakStatus, isStreakQualified } from "../src/feedback/streak.ts";
import { gradeForScore } from "../src/feedback/daily-outcome.ts";

test("v0.18.3 Grade mapper covers the confirmed SABCD+/- boundaries", () => {
  const expected: Array<[number, string]> = [
    [100, "S"], [95, "S"], [94, "A+"], [90, "A+"], [89, "A"], [85, "A"], [84, "A-"], [80, "A-"],
    [79, "B+"], [75, "B+"], [74, "B"], [70, "B"], [69, "B-"], [65, "B-"], [64, "C+"], [60, "C+"],
    [59, "C"], [50, "C"], [49, "C-"], [40, "C-"], [39, "D"], [0, "D"]
  ];
  expected.forEach(([score, grade]) => assert.equal(gradeForScore(score), grade));
  assert.equal(isStreakQualified(64.999, true), false);
  assert.equal(isStreakQualified(65, true), true);
});

test("Today presentation is one queue and Status Rail uses stable local patch keys", async () => {
  const [todos, workspace, modals, diary] = await Promise.all([
    readFile(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/render/workspace.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/actions/modals.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/data/diary.ts", import.meta.url), "utf8")
  ]);
  assert.match(todos, /title: "今日待办"/);
  assert.match(todos, /const activeTodos = \[\.\.\.keyTodos, \.\.\.ordinaryTodos\]/);
  assert.doesNotMatch(todos, /sectionContext|sourceLabel\(plugin, todo/);
  assert.match(todos, /showProgress: false/);
  assert.match(workspace, /sws-today-status-rail/);
  assert.match(workspace, /text: "评分", cls: "sws-feedback-label"/);
  assert.match(workspace, /sws-today-grade-indicator/);
  assert.doesNotMatch(workspace, /sws-streak-flame/);
  assert.doesNotMatch(workspace, /cls: "sws-streak-days"/);
  assert.match(workspace, /renderTodayProgress/);
  assert.doesNotMatch(workspace, /text: "完成度"/);
  assert.match(workspace, /今日进度 \$\{value\}%/);
  assert.doesNotMatch(workspace, /今日战果|守成/);
  assert.match(todos, /if \(input\.value\.trim\(\)\) void submit\(\);[\s\S]*plugin\.openTodoModal\(\)/);
  assert.match(modals, /class TodayTodoCreateModal/);
  assert.match(modals, /不重复/);
  assert.match(modals, /每日/);
  assert.match(modals, /每周/);
  assert.match(modals, /自定义/);
  assert.match(diary, /appendTodoDetails/);
});

test("Historical Streak uses one rule and consecutive calendar dates", () => {
  const status = calculateStreakStatus([
    { date: "2026-09-08", progress: 65, journalComplete: true },
    { date: "2026-09-09", progress: 100, journalComplete: false },
    { date: "2026-09-10", progress: 68, journalComplete: true },
    { date: "2026-09-11", progress: 64, journalComplete: true },
    { date: "2026-09-12", progress: 77, journalComplete: true }
  ], "2026-09-12");
  assert.equal(status.current, 1);
  assert.equal(status.best, 1);
  assert.equal(status.total, 3);
});
