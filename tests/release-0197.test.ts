import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadWeeklyPlan, saveWeeklyPlan, WEEKLY_FOCUS_PATH, WEEKLY_FOCUS_SCHEMA_VERSION } from "../src/data/weekly-focus.ts";
import { calendarWeekDates } from "../src/data/calendar.ts";

const calendar = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const header = readFileSync(new URL("../src/render/header.ts", import.meta.url), "utf8");
const projects = readFileSync(new URL("../src/render/projects.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("0.19.7 removes compact Header and uses one semantic primary-nav treatment", () => {
  assert.doesNotMatch(header, /IntersectionObserver|header-sentinel|is-compact/);
  const nav = styles.slice(styles.indexOf(".smart-workspace-nav {"), styles.indexOf(".smart-workspace-primary-action"));
  assert.doesNotMatch(nav, /border-bottom/);
  assert.match(nav, /button\.is-active[\s\S]*background:/);
  assert.doesNotMatch(styles, /smart-homepage-header-sentinel|\.smart-homepage-header\.is-compact/);
});

test("0.19.7 Month +N is root-owned, boundary-positioned, and does not navigate", () => {
  const overflow = calendar.slice(calendar.indexOf("function toggleOverviewOverflow"), calendar.indexOf("async function renderWeek"));
  assert.match(overflow, /state\.root\.createDiv/);
  assert.match(overflow, /sws-calendar-hover-preview sws-calendar-overflow-preview/);
  assert.match(overflow, /positionPreview\(state\.root, day, popover\)/);
  assert.match(overflow, /pointerdown/);
  assert.doesNotMatch(overflow, /day\.createDiv|openDossier|selectCalendarDate/);
  assert.match(styles, /\.sws-calendar-overflow-preview\s*\{[\s\S]*max-height:/);
});

test("0.19.7 Week is fixed to one natural week and reads model-derived nodes", () => {
  assert.equal(calendarWeekDates("2027-01-01").length, 7);
  const week = calendar.slice(calendar.indexOf("async function renderWeek"), calendar.indexOf("async function renderList"));
  assert.match(week, /loadWeeklyPlan/);
  assert.match(week, /model\.deadlineMap/);
  assert.match(week, /model\.entries/);
  assert.doesNotMatch(week, /sws-weekly-focus/);
  assert.match(week, /sws-weekly-nodes/);
  assert.doesNotMatch(week, /sws-weekly-rhythm|七日节奏/);
  assert.doesNotMatch(week, /calendarWeekPastMode|calendarWeekDays|loadDiaryOverviewDate|readTodosForDate/);
  assert.doesNotMatch(styles, /data-week-days="14"|sws-calendar-week-record/);
});

test("0.19.7 Weekly Focus persists only stable project references, outcome, and state", async () => {
  const files = new Map<string, string>();
  const adapter = {
    exists: async (path: string) => files.has(path),
    read: async (path: string) => files.get(path) ?? "",
    mkdir: async () => undefined,
    write: async (path: string, value: string) => { files.set(path, value); },
    rename: async (from: string, to: string) => { files.set(to, files.get(from) ?? ""); files.delete(from); },
    remove: async (path: string) => { files.delete(path); }
  };
  const app = { vault: { adapter } } as never;
  await saveWeeklyPlan(app, {
    weekStart: "2026-09-14",
    entries: [
      { projectId: "project-alpha", outcome: "交付可审阅草案", state: "active", createdAt: "a", updatedAt: "a" },
      { projectId: "project-alpha", outcome: "重复项应丢弃", state: "done", createdAt: "b", updatedAt: "b" }
    ]
  });
  const raw = files.get(WEEKLY_FOCUS_PATH) ?? "";
  assert.match(raw, new RegExp(`"schemaVersion": ${WEEKLY_FOCUS_SCHEMA_VERSION}`));
  assert.doesNotMatch(raw, /todo|deadline|record/i);
  assert.equal(files.has(`${WEEKLY_FOCUS_PATH}.tmp`), false);
  assert.deepEqual(await loadWeeklyPlan(app, "2026-09-14"), {
    weekStart: "2026-09-14",
    entries: [{ projectId: "project-alpha", outcome: "交付可审阅草案", state: "active", createdAt: "a", updatedAt: "a" }]
  });
});

test("Project cards do not render the retired Weekly Focus controls", () => {
  assert.doesNotMatch(projects, /sws-project-weekly-focus-badge/);
  assert.doesNotMatch(projects, /card\.dataset\.weeklyFocusProject = project\.stableId/);
  // Retaining old selectors in styles does not reactivate the removed UI.
  assert.match(styles, /\.sws-project-weekly-focus-badge\s*\{/);
});
