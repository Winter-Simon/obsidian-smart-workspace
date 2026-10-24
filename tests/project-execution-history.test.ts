import test from "node:test";
import assert from "node:assert/strict";
import { buildProjectExecutionHistory } from "../src/data/project-execution-history.ts";
import type { DailyCloseSnapshot } from "../src/data/daily-sidecar.ts";
import type { WeeklyPlan } from "../src/data/weekly-focus.ts";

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

const plans: WeeklyPlan[] = [
  {
    weekStart: "2026-09-07",
    entries: [{
      projectId: "p1",
      outcome: "完成第一轮数据校验",
      state: "done",
      createdAt: "2026-09-07T08:00:00.000Z",
      updatedAt: "2026-09-11T18:00:00.000Z",
      settledAt: "2026-09-11T18:00:00.000Z"
    }]
  },
  {
    weekStart: "2026-09-14",
    entries: [{
      projectId: "p1",
      outcome: "复核周节奏与节点投影",
      state: "active",
      createdAt: "2026-09-14T08:00:00.000Z",
      updatedAt: "2026-09-14T08:00:00.000Z"
    }, {
      projectId: "p2",
      outcome: "别的项目",
      state: "active",
      createdAt: "2026-09-14T08:00:00.000Z",
      updatedAt: "2026-09-14T08:00:00.000Z"
    }]
  },
  {
    weekStart: "2026-09-21",
    entries: [{
      projectId: "p1",
      outcome: "只建立了下周承诺",
      state: "carried",
      createdAt: "2026-09-21T08:00:00.000Z",
      updatedAt: "2026-09-21T08:00:00.000Z",
      carriedFromWeek: "2026-09-14"
    }]
  }
];

test("Project history 按项目过滤、按周倒序并保持周内日期正序", () => {
  const history = buildProjectExecutionHistory("p1", plans, [
    { date: "2026-09-18", closeSnapshot: closeSnapshot({ mainline: { sourceKind: "project-action", title: "第二步", completed: true, projectId: "p1", weeklyOutcome: "复核周节奏与节点投影" } }) },
    { date: "2026-09-16", closeSnapshot: closeSnapshot({ mainline: { sourceKind: "todo", title: "第一步", completed: false, projectId: "p1", weeklyOutcome: "复核周节奏与节点投影" } }) },
    { date: "2026-09-17", closeSnapshot: closeSnapshot({ mainline: { sourceKind: "todo", title: "别的项目", completed: true, projectId: "p2" } }) }
  ]);

  assert.deepEqual(history.map((week) => week.weekStart), ["2026-09-21", "2026-09-14", "2026-09-07"]);
  assert.deepEqual(history[1]?.days.map((day) => day.date), ["2026-09-16", "2026-09-18"]);
  assert.deepEqual(history[1]?.days.map((day) => day.text), ["推进 · 第一步", "完成 · 第二步"]);
});

test("没有 Weekly commitment 的真实项目收卷仍进入项目历史", () => {
  const history = buildProjectExecutionHistory("p1", [], [{
    date: "2026-08-31",
    closeSnapshot: closeSnapshot({
      resultNote: "完成初始数据清洗，异常点需要单独复核。",
      mainline: { sourceKind: "todo", title: "清洗数据", completed: true, projectId: "p1" },
      nextAction: { projectId: "p1", projectName: "数据观察", title: "复核异常点" }
    })
  }]);

  assert.equal(history.length, 1);
  assert.equal(history[0]?.outcome, undefined);
  assert.deepEqual(history[0]?.days[0], {
    date: "2026-08-31",
    text: "完成初始数据清洗，异常点需要单独复核。",
    kind: "result",
    nextAction: "复核异常点"
  });
});

test("Weekly-only 阶段保留，Daily 的历史承诺仅在缺少 store entry 时作 fallback", () => {
  const history = buildProjectExecutionHistory("p1", plans, [{
    date: "2026-09-17",
    closeSnapshot: closeSnapshot({
      mainline: { sourceKind: "todo", title: "推进", completed: false, projectId: "p1", weeklyOutcome: "收卷时旧承诺" }
    })
  }]);
  assert.equal(history[0]?.weekStart, "2026-09-21");
  assert.equal(history[0]?.days.length, 0);
  assert.equal(history[1]?.outcome, "复核周节奏与节点投影");

  const fallback = buildProjectExecutionHistory("p1", [], [{
    date: "2026-09-17",
    closeSnapshot: closeSnapshot({
      mainline: { sourceKind: "todo", title: "推进", completed: false, projectId: "p1", weeklyOutcome: "收卷时承诺" }
    })
  }]);
  assert.equal(fallback[0]?.outcome, "收卷时承诺");
});

test("resultNote 优先且不同项目的 nextAction 不进入当前项目历史", () => {
  const history = buildProjectExecutionHistory("p1", plans, [{
    date: "2026-09-17",
    closeSnapshot: closeSnapshot({
      resultNote: "今天把窄视图问题定位清楚了。",
      mainline: { sourceKind: "project-action", title: "定位问题", completed: true, projectId: "p1" },
      nextAction: { projectId: "p2", projectName: "其他", title: "不应显示" }
    })
  }]);
  assert.deepEqual(history.find((week) => week.weekStart === "2026-09-14")?.days[0], {
    date: "2026-09-17",
    text: "今天把窄视图问题定位清楚了。",
    kind: "result"
  });
});
