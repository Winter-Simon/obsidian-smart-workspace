import test from "node:test";
import assert from "node:assert/strict";
import { archiveHabitInDefinitions, calculateBestHabitStreak, calculateHabitStreak, habitDayStatus, habitObligationSatisfied, habitStreakUnit, isHabitDueOn, reactivateHabitInDefinitions, serializeHabitDefinitions, type HabitDefinition } from "../src/data/habits.ts";
import { normalizeRecurrenceDraft, reviseRecurrence } from "../src/data/recurrence.ts";
import { applyHabitLifecycleStatistics } from "../src/data/statistics.ts";
import { buildTodayScoreItems } from "../src/data/today-score.ts";
import { guardDayCompletion } from "../src/feedback/guard.ts";
import { inferHabitStreakDate } from "../src/data/habits.ts";

const start = "2026-09-01";
const habit: HabitDefinition = {
  taskId: "TASK-A", currentName: "阅读", createdAt: start, effectiveFrom: start, status: "active", archivedAt: "", historicalNames: [],
  recurrence: reviseRecurrence(null, normalizeRecurrenceDraft({ kind: "interval-days", interval: 3 }, start), start, "daily")
};
const executions = ["2026-09-01", "2026-09-04", "2026-09-07"].map((date) => ({ date, taskId: habit.taskId, completed: true, text: habit.currentName }));

test("habit due, lifecycle and day status are distinct; registry never duplicates schedule", () => {
  assert.equal(isHabitDueOn(habit, "2026-09-02"), false);
  assert.equal(habitDayStatus(habit, "2026-09-02", [], new Date("2026-09-08T12:00:00")), "not-due");
  assert.equal(habitDayStatus(habit, "2026-09-04", [], new Date("2026-09-08T12:00:00")), "missed");
  assert.equal(habitDayStatus(habit, "2026-09-10", [], new Date("2026-09-08T12:00:00")), "future");
  assert.equal(habitDayStatus(habit, "2026-09-09", [], new Date("2026-09-08T12:00:00")), "not-due");
  assert.doesNotMatch(serializeHabitDefinitions([habit]), /recurrence|interval|anchorDate/);
  assert.equal(habitStreakUnit(habit, "2026-09-07"), "次");
});

test("streak counts consecutive scheduled slots; pending today and not-due days preserve it", () => {
  assert.equal(calculateHabitStreak(habit, executions, new Date("2026-09-08T12:00:00")), 3);
  assert.equal(calculateHabitStreak(habit, executions, new Date("2026-09-10T12:00:00")), 3);
  assert.equal(calculateHabitStreak(habit, executions, new Date("2026-09-11T12:00:00")), 0);
  assert.equal(calculateBestHabitStreak(habit, executions), 3);
  assert.equal(calculateBestHabitStreak(habit, executions.filter((item) => item.date !== "2026-09-04")), 1);
});

test("historical achievement date shares scheduled streak semantics and respects lifecycle gaps", () => {
  assert.equal(inferHabitStreakDate(habit, executions, 3), "2026-09-07");
  assert.equal(inferHabitStreakDate(habit, [...executions, executions[0]], 3), "2026-09-07");
  assert.equal(inferHabitStreakDate(habit, executions.filter((item) => item.date !== "2026-09-04"), 2), "");
  const periods = { ...habit, activePeriods: [{ from: start, to: "2026-09-02" }, { from: "2026-09-04", to: "" }] };
  assert.equal(inferHabitStreakDate(periods, executions, 2), "2026-09-07");
  assert.equal(inferHabitStreakDate(periods, executions, 3), "");
  const changed = { ...habit, recurrence: reviseRecurrence(habit.recurrence, normalizeRecurrenceDraft({ kind: "daily" }, "2026-09-08"), "2026-09-08", "daily") };
  assert.equal(inferHabitStreakDate(changed, executions, 3), "2026-09-07");
  const daily = { ...habit, recurrence: undefined };
  assert.equal(inferHabitStreakDate(daily, executions, 2), "");
});

test("stop/reactivate keeps template reference, excludes inactive days and starts a fresh streak", () => {
  const archived = archiveHabitInDefinitions([habit], habit.taskId, new Date("2026-09-05T12:00:00"))[0];
  assert.equal(habitDayStatus(archived, "2026-09-07", executions), "inactive");
  assert.deepEqual(archived.recurrence, habit.recurrence);
  const resumed = reactivateHabitInDefinitions([archived], habit.taskId, new Date("2026-09-09T12:00:00"))[0];
  assert.equal(isHabitDueOn(resumed, "2026-09-09"), false);
  assert.equal(isHabitDueOn(resumed, "2026-09-10"), true);
  assert.equal(calculateHabitStreak(resumed, executions, new Date("2026-09-10T12:00:00")), 0);
  assert.equal(calculateBestHabitStreak(resumed, executions), 2);
});

test("not-due core habit is no obligation; score/statistics denominators exclude it", () => {
  const date = "2026-09-08";
  const coreHabitComplete = habitObligationSatisfied(habit, date, false);
  assert.equal(coreHabitComplete, true);
  assert.equal(guardDayCompletion({ date, recordComplete: true, closed: true, coreHabitComplete, rule: { coreHabitId: habit.taskId, requireCoreHabit: true, requireRecord: true, requireClose: true } }).confirmed, true);
  assert.equal(habitObligationSatisfied(habit, "2026-09-10", false), false);
  assert.equal(habitObligationSatisfied(undefined, date, false), false);
  assert.deepEqual(buildTodayScoreItems([], [habit], date, [{ taskId: habit.taskId, name: habit.currentName, progress: 0 }]), []);
  const days = [
    { date, lockedStatistics: false, habitCompletedCount: 99, habitTotalCount: 99 },
    { date: "2026-09-07", lockedStatistics: false, habitCompletedCount: 0, habitTotalCount: 0 },
    { date, lockedStatistics: true, habitCompletedCount: 2, habitTotalCount: 3 }
  ];
  applyHabitLifecycleStatistics(days, [habit], executions);
  assert.deepEqual(days.map((day) => [day.habitCompletedCount, day.habitTotalCount]), [[0, 0], [1, 1], [2, 3]]);
});
