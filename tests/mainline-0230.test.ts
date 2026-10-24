import assert from "node:assert/strict";
import test from "node:test";
import { mainlineTargetForProjectAction, mainlineTargetForTodo, matchesMainlineProjectAction, matchesMainlineTodo, resolveTodayMainline } from "../src/data/mainline.ts";
import { normalizeDailyMainlineTarget } from "../src/data/daily-sidecar.ts";

test("0.23 Today mainline stores only an identity pointer and projects existing Todo/project/week facts", () => {
  const todo = { stableId: "todo-1", file: { path: "日记/2026-09-17.md" }, text: "完成角动量章节重构", completed: false, linkedProjectId: "project-1" } as any;
  const projects = [{ stableId: "project-1", name: "高等量子力学系统学习" }] as any;
  const weeklyPlan = { weekStart: "2026-09-14", entries: [{ projectId: "project-1", outcome: "完成第一阶段讲义 + 例题 + 测试", state: "active" }] } as any;
  const target = mainlineTargetForTodo(todo, "2026-09-17T10:00:00.000Z");
  assert.deepEqual(target, { kind: "todo", todoId: "todo-1", filePath: "日记/2026-09-17.md", selectedAt: "2026-09-17T10:00:00.000Z" });
  assert.equal(matchesMainlineTodo(target!, todo), true);
  assert.deepEqual(resolveTodayMainline(target!, [todo], [], projects, weeklyPlan), {
    ref: target,
    title: "完成角动量章节重构",
    completed: false,
    projectId: "project-1",
    projectName: "高等量子力学系统学习",
    weeklyOutcome: "完成第一阶段讲义 + 例题 + 测试"
  });
});

test("0.23 Today mainline can point at an existing project action without copying its truth", () => {
  const action = { id: "action-1", projectId: "project-1", projectName: "磁性传感器研究", title: "整理实验结果", metricName: "位移误差", status: "pending" } as any;
  const target = mainlineTargetForProjectAction(action, "2026-09-17T11:00:00.000Z");
  assert.equal(matchesMainlineProjectAction(target, action), true);
  const projection = resolveTodayMainline(target, [], [action], [{ stableId: "project-1", name: "磁性传感器研究" }] as any, { weekStart: "2026-09-14", entries: [] } as any);
  assert.equal(projection?.title, "位移误差");
  assert.equal(projection?.projectName, "磁性传感器研究");
  assert.equal(resolveTodayMainline({ ...target, actionId: "missing" }, [], [action], [], { weekStart: "2026-09-14", entries: [] } as any), null);
});

test("0.23 daily mainline normalization rejects stale or malformed identities", () => {
  assert.deepEqual(normalizeDailyMainlineTarget({ kind: "project-action", actionId: "a", selectedAt: "2026-09-17T12:00:00.000Z" }), { kind: "project-action", actionId: "a", selectedAt: "2026-09-17T12:00:00.000Z" });
  assert.equal(normalizeDailyMainlineTarget({ kind: "todo", todoId: "x", filePath: "", selectedAt: "2026-09-17T12:00:00.000Z" }), undefined);
  assert.equal(normalizeDailyMainlineTarget({ kind: "todo", todoId: "x", filePath: "日记/a.md", selectedAt: "broken" }), undefined);
});
