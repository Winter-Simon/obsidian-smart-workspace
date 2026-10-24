import test from "node:test";
import assert from "node:assert/strict";
import { buildWeeklyFeedbackProjection } from "../src/data/weekly-feedback.ts";
import type { DailyCloseSnapshot } from "../src/data/daily-sidecar.ts";
import type { WeeklyPlan } from "../src/data/weekly-focus.ts";

const plan: WeeklyPlan = {
  weekStart: "2026-09-14",
  entries: [
    { projectId: "p1", outcome: "完成传播子基础", state: "active", createdAt: "2026-09-15T08:00:00.000Z", updatedAt: "2026-09-15T08:00:00.000Z" },
    { projectId: "p2", outcome: "推进论文", state: "active", createdAt: "2026-09-18T08:00:00.000Z", updatedAt: "2026-09-18T08:00:00.000Z" }
  ]
};

function closeSnapshot(overrides: Partial<DailyCloseSnapshot>): DailyCloseSnapshot {
  return {
    closedAt: "2026-09-17T22:00:00.000Z",
    perfectClose: false,
    outcome: {} as DailyCloseSnapshot["outcome"],
    todayProgress: {} as DailyCloseSnapshot["todayProgress"],
    statistics: {} as DailyCloseSnapshot["statistics"],
    guard: {} as DailyCloseSnapshot["guard"],
    ...overrides
  };
}

test("weekly feedback 优先使用人工结果并保留同项目历史下一步", () => {
  const projection = buildWeeklyFeedbackProjection(plan, [{
    date: "2026-09-17",
    closeSnapshot: closeSnapshot({
      resultNote: "传播子已理顺，resolvent 还需继续。",
      mainline: { sourceKind: "project-action", title: "传播子基础", completed: true, projectId: "p1", weeklyOutcome: "旧版本承诺文本" },
      nextAction: { projectId: "p1", projectName: "量子力学", title: "Green 函数解析结构" }
    })
  }]);
  assert.deepEqual(projection.get("p1"), [{
    date: "2026-09-17", projectId: "p1", text: "传播子已理顺，resolvent 还需继续。", kind: "result", nextAction: "Green 函数解析结构"
  }]);
});

test("weeklyOutcome 是强历史证据，不要求和后来编辑过的承诺文本一致", () => {
  const projection = buildWeeklyFeedbackProjection(plan, [{
    date: "2026-09-14",
    closeSnapshot: closeSnapshot({
      closedAt: "2026-09-14T22:00:00.000Z",
      mainline: { sourceKind: "todo", title: "早期推进", completed: false, projectId: "p1", weeklyOutcome: "收卷时的旧承诺" }
    })
  }]);
  assert.equal(projection.get("p1")?.[0]?.text, "推进 · 早期推进");
});

test("缺少 weeklyOutcome 时只在 commitment 已经创建后归属，后来列入本周不会追溯吸附", () => {
  const projection = buildWeeklyFeedbackProjection(plan, [
    { date: "2026-09-14", closeSnapshot: closeSnapshot({ closedAt: "2026-09-14T22:00:00.000Z", mainline: { sourceKind: "todo", title: "过早快照", completed: false, projectId: "p1" } }) },
    { date: "2026-09-16", closeSnapshot: closeSnapshot({ closedAt: "2026-09-16T22:00:00.000Z", mainline: { sourceKind: "todo", title: "有效快照", completed: true, projectId: "p1" } }) },
    { date: "2026-09-17", closeSnapshot: closeSnapshot({ mainline: { sourceKind: "todo", title: "论文推进", completed: false, projectId: "p2" } }) }
  ]);
  assert.deepEqual(projection.get("p1")?.map((item) => item.text), ["完成 · 有效快照"]);
  assert.equal(projection.has("p2"), false);
});

test("只投影本周七日窗口、已有 commitment 和可证明的主线项目", () => {
  const projection = buildWeeklyFeedbackProjection(plan, [
    { date: "2026-09-13", closeSnapshot: closeSnapshot({ mainline: { sourceKind: "todo", title: "上周", completed: true, projectId: "p1", weeklyOutcome: "x" } }) },
    { date: "2026-09-20", closeSnapshot: closeSnapshot({ mainline: { sourceKind: "todo", title: "周日", completed: false, projectId: "p1", weeklyOutcome: "x" }, nextAction: { projectId: "other", projectName: "别的项目", title: "不应显示" } }) },
    { date: "2026-09-21", closeSnapshot: closeSnapshot({ mainline: { sourceKind: "todo", title: "下周", completed: true, projectId: "p1", weeklyOutcome: "x" } }) },
    { date: "2026-09-17", closeSnapshot: closeSnapshot({ mainline: { sourceKind: "todo", title: "未知项目", completed: true, projectId: "missing", weeklyOutcome: "x" } }) }
  ]);
  assert.deepEqual(projection.get("p1"), [{ date: "2026-09-20", projectId: "p1", text: "推进 · 周日", kind: "progress" }]);
  assert.equal(projection.has("missing"), false);
});
