import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { calendarOutlookScheduleOrder, calendarOutlookVisibleSchedule } from "../src/data/calendar.ts";
import { stripThoughtDisplayOrdinal } from "../src/render/calendar-presentation.ts";

type Item = { kind: "deadline"; id: string } | { kind: "todo"; id: string; todo: { completed: boolean; important: boolean; source: "ordinary" | "project" | "daily-template"; dailyTaskId?: string } };
const deadline = (id: string): Item => ({ kind: "deadline", id });
const todo = (id: string, important = false, source: "ordinary" | "project" | "daily-template" = "ordinary", dailyTaskId = ""): Item =>
  ({ kind: "todo", id, todo: { completed: false, important, source, dailyTaskId } });

test("Outlook filters maintenance before stable deadline, important and normal ordering", () => {
  const ordered = calendarOutlookScheduleOrder([
    todo("normal-a"), todo("routine", false, "daily-template"), todo("important-a", true),
    deadline("deadline-a"), todo("recurring", false, "ordinary", "daily-task-1"),
    todo("normal-b", false, "project"), deadline("deadline-b"), todo("important-b", true)
  ]);
  assert.deepEqual(ordered.map((item) => item.id), ["deadline-a", "deadline-b", "important-a", "important-b", "normal-a", "normal-b"]);
  const normal = calendarOutlookVisibleSchedule(ordered, 4);
  assert.deepEqual(normal.visible.map((item) => item.id), ["deadline-a", "deadline-b", "important-a"]);
  assert.equal(normal.hidden.length, 3);
  const roomy = calendarOutlookVisibleSchedule(ordered, 5);
  assert.deepEqual(roomy.visible.map((item) => item.id), ["deadline-a", "deadline-b", "important-a", "important-b"]);
  assert.equal(roomy.hidden.length, 2);
});

test("Outlook includes future sidecar-only dates while keeping the Inspector full", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.match(renderer, /listDailySidecarDates\(plugin\.app\)/);
  assert.match(renderer, /!owned\.has\(date\)/);
  assert.match(renderer, /readDailyTodoInstances\(plugin\.app, plugin\.settings, date\)/);
  assert.match(renderer, /activePerspective === "outlook" \? all : calendarOverviewScheduleOrder\(all\)/);
  assert.match(renderer, /calendarOutlookScheduleOrder\(items\)/);
  assert.match(renderer, /const todos = \(await readTodosForDate\(plugin\.app, plugin\.settings, date\)\)\.filter\(calendarTodoVisibleInCalendar\)/);
});

test("Thought chapter prefix is display-only and years remain intact", () => {
  assert.equal(stripThoughtDisplayOrdinal("3.1 关于量子力学"), "关于量子力学");
  assert.equal(stripThoughtDisplayOrdinal("12.3.1 某标题"), "某标题");
  assert.equal(stripThoughtDisplayOrdinal("2026 年计划"), "2026 年计划");
  assert.equal(stripThoughtDisplayOrdinal("3.1关于量子力学"), "3.1关于量子力学");
  const source = "3.2 关于体育计划的立项工作";
  assert.equal(stripThoughtDisplayOrdinal(source), "关于体育计划的立项工作");
  assert.equal(source, "3.2 关于体育计划的立项工作");
});

test("Calendar focus and selection states do not draw blue frame rings", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.sws-calendar-overview-day\.is-selected \{[^}]*box-shadow:\s*none/);
  assert.match(css, /\.sws-calendar-overview-day\.is-month-start\.is-selected \{[^}]*box-shadow:\s*none/);
  assert.match(css, /\.sws-calendar-period-month-grid button\.is-current \{[^}]*box-shadow:\s*none/);
  assert.match(css, /\.sws-calendar-week-scroll:focus-visible \{[^}]*outline:\s*none[^}]*box-shadow:\s*none/);
  assert.match(css, /data-smart-workspace-level="calendar"[\s\S]*?:is\(button, \[role="button"\], \[tabindex\], summary\):focus-visible \{[\s\S]*?outline:\s*none !important[\s\S]*?box-shadow:\s*none/);
  assert.match(css, /\.sws-calendar-period-modal :is\(button, input\):focus-visible \{[\s\S]*?outline:\s*none !important[\s\S]*?box-shadow:\s*none/);
  assert.match(css, /\.sws-calendar-overview-day-head:focus-visible,[\s\S]*?\.sws-calendar-overview-more:focus-visible \{[^}]*outline:\s*none[^}]*box-shadow:\s*none/);
});

test("Rail and history presentation preserve quiet base and recovery-only historical rows", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.match(css, /\.sws-primary-nav-item \{[^}]*background: transparent;[^}]*box-shadow: none/s);
  assert.match(css, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item \{[^}]*background: transparent;[^}]*box-shadow: none/s);
  assert.match(css, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item:hover:not\(\.is-active\):not\(\[aria-current="page"\]\),[\s\S]*?\.is-pending[^}]*background: color-mix[^}]*box-shadow:/s);
  assert.match(css, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \{[^}]*background: var\(--sws-nav-selected-surface\);[^}]*box-shadow: none;[^}]*color: var\(--text-normal\)/s);
  assert.match(css, /\.sws-primary-nav-icon \{[^}]*opacity: \.74/s);
  assert.match(css, /\.sws-primary-nav-icon \.sws-nav-glyph \{[^}]*width: 24px;[^}]*height: 24px/s);
  assert.match(css, /\.sws-nav-glyph \.sws-nav-shape,[\s\S]*fill: none;[\s\S]*stroke: currentColor/s);
  assert.match(css, /button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \.sws-nav-glyph \.sws-nav-cutout \{[^}]*fill: white;[^}]*stroke: none/s);
  assert.match(css, /button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \.sws-primary-nav-icon \{[^}]*opacity: 1/s);
  assert.match(css, /fill: var\(--sws-rail-fill, var\(--smart-accent, var\(--interactive-accent\)\)\)/);
  assert.doesNotMatch(css, /sws-primary-nav-icon-active|sws-primary-nav-icon-outline|sws-primary-nav-solid-glyph|sws-primary-nav-solid-cutout|sws-primary-nav-material-svg|sws-primary-nav-detail-svg|is-line-material::before/);
  assert.doesNotMatch(css, /\.sws-primary-nav-item\.is-active::before/);
  assert.doesNotMatch(css, /\.sws-workspace-rail \.sws-primary-nav-item::after/);
  assert.match(css, /\.sws-calendar-history-item \{[^}]*min-height: 51px;[^}]*padding: 9px 11px/s);
  assert.match(css, /\.sws-calendar-history-title \{[^}]*font-size: 15px/);
  assert.match(css, /\.sws-calendar-history-meta \{[^}]*font-size: 12px/);
  assert.match(css, /\.sws-calendar-history-item\.is-important::before \{ content: none; \}/);
  const history = renderer.slice(renderer.indexOf("function renderCalendarHistoryActions"), renderer.indexOf("function renderCalendarAgenda"));
  assert.doesNotMatch(history, /input|checkbox|draggable|summary|sws-calendar-todo-menu/);
  assert.match(history, /contextmenu/);
  assert.match(history, /sws-calendar-history-meta/);
});
