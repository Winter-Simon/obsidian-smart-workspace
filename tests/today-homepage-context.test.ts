import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildTodayFocusContext } from "../src/focus/today-context.ts";
import type { FocusSession, FocusSource } from "../src/focus/types.ts";

function focusSession(id: string, start: Date, seconds: number, source: FocusSource, note = ""): FocusSession {
  const startedAt = start.getTime();
  const endedAt = startedAt + seconds * 1000;
  return {
    schemaVersion: 1,
    id,
    startedAt,
    endedAt,
    status: "completed",
    subject: source.projectNameSnapshot || source.todoTitleSnapshot || id,
    source,
    plan: { mode: "stopwatch", classicMinutes: 25, focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 2, autoStartBreak: false, autoStartNextFocus: false },
    segments: [{ kind: "focus", startedAt, endedAt, plannedSeconds: null, actualSeconds: seconds, pauses: [] }],
    effectiveFocusSeconds: seconds,
    breakSeconds: 0,
    pausedSeconds: 0,
    pauseCount: 0,
    note,
    journal: { startLogged: true, endLogged: true }
  };
}

test("Today Focus context keeps global daily facts but resumes the selected project's latest note", () => {
  const sessions = [
    focusSession("a1", new Date(2026, 8, 20, 9, 0), 3700, { kind: "project", projectId: "A", projectNameSnapshot: "示例项目Ⅱ" }, "上午推进"),
    focusSession("b1", new Date(2026, 8, 20, 12, 0), 1800, { kind: "project", projectId: "B", projectNameSnapshot: "别的项目" }, "不应成为主线续接"),
    focusSession("a2", new Date(2026, 8, 20, 14, 0), 2400, { kind: "project", projectId: "A", projectNameSnapshot: "示例项目Ⅱ" }, "重温矩阵力学")
  ];
  const context = buildTodayFocusContext(sessions, "2026-09-20", { projectId: "A" });
  assert.equal(context.effectiveSeconds, 7900);
  assert.equal(context.sessionCount, 3);
  assert.equal(context.deepBlockCount, 1);
  assert.equal(context.latestMainlineNote, "重温矩阵力学");
});

test("Today Focus context can resume a Todo mainline without inventing project ownership", () => {
  const sessions = [
    focusSession("t1", new Date(2026, 8, 20, 10, 0), 1200, { kind: "todo", todoId: "T1", todoTitleSnapshot: "填报材料" }, "材料已整理到证明文件")
  ];
  const context = buildTodayFocusContext(sessions, "2026-09-20", { todoId: "T1" });
  assert.equal(context.latestMainlineNote, "材料已整理到证明文件");
});

test("Today homepage prototype keeps two-column owners while making mainline and maintenance explicit", () => {
  const workspace = readFileSync(new URL("../src/render/workspace.ts", import.meta.url), "utf8");
  const todos = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(workspace, /projectNextAction\(project\.projectTodos\)/);
  assert.match(workspace, /sws-mainline-heading-text/);
  assert.match(workspace, /sws-mainline-more/);
  assert.match(workspace, /openMainlineActionsMenu/);
  assert.match(workspace, /最近产出/);
  assert.doesNotMatch(workspace, /上次停在/);
  assert.match(workspace, /sws-mainline-live/);
  assert.match(workspace, /sws-focus-state-chip/);
  assert.match(workspace, /继续专注/);
  assert.match(todos, /smart-workspace-duty-column is-left/);
  assert.match(todos, /smart-workspace-duty-column is-right/);
  assert.match(todos, /sws-today-record-grid/);
  assert.match(styles, /\.smart-homepage-todo\.is-important/);
  assert.match(styles, /Today mainline: compact editorial workbench/);
  assert.match(styles, /\.sws-mainline-rail:not\(\.has-custom-background\) \.sws-mainline-backdrop \{ display: none; \}/);
});
