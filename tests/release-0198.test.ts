import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addWeeklyFocus, carryWeeklyFocus, loadWeeklyFocusStore, migrateV1CarryPairs, WEEKLY_FOCUS_PATH, type WeeklyFocusStore } from "../src/data/weekly-focus.ts";
import { calendarAnchorForMonth, calendarPeriodLabel } from "../src/data/calendar.ts";
import { executionComparison, executionDriver, executionSummary, weeklyCommitmentSummary } from "../src/data/statistics.ts";
import type { WeekDiaryDay } from "../src/data/diary.ts";

function memoryApp(initial?: Record<string, string>): { app: never; files: Map<string, string> } {
  const files = new Map(Object.entries(initial ?? {}));
  const adapter = {
    exists: async (path: string) => files.has(path), read: async (path: string) => files.get(path) ?? "",
    mkdir: async () => undefined, write: async (path: string, value: string) => { files.set(path, value); },
    rename: async (from: string, to: string) => { files.set(to, files.get(from) ?? ""); files.delete(from); },
    remove: async (path: string) => { files.delete(path); }
  };
  return { app: { vault: { adapter } } as never, files };
}

function day(date: string, values: Partial<WeekDiaryDay> = {}): WeekDiaryDay {
  return {
    date, exists: true, progress: 0, record: [], recordRaw: "", closed: false, recordQualified: false,
    journalComplete: false, todoCompletedCount: 0, todoTotalCount: 0, importantCompletedCount: 0,
    importantTotalCount: 0, projectCompletedCount: 0, projectTotalCount: 0, habitCompletedCount: 0,
    habitTotalCount: 0, ...values
  } as WeekDiaryDay;
}

test("0.19.8 weekly focus v2 settles source and creates a new active carried entry", async () => {
  const { app, files } = memoryApp();
  await addWeeklyFocus(app, "2026-09-07", "alpha", "完成初稿", "2026-09-07T09:00:00.000Z");
  await carryWeeklyFocus(app, "2026-09-07", "2026-09-14", "alpha", "完成审阅稿", "2026-09-14T09:00:00.000Z");
  const store = await loadWeeklyFocusStore(app);
  const source = store.plans.find((plan) => plan.weekStart === "2026-09-07")!.entries[0];
  const target = store.plans.find((plan) => plan.weekStart === "2026-09-14")!.entries[0];
  assert.equal(source.state, "carried");
  assert.equal(source.carriedToWeek, "2026-09-14");
  assert.equal(source.settledAt, "2026-09-14T09:00:00.000Z");
  assert.deepEqual({ state: target.state, outcome: target.outcome, carriedFromWeek: target.carriedFromWeek }, { state: "active", outcome: "完成审阅稿", carriedFromWeek: "2026-09-07" });
  assert.match(files.get(WEEKLY_FOCUS_PATH) ?? "", /"schemaVersion": 3/);
});

test("0.19.8 only migrates unambiguous adjacent v1 carry pairs", () => {
  const store: WeeklyFocusStore = {
    schemaVersion: 1,
    plans: [
      { weekStart: "2026-09-07", entries: [{ projectId: "alpha", outcome: "初稿", state: "active", createdAt: "a", updatedAt: "2026-09-10T00:00:00.000Z" }] },
      { weekStart: "2026-09-14", entries: [{ projectId: "alpha", outcome: "审阅", state: "carried", createdAt: "2026-09-14T00:00:00.000Z", updatedAt: "b" }, { projectId: "orphan", outcome: "x", state: "carried", createdAt: "c", updatedAt: "d" }] }
    ]
  };
  migrateV1CarryPairs(store);
  const [prior, current] = store.plans;
  assert.equal(prior.entries[0].state, "carried");
  assert.equal(prior.entries[0].carriedToWeek, current.weekStart);
  assert.equal(current.entries[0].state, "active");
  assert.equal(current.entries[0].carriedFromWeek, prior.weekStart);
  assert.equal(current.entries[1].state, "carried");
});

test("0.19.8 calendar jump preserves day, clamps month ends, and labels natural weeks", () => {
  assert.equal(calendarAnchorForMonth("2026-01-31", 2026, 2), "2026-02-28");
  assert.equal(calendarAnchorForMonth("2024-01-31", 2024, 2), "2024-02-29");
  assert.equal(calendarPeriodLabel("2026-12-31", "week"), "2026年12月28日—2027年1月3日");
  assert.equal(calendarPeriodLabel("2026-09-14", "month"), "2026年9月");
});

test("0.19.8 execution diagnostics aggregate ratios and exclude unfinished commitments", () => {
  const current = [day("2026-09-13", { importantCompletedCount: 1, importantTotalCount: 2, projectCompletedCount: 3, projectTotalCount: 4 }), day("2026-09-14", { importantCompletedCount: 2, importantTotalCount: 2, projectCompletedCount: 0, projectTotalCount: 2 })];
  const previous = [day("2026-09-11", { importantCompletedCount: 0, importantTotalCount: 2, projectCompletedCount: 1, projectTotalCount: 2 })];
  assert.equal(Math.round(executionSummary(current, "2026-09-14").important!), 75);
  const comparison = executionComparison(current, previous);
  assert.equal(Math.round(comparison.find((item) => item.key === "important")!.delta!), 75);
  assert.equal(executionDriver(comparison)!.key, "important");
  const commitments = weeklyCommitmentSummary([
    { weekStart: "2026-09-01", entries: [{ projectId: "a", outcome: "x", state: "done", createdAt: "", updatedAt: "" }, { projectId: "b", outcome: "y", state: "carried", createdAt: "", updatedAt: "" }, { projectId: "c", outcome: "z", state: "active", createdAt: "", updatedAt: "" }] },
    { weekStart: "2026-09-14", entries: [{ projectId: "a", outcome: "now", state: "active", createdAt: "", updatedAt: "" }] }
  ], "2026-09-14");
  assert.equal(commitments.fulfillment, 50);
  assert.equal(commitments.active, 1);
});

test("0.19.8 uses Modal pickers, compact Week rhythm, and Execution default", () => {
  const calendar = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const projects = readFileSync(new URL("../src/render/projects.ts", import.meta.url), "utf8");
  const statistics = readFileSync(new URL("../src/render/statistics.ts", import.meta.url), "utf8");
  assert.doesNotMatch(calendar.slice(calendar.indexOf("async function renderWeek"), calendar.indexOf("async function renderList")), /window\.prompt/);
  assert.doesNotMatch(calendar, /sws-weekly-rhythm-grid|七日节奏/);
  assert.match(calendar, /openCalendarMonthDetail/);
  // The retired weekly-mainline badge must not return on Project cards.
  assert.doesNotMatch(projects, /openWeeklyFocusAddModal|renderWeeklyFocusBadges/);
  const execution = statistics.slice(statistics.indexOf("function renderTrend"), statistics.indexOf("function normalizeTrendRange"));
  assert.match(execution, /关键因子/);
  assert.match(execution, /sws-statistics-metric-selector/);
  assert.doesNotMatch(execution, /平均评级|评级分布|B− · Streak/);
});
