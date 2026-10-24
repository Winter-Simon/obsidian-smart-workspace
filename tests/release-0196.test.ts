import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calendarOverviewScheduleOrder, calendarOverviewVisibleSchedule } from "../src/data/calendar.ts";
import { projectNextAction, projectRecentActivityAt } from "../src/data/project-detail.ts";
import { DEFAULT_SETTINGS, migrateSettingsData, SETTINGS_SCHEMA_VERSION } from "../src/settings/model.ts";
import { SETTINGS_CATEGORIES, SETTING_PLACEMENTS } from "../src/settings/presentation.ts";

const calendarRenderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const header = readFileSync(new URL("../src/render/header.ts", import.meta.url), "utf8");
const projects = readFileSync(new URL("../src/render/projects.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("0.19.6 Month Overview uses renderer-shaped priority and completed never consumes open capacity", () => {
  const ordered = calendarOverviewScheduleOrder([
    { kind: "todo" as const, todo: { source: "ordinary" as const, important: false, completed: true }, id: "done" },
    { kind: "todo" as const, todo: { source: "daily-template" as const, important: false, completed: false }, id: "routine" },
    { kind: "deadline" as const, id: "deadline" },
    { kind: "todo" as const, todo: { source: "project" as const, important: true, completed: false }, id: "important" }
  ]);
  assert.deepEqual(ordered.map((item) => item.id), ["important", "deadline", "routine", "done"]);
  assert.deepEqual(calendarOverviewVisibleSchedule(ordered, 3).hidden.map((item) => item.id), ["done"]);
});

test("0.19.6 completed-past setting migrates safely and local Month patch retains state", () => {
  assert.equal(DEFAULT_SETTINGS.calendarMonthShowCompletedPastEvents, false);
  const migrated = migrateSettingsData({ schemaVersion: 24, calendarMonthShowPastEvents: true });
  assert.equal(migrated.schemaVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(migrated.calendarMonthShowCompletedPastEvents, false);
  assert.equal(SETTING_PLACEMENTS.calendarMonthShowCompletedPastEvents.exposure, "workspace-control");
  assert.equal(SETTING_PLACEMENTS.calendarMonthShowCompletedPastEvents.category, "workflow");
  assert.match(calendarRenderer, /function overviewScheduleForDate/);
  assert.match(calendarRenderer, /patchCalendarMonthCompletedPastEvents/);
  assert.doesNotMatch(calendarRenderer.slice(calendarRenderer.indexOf("export function patchCalendarMonthPastEvents"), calendarRenderer.indexOf("function overviewScheduleKey")), /loadCalendarModel|loadProjects|diaryIndexFor/);
});

test("0.19.6 overflow is a read-only, keyboard-accessible disclosure without event navigation", () => {
  assert.match(calendarRenderer, /type", "button"/);
  assert.match(calendarRenderer, /role: "dialog"/);
  assert.match(calendarRenderer, /event\.key === "Escape"/);
  assert.match(calendarRenderer, /event\.stopPropagation\(\)/);
  const strip = calendarRenderer.slice(calendarRenderer.indexOf("function renderCalendarEventStrip"), calendarRenderer.indexOf("async function renderWeek"));
  assert.doesNotMatch(strip, /addEventListener\("click"/);
});

test("canonical project next-action helper remains compatible while Project cards no longer own that UI", () => {
  assert.equal(projectNextAction([{ line: 0, indent: 0, text: "父", completed: false, children: [{ line: 1, indent: 2, text: "子", completed: false, children: [] }] }]), "子");
  assert.equal(projectNextAction([{ line: 0, indent: 0, text: "已完成", completed: true, children: [] }]), null);
  const recent = projectRecentActivityAt({
    file: { stat: { mtime: 100 } }, taskModifiedAt: 200,
    metricRecords: [{ metricId: "m", date: "2026-09-01", value: 1 }],
    machineEvents: [{ id: "e", date: "2026-09-02", kind: "note" }]
  } as never);
  assert.equal(recent, Date.parse("2026-09-02"));
  assert.doesNotMatch(projects, /projectNextAction\(project\.projectTodos\)/);
  assert.doesNotMatch(projects, /下一行动|sws-project-card-next-action/);
});

test("0.21.1 retains the simplified Header while Settings IA follows user mental models", () => {
  assert.deepEqual(SETTINGS_CATEGORIES.map((item) => item.label), ["常用", "外观", "工作流", "Focus", "系统"]);
  assert.doesNotMatch(header, /IntersectionObserver|header-sentinel|is-compact/);
  assert.doesNotMatch(styles, /smart-homepage-header-sentinel|\.smart-homepage-header\.is-compact/);
  assert.match(styles, /smart-workspace-nav[\s\S]*border-bottom:\s*1px solid/);
  assert.match(styles, /\.smart-workspace-nav > button\.is-active/);
});
