import test from "node:test";
import assert from "node:assert/strict";
import { buildFocusStatisticsSummary } from "../src/focus/statistics.ts";
import { DEFAULT_FOCUS_PLAN, type FocusSession } from "../src/focus/types.ts";
import { formatDate } from "../src/utils/date.ts";

function at(day: number, hour: number, minute: number): number {
  return new Date(2026, 8, day, hour, minute, 0, 0).getTime();
}

function session(input: {
  id: string;
  mode?: "classic" | "pomodoro" | "stopwatch";
  source?: FocusSession["source"];
  subject: string;
  segments: FocusSession["segments"];
}): FocusSession {
  return {
    schemaVersion: 1,
    id: input.id,
    startedAt: input.segments[0]?.startedAt ?? at(19, 8, 0),
    endedAt: input.segments.at(-1)?.endedAt ?? at(19, 8, 30),
    status: "completed",
    subject: input.subject,
    source: input.source ?? { kind: "free" },
    plan: { ...DEFAULT_FOCUS_PLAN, mode: input.mode ?? "classic" },
    segments: input.segments,
    effectiveFocusSeconds: 0,
    breakSeconds: 0,
    pausedSeconds: 0,
    pauseCount: 0,
    note: "",
    journal: { startLogged: true, endLogged: true }
  };
}

test("Focus statistics splits effective time at local midnight without duplicating a Pomodoro round", () => {
  const crossing = session({
    id: "crossing",
    mode: "pomodoro",
    subject: "示例项目Ⅱ",
    source: { kind: "project", projectId: "project-qm2", projectNameSnapshot: "示例项目Ⅱ" },
    segments: [{ kind: "focus", startedAt: at(18, 23, 50), endedAt: at(19, 0, 20), plannedSeconds: 1800, actualSeconds: 1800, pauses: [] }]
  });
  const paused = session({
    id: "paused",
    mode: "pomodoro",
    subject: "示例项目Ⅱ",
    source: { kind: "todo", todoId: "todo-qm2", todoTitleSnapshot: "角动量习题", projectId: "project-qm2", projectNameSnapshot: "示例项目Ⅱ" },
    segments: [{
      kind: "focus", startedAt: at(19, 10, 0), endedAt: at(19, 10, 30), plannedSeconds: 1800, actualSeconds: 1500,
      pauses: [{ start: at(19, 10, 10), end: at(19, 10, 15) }]
    }]
  });
  const classic = session({
    id: "classic",
    subject: "整理笔记",
    source: { kind: "todo", todoId: "todo-note", todoTitleSnapshot: "整理量子笔记" },
    segments: [{ kind: "focus", startedAt: at(19, 11, 0), endedAt: at(19, 11, 45), plannedSeconds: 2700, actualSeconds: 2700, pauses: [] }]
  });

  const stats = buildFocusStatisticsSummary([crossing, paused, classic], formatDate(new Date(2026, 8, 19, 12, 0)));
  assert.equal(stats.today.effectiveSeconds, 90 * 60);
  assert.equal(stats.today.pomodoroRounds, 2);
  assert.equal(stats.today.sessionCount, 3);
  assert.equal(stats.today.longestContinuousSeconds, 45 * 60);
  assert.equal(stats.last7Days.find((day) => day.date === "2026-09-18")?.effectiveSeconds, 10 * 60);
  assert.equal(stats.last7Days.find((day) => day.date === "2026-09-19")?.effectiveSeconds, 90 * 60);
  assert.equal(stats.week.pomodoroRounds, 2);
  assert.equal(stats.week.effectiveSeconds, 100 * 60);
  assert.deepEqual(stats.weekSources.map((item) => [item.label, item.kind, item.effectiveSeconds]), [
    ["示例项目Ⅱ", "project", 55 * 60],
    ["整理量子笔记", "todo", 45 * 60]
  ]);
});

test("Focus statistics ignores discarded/active sessions and keeps free attribution explicit", () => {
  const completed = session({
    id: "free",
    subject: "自由阅读",
    source: { kind: "free" },
    segments: [{ kind: "focus", startedAt: at(19, 14, 0), endedAt: at(19, 14, 20), plannedSeconds: 1200, actualSeconds: 1200, pauses: [] }]
  });
  const discarded = { ...completed, id: "discarded", status: "discarded" as const };
  const active = { ...completed, id: "active", status: "active" as const, endedAt: null };
  const stats = buildFocusStatisticsSummary([completed, discarded, active], "2026-09-19");
  assert.equal(stats.today.effectiveSeconds, 20 * 60);
  assert.equal(stats.today.sessionCount, 1);
  assert.deepEqual(stats.weekSources.map((item) => [item.label, item.kind]), [["自由专注", "free"]]);
});

test("deep-work facts count long sessions, real mainline share and adjacent theme switches", () => {
  const q1 = session({
    id: "q1",
    subject: "矩阵力学史",
    source: { kind: "project", projectId: "project-qm2", projectNameSnapshot: "示例项目Ⅱ" },
    segments: [{ kind: "focus", startedAt: at(19, 9, 0), endedAt: at(19, 10, 10), plannedSeconds: 4200, actualSeconds: 4200, pauses: [] }]
  });
  const q2 = session({
    id: "q2",
    subject: "角动量代数",
    source: { kind: "todo", todoId: "todo-angular", todoTitleSnapshot: "角动量", projectId: "project-qm2", projectNameSnapshot: "示例项目Ⅱ" },
    segments: [{ kind: "focus", startedAt: at(19, 10, 20), endedAt: at(19, 11, 55), plannedSeconds: 5700, actualSeconds: 5700, pauses: [] }]
  });
  const plugin = session({
    id: "plugin",
    subject: "统计开发",
    source: { kind: "project", projectId: "project-sws", projectNameSnapshot: "Smart WorkSpace" },
    segments: [{ kind: "focus", startedAt: at(19, 12, 0), endedAt: at(19, 12, 30), plannedSeconds: 1800, actualSeconds: 1800, pauses: [] }]
  });
  const q3 = session({
    id: "q3",
    subject: "球谐函数",
    source: { kind: "project", projectId: "project-qm2", projectNameSnapshot: "示例项目Ⅱ" },
    segments: [{ kind: "focus", startedAt: at(19, 13, 0), endedAt: at(19, 13, 40), plannedSeconds: 2400, actualSeconds: 2400, pauses: [] }]
  });

  const stats = buildFocusStatisticsSummary([q3, plugin, q2, q1], "2026-09-19", { projectId: "project-qm2" });
  assert.equal(stats.deepWork.deep60Count, 2);
  assert.equal(stats.deepWork.deep90Count, 1);
  assert.equal(stats.deepWork.mainlineEffectiveSeconds, 205 * 60);
  assert.ok(Math.abs((stats.deepWork.mainlineShare ?? 0) - 205 / 235) < 1e-9);
  assert.equal(stats.deepWork.themeSwitchCount, 2);
  assert.equal(stats.deepWork.longestSameThemeSeconds, 165 * 60);
  assert.equal(stats.deepWork.longestSameThemeLabel, "示例项目Ⅱ");
});

test("mainline share stays unavailable without an explicit daily mainline", () => {
  const free = session({
    id: "free-a",
    subject: "自由阅读",
    source: { kind: "free" },
    segments: [{ kind: "focus", startedAt: at(19, 8, 0), endedAt: at(19, 9, 5), plannedSeconds: 3900, actualSeconds: 3900, pauses: [] }]
  });
  const stats = buildFocusStatisticsSummary([free], "2026-09-19");
  assert.equal(stats.deepWork.deep60Count, 1);
  assert.equal(stats.deepWork.mainlineShare, null);
  assert.equal(stats.deepWork.themeSwitchCount, 0);
  assert.equal(stats.deepWork.longestSameThemeLabel, "自由阅读");
});
