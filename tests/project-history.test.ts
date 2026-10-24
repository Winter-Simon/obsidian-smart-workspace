import test from "node:test";
import assert from "node:assert/strict";
import { buildProjectHistory } from "../src/data/project-history.ts";
import {
  projectDeadlineChangedEvent,
  projectEstablishedEvent,
  projectStructuralHistoryEvents
} from "../src/data/project-structural-history.ts";
import type { ProjectExecutionWeek } from "../src/data/project-execution-history.ts";
import type { ProjectMachineEvent } from "../src/data/project-storage.ts";

test("structural history admits durable project changes and filters derived / maintenance noise", () => {
  const events: ProjectMachineEvent[] = [
    { id: "note", date: "2026-09-18", kind: "note", title: "迁移项目存储", summary: "维护" },
    { id: "eligible", date: "2026-09-18", kind: "eligible", title: "达到条件", summary: "派生状态" },
    { id: "target", date: "2026-09-18", kind: "target-changed", title: "修改目标", summary: "留给 B2" },
    { id: "deadline", date: "2026-09-17", kind: "deadline-changed", title: "调整截止日期", summary: "9/20 → 10/1" },
    { id: "established", date: "2026-09-16", kind: "established", title: "完成立项审议", summary: "进入执行" },
    { id: "created", date: "2026-09-01", kind: "created", title: "建立项目", summary: "项目建立" }
  ];
  assert.deepEqual(
    projectStructuralHistoryEvents(events).map((event) => event.id),
    ["deadline", "established", "created"]
  );
});

test("unified project history merges Daily / Weekly with structural events and keeps structural-only weeks", () => {
  const execution: ProjectExecutionWeek[] = [{
    weekStart: "2026-09-14",
    weekEnd: "2026-09-20",
    outcome: "完成第一轮数据校验",
    state: "active",
    days: [
      { date: "2026-09-16", text: "完成清洗", kind: "result", nextAction: "复核异常点" },
      { date: "2026-09-18", text: "推进 · 拟合", kind: "progress" }
    ]
  }];
  const events: ProjectMachineEvent[] = [
    { id: "created", date: "2026-09-02", kind: "created", title: "建立项目", summary: "项目建立" },
    { id: "established", date: "2026-09-16", kind: "established", title: "完成立项审议", summary: "进入执行" },
    { id: "deadline", date: "2026-09-16", kind: "deadline-changed", title: "调整截止日期", summary: "2026-09-20 → 2026-10-01" },
    { id: "note", date: "2026-09-17", kind: "note", title: "迁移项目存储", summary: "不应出现" },
    { id: "completed", date: "2026-09-18", kind: "completed", title: "项目结项", summary: "正式结项" }
  ];

  const history = buildProjectHistory(execution, events);
  assert.deepEqual(history.map((week) => week.weekStart), ["2026-09-14", "2026-08-31"]);
  assert.equal(history[0]?.outcome, "完成第一轮数据校验");
  assert.deepEqual(
    history[0]?.items.map((item) => [item.date, item.type, item.type === "structural" ? item.eventKind : item.resultKind]),
    [
      ["2026-09-16", "structural", "established"],
      ["2026-09-16", "daily", "result"],
      ["2026-09-16", "structural", "deadline-changed"],
      ["2026-09-18", "daily", "progress"],
      ["2026-09-18", "structural", "completed"]
    ]
  );
  assert.deepEqual(history[1]?.items.map((item) => item.type === "structural" ? item.eventKind : item.resultKind), ["created"]);
});

test("deadline machine events distinguish set / adjust / clear and remain stable across retries", () => {
  const set = projectDeadlineChangedEvent("p1", "2026-09-18", "", "2026-10-01");
  const adjusted = projectDeadlineChangedEvent("p1", "2026-09-18", "2026-10-01", "2026-10-08");
  const cleared = projectDeadlineChangedEvent("p1", "2026-09-18", "2026-10-08", "");
  assert.equal(set?.title, "设置截止日期");
  assert.equal(set?.summary, "未设置 → 2026-10-01");
  assert.equal(adjusted?.title, "调整截止日期");
  assert.equal(adjusted?.summary, "2026-10-01 → 2026-10-08");
  assert.equal(cleared?.title, "取消截止日期");
  assert.equal(cleared?.summary, "2026-10-08 → 未设置");
  assert.equal(projectDeadlineChangedEvent("p1", "2026-09-18", "2026-10-01", "2026-10-01"), null);
  assert.equal(
    projectDeadlineChangedEvent("p1", "2026-09-18", "", "2026-10-01")?.id,
    set?.id
  );
});

test("establishment is a stable lifecycle event", () => {
  assert.deepEqual(projectEstablishedEvent("p1", "2026-09-18"), {
    id: "project-established:p1",
    date: "2026-09-18",
    kind: "established",
    title: "完成立项审议",
    summary: "项目进入正式执行阶段。"
  });
});

test("same-day narrative order is lifecycle start, daily execution, then plan/terminal changes", () => {
  const execution: ProjectExecutionWeek[] = [{
    weekStart: "2026-09-14",
    weekEnd: "2026-09-20",
    days: [{ date: "2026-09-18", text: "完成主体实现", kind: "result" }]
  }];
  const events: ProjectMachineEvent[] = [
    { id: "completed", date: "2026-09-18", kind: "completed", title: "项目结项", summary: "结束" },
    { id: "deadline", date: "2026-09-18", kind: "deadline-changed", title: "调整截止日期", summary: "调整" },
    { id: "restored", date: "2026-09-18", kind: "restored", title: "恢复项目", summary: "恢复" },
    { id: "established", date: "2026-09-18", kind: "established", title: "完成立项审议", summary: "立项" },
    { id: "created", date: "2026-09-18", kind: "created", title: "建立项目", summary: "建立" }
  ];
  assert.deepEqual(
    buildProjectHistory(execution, events)[0]?.items.map((item) =>
      item.type === "daily" ? "daily" : item.eventKind
    ),
    ["created", "established", "restored", "daily", "deadline-changed", "completed"]
  );
});
