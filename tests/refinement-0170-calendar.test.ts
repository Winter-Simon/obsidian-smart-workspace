import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { calendarOverviewCells, calendarOverviewEventCapacity, calendarOverviewWeekCapacity } from "../src/data/calendar.ts";

const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("0.17 overview keeps five-week months compact and six-week months intact", () => {
  assert.equal(calendarOverviewCells("2026-09-01", "2026-09-15", "2026-09-05").length, 35);
  assert.equal(calendarOverviewCells("2026-08-01", "2026-08-15", "2026-08-05").length, 42);
});

test("0.17 overview capacity is measured with a four-row desktop floor and five-row ceiling", () => {
  assert.equal(calendarOverviewEventCapacity(0), 4);
  assert.equal(calendarOverviewEventCapacity(120), 4);
  assert.equal(calendarOverviewEventCapacity(160), 4);
  assert.equal(calendarOverviewEventCapacity(210), 5);
  assert.equal(calendarOverviewEventCapacity(900), 5);
});

test("0.17 overview renders keyed event patches instead of a hard three-item slice", () => {
  assert.match(renderer, /createCalendarWeekScroll\(/);
  assert.match(renderer, /Math.floor\(\(rowHeight - 68\) \/ 28\)/);
  assert.match(renderer, /overviewDayState/);
  assert.match(renderer, /patchOverviewDay\(/);
  assert.doesNotMatch(renderer, /overviewEventOrder\(open\)\.slice\(0,\s*3\)/);
  assert.match(styles, /grid-auto-rows:\s*auto/);
  assert.equal(calendarOverviewWeekCapacity([4, 7, 1]), 6);
  assert.match(styles, /\.sws-calendar-overview-day-head\s*\{[^}]*min-height:\s*1\.5rem/s);
  assert.doesNotMatch(styles, /\.sws-calendar-overview-day\.has-events\s+\.sws-calendar-overview-events\s*\{[^}]*min-height/s);
});

test("0.17 agenda separates scan rows from expanded details and lazily opens routine", () => {
  assert.match(renderer, /"agenda-collapsed"/);
  assert.match(renderer, /"agenda-expanded"/);
  assert.match(renderer, /agendaRowNeedsExpansion\(/);
  assert.match(renderer, /if \(item\.dataset\.agendaExpanded === "true"\) return/);
  assert.match(renderer, /if \(!details\.open \|\| details\.dataset\.agendaRendered === "true"\) return/);
  const row = renderer.slice(renderer.indexOf("export function renderCalendarTaskRow"), renderer.indexOf("function attachCalendarLiveReorder"));
  const collapsed = row.slice(row.indexOf("if (agendaCollapsed) {"), row.indexOf("const hydrateExpanded"));
  assert.doesNotMatch(collapsed, /renderCalendarQuantity\(/);
  assert.doesNotMatch(collapsed, /renderSubTodos\(/);
  assert.match(collapsed, /sws-calendar-todo-reminder/);
  assert.match(collapsed, /renderCalendarQuantitySummary\(/);
  assert.match(styles, /sws-calendar-agenda \.sws-calendar-todo\.is-agenda-collapsed/);
  assert.match(styles, /sws-calendar-agenda-disclosure/);
});
