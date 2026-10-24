import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { calendarWeekDates, calendarWeekEventCapacity } from "../src/data/calendar.ts";
import { FOCUSED_FLASHNOTE_CAPTURE_SCRIPT } from "../src/actions/focused-flashnote-capture.ts";

const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("0.17.1 Quick Capture watermark has one visual source and no tooltip duplicate", () => {
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$hint\.IsHitTestVisible=\$false/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$hint\.Visibility=if\(\[string\]::IsNullOrEmpty\(\$box\.Text\)/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$box\.ToolTip=\$targetPlaceholders/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$box\.ToolTip=\$null/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$box\.Padding='16,10,10,10'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$hint\.Margin='20,10,10,10'/);
});

test("0.18.0 Quick Capture has configurable image identity, independent target and complete-radius primary", () => {
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /M 2,1 L 10,1 L 14,5 L 14,13 L 6,13 L 2,9 Z/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /个人工作区/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$setIdentityImage=\{param\(\$path,\$fallback\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_IMAGE_BASE64/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_FALLBACK_IMAGE_BASE64/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_ORGANIZATION_BASE64/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\[Windows\.Controls\.Grid\]::SetColumn\(\$selectorButton,1\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /CornerRadiusProperty,\[Windows\.CornerRadius\]::new\(10\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$selectorPopup\.Width=160/);
});

test("0.19.1 month uses a persistent stage and stable primary command bar", () => {
  const toolbar = renderer.slice(renderer.indexOf("export function patchCalendarHeaderContext"), renderer.indexOf("export async function renderTacticalWeekWorkspace"));
  assert.doesNotMatch(toolbar, /总览/);
  assert.doesNotMatch(toolbar, /详情/);
  assert.doesNotMatch(toolbar, /createSegmentedControl\(primary/);
  assert.doesNotMatch(toolbar, /label: "日历显示模式"/);
  assert.match(toolbar, /text: "显示 ▾"/);
  assert.match(renderer, /"brief", "精简"/);
  assert.match(toolbar, /sws-header-calendar-navigation/);
  assert.match(toolbar, /sws-header-calendar-views/);
  assert.match(main, /setCalendarMonthPresentation/);
  assert.doesNotMatch(main, /calendarMonthPresentation === "overview" \? "agenda" : "overview"/);
  assert.match(main, /calendarMonthPresentation: CalendarMonthPresentation/);
  assert.match(renderer, /CalendarMonthModel/);
  assert.match(renderer, /patchDayInspector/);
  assert.match(styles, /sws-calendar-stage/);
  assert.doesNotMatch(styles, /scaleX\(/);
});

test("0.19.7 week is a fixed seven-day execution workspace", () => {
  assert.deepEqual(calendarWeekDates("2027-01-01").length, 7);
  assert.equal(calendarWeekEventCapacity(360), 9);
  const week = renderer.slice(renderer.indexOf("async function renderWeek"), renderer.indexOf("async function renderList"));
  assert.match(week, /sws-weekly-execution-workspace/);
  assert.doesNotMatch(week, /sws-weekly-focus/);
  assert.match(week, /sws-weekly-nodes/);
  assert.doesNotMatch(week, /calendarWeekDays|renderCalendarEventStrip|loadDiaryOverviewDate/);
  assert.doesNotMatch(styles, /data-week-days="14"/);
});

test("0.17.1 overview hides past event content without deleting date cells", () => {
  const overview = renderer.slice(renderer.indexOf("function renderOverview"), renderer.indexOf("function overviewTodoKey"));
  assert.match(overview, /if \(perspective === "natural" && date < today\) return \[\]/);
  assert.match(overview, /is-past-events-hidden/);
  assert.match(styles, /is-past-events-hidden/);
});

test("0.17.1 agenda disclosure is a vector chevron, not a text control", () => {
  const agenda = renderer.slice(renderer.indexOf("export function renderCalendarTaskRow"), renderer.indexOf("function agendaRowNeedsExpansion"));
  assert.match(agenda, /createEl\("button", \{ cls: "sws-calendar-agenda-disclosure"/);
  assert.match(agenda, /setIcon\(disclosure, "chevron-right"\)/);
  assert.doesNotMatch(agenda, /text: "展开"/);
});
