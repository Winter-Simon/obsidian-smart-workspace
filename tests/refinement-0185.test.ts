import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { calculateStreakStatus, getStreakDayState, type StreakDayFact } from "../src/feedback/streak.ts";
import { addDateOnlyDays } from "../src/utils/date.ts";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

function qualifiedDays(from: string, count: number): StreakDayFact[] {
  return Array.from({ length: count }, (_, index) => ({
    date: addDateOnlyDays(from, index)!,
    progress: 67,
    journalComplete: true,
    finalized: true
  }));
}

test("v0.18.5 Today Todo typography keeps section, parent, child and metadata hierarchy", () => {
  const hotfix = styles.slice(styles.indexOf("/* v0.18.5 Todo typography"));
  assert.match(hotfix, /\.smart-workspace-duty-section-title\s*\{\s*font-weight:\s*600/);
  assert.match(hotfix, /\.smart-homepage-todo-title\.is-parent-title\s*\{\s*font-weight:\s*500/);
  assert.match(hotfix, /\.smart-homepage-todo\.is-important \.smart-homepage-todo-title\.is-parent-title\s*\{\s*font-weight:\s*500/);
  assert.match(hotfix, /\.smart-homepage-subtodo-title\s*\{\s*font-weight:\s*430/);
  assert.match(hotfix, /\.sws-queue-order,[\s\S]*font-weight:\s*400/);
});

test("v0.18.5 pending today preserves the streak earned through yesterday", () => {
  const facts = [
    ...qualifiedDays("2026-08-28", 16),
    { date: "2026-09-13", progress: 9, journalComplete: false, finalized: false }
  ];
  const state = getStreakDayState(facts.at(-1)!, "2026-09-13");
  const status = calculateStreakStatus(facts, "2026-09-13");
  assert.equal(state, "pending");
  assert.equal(status.todayState, "pending");
  assert.equal(status.todayQualified, false);
  assert.equal(status.current, 16);
  assert.equal(status.start, "2026-08-28");
});

test("v0.18.5 qualified today extends the streak and failed finalized today clears it", () => {
  const prior = qualifiedDays("2026-08-28", 16);
  const qualified = calculateStreakStatus([
    ...prior,
    { date: "2026-09-13", progress: 67, journalComplete: true, finalized: false }
  ], "2026-09-13");
  assert.equal(qualified.todayState, "qualified");
  assert.equal(qualified.current, 17);

  const failed = calculateStreakStatus([
    ...prior,
    { date: "2026-09-13", progress: 54, journalComplete: true, finalized: true }
  ], "2026-09-13");
  assert.equal(failed.todayState, "failed");
  assert.equal(failed.current, 0);
});

test("v0.18.5 historical qualification remains fact-based and optional journal sections do not matter", () => {
  const historicalQualified = calculateStreakStatus([
    { date: "2026-09-12", progress: 67, journalComplete: true, finalized: false }
  ], "2026-09-13");
  assert.equal(historicalQualified.todayState, "pending");
  assert.equal(historicalQualified.current, 1);

  const historicalIncomplete = calculateStreakStatus([
    { date: "2026-09-12", progress: 90, journalComplete: false, finalized: true }
  ], "2026-09-13");
  assert.equal(historicalIncomplete.current, 0);
});

test("请假日是 streak 中性日：不加一天，也不打断前后连续 streak", () => {
  const status = calculateStreakStatus([
    { date: "2026-09-10", progress: 70, journalComplete: true, finalized: true },
    { date: "2026-09-11", progress: 0, journalComplete: false, finalized: true, excused: true },
    { date: "2026-09-12", progress: 72, journalComplete: true, finalized: true }
  ], "2026-09-12");
  assert.equal(getStreakDayState({ date: "2026-09-11", progress: 0, journalComplete: false, excused: true }, "2026-09-12"), "excused");
  assert.equal(status.current, 2);
  assert.equal(status.best, 2);
  assert.equal(status.total, 2);

  const leaveToday = calculateStreakStatus([
    { date: "2026-09-10", progress: 70, journalComplete: true, finalized: true },
    { date: "2026-09-11", progress: 0, journalComplete: false, finalized: true, excused: true }
  ], "2026-09-11");
  assert.equal(leaveToday.todayState, "excused");
  assert.equal(leaveToday.current, 1);
});
