import test from "node:test";
import assert from "node:assert/strict";
import { buildDailyFocusDigest } from "../src/focus/daily-digest.ts";
import type { FocusSession, FocusSource } from "../src/focus/types.ts";

function session(
  id: string,
  startedAt: Date,
  seconds: number,
  source: FocusSource,
  note: string,
  subject = source.projectNameSnapshot || source.todoTitleSnapshot || id,
  status: FocusSession["status"] = "completed"
): FocusSession {
  const start = startedAt.getTime();
  const end = start + seconds * 1000;
  return {
    schemaVersion: 1,
    id,
    startedAt: start,
    endedAt: end,
    status,
    subject,
    source,
    plan: { mode: "stopwatch", classicMinutes: 25, focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 2, autoStartBreak: false, autoStartNextFocus: false },
    segments: [{ kind: "focus", startedAt: start, endedAt: end, plannedSeconds: null, actualSeconds: seconds, pauses: [] }],
    effectiveFocusSeconds: seconds,
    breakSeconds: 0,
    pausedSeconds: 0,
    pauseCount: 0,
    note,
    journal: { startLogged: true, endLogged: true }
  };
}

test("daily Focus digest groups today's completed sessions and puts the mainline first", () => {
  const sessions = [
    session("q1", new Date(2026, 8, 21, 9, 0), 3600, { kind: "project", projectId: "Q", projectNameSnapshot: "示例项目Ⅱ" }, "理清了矩阵力学的基本结构"),
    session("other", new Date(2026, 8, 21, 11, 0), 1200, { kind: "project", projectId: "P", projectNameSnapshot: "Smart WorkSpace" }, "定位了日历滚动问题"),
    session("q2", new Date(2026, 8, 21, 14, 0), 1800, { kind: "project", projectId: "Q", projectNameSnapshot: "示例项目Ⅱ" }, "重温了矩阵力学"),
    session("active", new Date(2026, 8, 21, 16, 0), 2400, { kind: "free" }, "不应进入", "临时", "active")
  ];
  const digest = buildDailyFocusDigest(sessions, "2026-09-21", { projectId: "Q" });
  assert.equal(digest.effectiveSeconds, 6600);
  assert.equal(digest.sessionCount, 3);
  assert.equal(digest.groups.length, 2);
  assert.deepEqual(digest.groups[0] && {
    label: digest.groups[0].label,
    seconds: digest.groups[0].effectiveSeconds,
    sessions: digest.groups[0].sessionCount,
    mainline: digest.groups[0].isMainline,
    notes: digest.groups[0].notes.map((item) => item.note)
  }, {
    label: "示例项目Ⅱ",
    seconds: 5400,
    sessions: 2,
    mainline: true,
    notes: ["理清了矩阵力学的基本结构", "重温了矩阵力学"]
  });
  assert.equal(digest.groups[1]?.label, "Smart WorkSpace");
  assert.equal(digest.groups[1]?.isMainline, false);
});

test("daily Focus digest attributes only the local-date portion of a cross-midnight session", () => {
  const crossMidnight = session(
    "night",
    new Date(2026, 8, 20, 23, 50),
    30 * 60,
    { kind: "free" },
    "跨午夜继续推进",
    "夜间阅读"
  );
  const digest = buildDailyFocusDigest([crossMidnight], "2026-09-21");
  assert.equal(digest.effectiveSeconds, 20 * 60);
  assert.equal(digest.sessionCount, 1);
  assert.equal(digest.groups[0]?.label, "自由专注");
  assert.equal(digest.groups[0]?.notes[0]?.subject, "夜间阅读");
});
