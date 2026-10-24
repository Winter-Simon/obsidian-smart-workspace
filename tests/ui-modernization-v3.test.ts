import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calendarInspectorAnchorForDate, calendarOverviewVisibleSchedule, calendarOverviewWeekCapacity } from "../src/data/calendar.ts";
import { calendarReviewMatchingPreset, calendarReviewPresetLayers, calendarReviewTodoVisible, normalizeCalendarReviewLayers } from "../src/data/calendar-review.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Calendar week capacity grows with density, caps at six and reserves +N", () => {
  assert.equal(calendarOverviewWeekCapacity([0, 1, 3, 2, 0, 0, 0]), 4);
  assert.equal(calendarOverviewWeekCapacity([0, 5, 2, 1, 0, 0, 0]), 5);
  assert.equal(calendarOverviewWeekCapacity([0, 12, 2, 1, 0, 0, 0]), 6);
  assert.deepEqual(calendarOverviewVisibleSchedule([1, 2, 3, 4, 5, 6, 7], 5), { visible: [1, 2, 3, 4, 5], hidden: [6, 7] });
  const calendar = source("../src/render/calendar.ts");
  const css = source("../styles.css");
  assert.match(calendar, /state\.ordered\.length > effectiveCapacity \? Math\.max\(0, effectiveCapacity - 1\)/);
  assert.match(css, /min-height: calc\(4\.2rem \+ var\(--sws-overview-week-rows, 4\) \* 1\.75rem\)/);
  assert.match(css, /\.sws-calendar-overview-grid \{ grid-auto-rows: auto; column-gap: 2px; row-gap: 8px;/);
});

test("Review presets and fine filters select historical results without owner mutation", () => {
  assert.deepEqual([...calendarReviewPresetLayers("brief")], ["keyEvents", "dayState"]);
  assert.deepEqual([...calendarReviewPresetLayers("standard")], ["keyEvents", "important", "project", "dayState", "record"]);
  assert.equal(calendarReviewMatchingPreset(calendarReviewPresetLayers("complete")), "complete");
  const standard = calendarReviewPresetLayers("standard");
  assert.deepEqual(normalizeCalendarReviewLayers(["keyEvents", "unknown", "keyEvents", "record"]), ["keyEvents", "record"]);
  assert.deepEqual(normalizeCalendarReviewLayers(undefined), [...standard]);
  assert.equal(calendarReviewTodoVisible({ completed: true, important: true, source: "daily" }, standard), true);
  assert.equal(calendarReviewTodoVisible({ completed: true, important: false, source: "project" }, standard), true);
  assert.equal(calendarReviewTodoVisible({ completed: true, important: false, source: "daily" }, standard), false);
  assert.equal(calendarReviewTodoVisible({ completed: true, important: false, source: "daily-template" }, standard), false);
  assert.equal(calendarReviewTodoVisible({ completed: false, important: true, source: "daily" }, standard), false);
  assert.equal(calendarReviewTodoVisible({ completed: false, important: true, source: "daily" }, new Set(["unfinished"])), true);
  const calendar = source("../src/render/calendar.ts");
  assert.match(calendar, /plugin\.settings\.calendarReviewDisplayLayers = \[\.\.\.next\]/);
  assert.match(calendar, /plugin\.saveSettings\(\)/);
  assert.match(calendar, /"收卷 \/ 实录标记"/);
  assert.match(calendar, /refreshCalendarStage\(plugin, workspace\)/);
  const overview = calendar.slice(calendar.indexOf("function renderOverview"), calendar.indexOf("function suppressNativeTooltips"));
  assert.ok(overview.indexOf('day.createDiv("sws-calendar-overview-badges")') < overview.indexOf('day.createDiv("sws-calendar-overview-events")'));
  assert.match(overview, /badges\.createSpan\(\{ text: entryClosed \? "已收卷" : "有实录"/);
});

test("Outlook uses soft event strips without repeated dot markers", () => {
  const css = source("../styles.css");
  const calendar = source("../src/render/calendar.ts");
  assert.match(css, /\.sws-calendar-overview-event::before,[\s\S]*?width: 2px;[\s\S]*?height: 12px/);
  assert.doesNotMatch(css, /\.sws-calendar-overview-day \{[^}]*border-inline-end:/);
  assert.doesNotMatch(css, /\.sws-calendar-overview-day \{[^}]*border-block-end:/);
  assert.match(css, /\.sws-calendar-overview-grid \{ grid-auto-rows: auto; column-gap: 2px; row-gap: 8px;/);
  assert.match(css, /\.sws-calendar-overview-event\.is-important \{[^}]*background: color-mix/);
  assert.match(css, /\.sws-calendar-overview \.sws-calendar-project-deadline\.sws-calendar-overview-deadline \{[^}]*background: color-mix/);
  assert.match(css, /\.sws-calendar-overview-events \{[^}]*gap: 3px/);
  assert.match(calendar, /if \(perspective === "outlook"\) return date < today \? \[\] : calendarOutlookScheduleOrder\(items\)/);
  assert.match(calendar, /if \(calendarPerspectiveFor\(plugin\) === "natural"\) menu\.addItem/);
});

test("Inspector restores left/right placement, pinned-right docking, Escape and stale selection guard", () => {
  const calendar = source("../src/render/calendar.ts");
  const main = source("../src/main.ts");
  assert.match(main, /calendarDayInspectorOpen: boolean/);
  assert.match(main, /calendarDayInspectorPinned: boolean/);
  assert.match(main, /calendarDayInspectorSection: "items" \| "record" \| "reflection"/);
  assert.match(main, /if \(!this\.calendarDayInspectorPinned\) this\.calendarDayInspectorOpen = false/);
  assert.match(main, /calendarDayInspectorOpen: this\.calendarDayInspectorOpen/);
  assert.match(main, /calendarDayInspectorPinned: this\.calendarDayInspectorPinned/);
  assert.match(main, /this\.calendarDayInspectorOpen = snapshot\.calendarDayInspectorOpen/);
  assert.match(main, /this\.calendarDayInspectorPinned = snapshot\.calendarDayInspectorPinned/);
  assert.match(main, /this\.calendarDayInspectorSection = snapshot\.calendarDayInspectorSection/);
  assert.match(calendar, /left\.dataset\.inspectorPlaceLeft = "true"/);
  assert.match(calendar, /right\.dataset\.inspectorPlaceRight = "true"/);
  assert.match(calendar, /left\.addEventListener\("click", \(\) => place\("left"\)\)/);
  assert.match(calendar, /right\.addEventListener\("click", \(\) => place\("right"\)\)/);
  assert.match(calendar, /plugin\.calendarDayInspectorPinned = false/);
  assert.match(calendar, /plugin\.calendarDayInspectorPlacementPreference = placement/);
  assert.match(calendar, /plugin\.calendarDayInspectorLastFloatingPlacement = placement/);
  assert.match(calendar, /cell && cell\.left \+ cell\.width \/ 2 > board\.left \+ board\.width \/ 2 \? "left" : "right"/);
  assert.match(calendar, /if \(!plugin\.calendarDayInspectorPinned\) plugin\.calendarDayInspectorPlacementPreference = "auto"/);
  assert.doesNotMatch(calendar, /inspectorPrevious|inspectorNext/);
  assert.equal(calendarInspectorAnchorForDate("natural", "2026-09-15", "2026-09-30"), "2026-09-15");
  assert.equal(calendarInspectorAnchorForDate("natural", "2026-09-15", "2026-10-01"), "2026-10-01");
  assert.equal(calendarInspectorAnchorForDate("outlook", "2026-09-28", "2026-10-27"), "2026-09-28");
  assert.equal(calendarInspectorAnchorForDate("outlook", "2026-09-28", "2026-10-28"), "2026-10-28");
  assert.equal(calendarInspectorAnchorForDate("review", "2026-09-28", "2026-08-30"), "2026-09-28");
  assert.equal(calendarInspectorAnchorForDate("review", "2026-09-28", "2026-08-29"), "2026-08-29");
  assert.match(calendar, /inspector\.dataset\.placement = plugin\.calendarDayInspectorPinned \? "pinned-right" : `floating-\$\{plugin\.calendarDayInspectorLastFloatingPlacement\}`/);
  assert.match(calendar, /content\.toggleClass\("is-inspector-pinned", plugin\.calendarDayInspectorPinned\)/);
  assert.match(calendar, /const stage = state\?\.activeStage;[\s\S]*stage\?\.querySelectorAll<HTMLElement>\("\.sws-calendar-overview-day\.is-selected"\)/);
  assert.match(calendar, /if \(!plugin\.calendarDayInspectorOpen \|\| plugin\.calendarDayInspectorPinned\) return/);
  assert.match(calendar, /event\.target\.closest\("\.sws-calendar-overview-day, \.sws-calendar-day-inspector/);
  const dayClick = calendar.slice(calendar.indexOf('day.addEventListener("click"'), calendar.indexOf('day.addEventListener("dblclick"'));
  assert.match(dayClick, /plugin\.selectCalendarDate\(cell\.date\)/);
  assert.doesNotMatch(dayClick, /closeCalendarInspector/);
  assert.match(calendar, /if \(!plugin\.calendarDayInspectorOpen \|\| plugin\.calendarSelectionSequence !== sequence/);
  assert.match(calendar, /previousSection === section && inspector\.dataset\.renderedDate === date/);
  assert.match(calendar, /event\.key !== "Escape"/);
  assert.match(calendar, /grid-area: 1 \/ 1|content\.toggleClass\("is-inspector-pinned"/);
  assert.doesNotMatch(calendar, /text: "展开全文", cls: "sws-calendar-inspector-record-expand"/);
  assert.doesNotMatch(calendar, /recordExpand\.hidden = recordPreview\.scrollHeight <= recordPreview\.clientHeight \+ 1/);
  assert.match(calendar, /recordCard\.createDiv\(\{ text: recordText \|\| "尚无实录", cls: "sws-calendar-inspector-record" \}\)/);
});

test("Focus stepper accepts direct input and only buttons step", () => {
  const modal = source("../src/actions/focus-modal.ts");
  assert.match(modal, /const timing = content\.createDiv\("sws-focus-timing"\)/);
  assert.match(modal, /const timingSummary = timing\.createDiv\("sws-focus-timing-summary"\)/);
  assert.doesNotMatch(modal, /text: "调整 ›"/);
  assert.match(modal, /createDiv\("sws-focus-timing-field"\)/);
  assert.match(modal, /input\.addEventListener\("wheel", \(event\) => event\.preventDefault\(\)/);
  assert.match(modal, /event\.key === "ArrowUp" \|\| event\.key === "ArrowDown"/);
  assert.match(modal, /input\.addEventListener\("blur", \(\) => commit/);
  assert.match(modal, /if \(event\.key !== "Enter"\) return/);
  assert.match(modal, /decrement\.addEventListener\("click"/);
  assert.match(modal, /increment\.addEventListener\("click"/);
  assert.doesNotMatch(modal, /value\.addEventListener\("click"/);
  const stepperStart = modal.indexOf('const decrement = value.createEl("button"');
  const stepperEnd = modal.indexOf("const commit =", stepperStart);
  const stepper = modal.slice(stepperStart, stepperEnd);
  assert.ok(stepper.indexOf("const decrement") < stepper.indexOf("const input"));
  assert.ok(stepper.indexOf("const input") < stepper.indexOf("const increment"));
  assert.ok(stepper.indexOf("const increment") < stepper.indexOf("field.unit"));
});

test("Source picker keeps keyboard navigation, soft selection and scroll visibility", () => {
  const modal = source("../src/actions/focus-modal.ts");
  const css = source("../styles.css");
  for (const key of ["ArrowDown", "ArrowUp", "Escape", "Enter"]) assert.match(modal, new RegExp(key));
  assert.match(modal, /scrollIntoView\(\{ block: "nearest" \}\)/);
  assert.match(modal, /sws-focus-picker-search/);
  assert.match(modal, /sws-focus-picker-tabs/);
  assert.match(modal, /focusPickerProjects\(groups\.projects\)/);
  assert.match(modal, /focusPickerRecent\(groups\)/);
  assert.match(modal, /sws-focus-picker-results/);
  assert.match(css, /\.sws-focus-source-popover\.sws-focus-picker-compact \{[\s\S]*?flex-direction: column/);
  assert.match(css, /\.sws-focus-picker-tabs \{[^}]*grid-template-columns: repeat\(3/);
  assert.match(css, /\.sws-focus-picker-results \{[^}]*overflow-y: auto/);
  assert.match(css, /\.sws-focus-source-option\.is-selected \{ background: color-mix\(in srgb, var\(--interactive-accent\) 2\.5%/);
  const option = css.match(/\.sws-focus-source-option \{([^}]*)\}/)?.[1] ?? "";
  assert.doesNotMatch(option, /border-block-end/);
});

test("Streak removes visible reference label; Calendar motion and fixed Icon Rail respect reduced motion", () => {
  const workspace = source("../src/render/workspace.ts");
  const calendar = source("../src/render/calendar.ts");
  const css = source("../styles.css");
  assert.doesNotMatch(workspace, /text: "Streak 参考 65%"/);
  assert.match(workspace, /"aria-label": "Streak 参考线 65%"/);
  const scroll = source("../src/render/calendar-week-scroll.ts");
  assert.doesNotMatch(calendar, /duration: 345|outgoing.animate|is-calendar-incoming/);
  assert.match(scroll, /createCalendarWeekScroll/);
  assert.match(scroll, /removeEventListener\("scroll", schedule\)/);
  const dayRefresh = calendar.slice(calendar.indexOf("export async function refreshCalendarDayData"), calendar.indexOf("function closeCalendarInspector"));
  assert.match(dayRefresh, /const stage = state\?\.activeStage/);
  assert.match(dayRefresh, /request !== state\.modelRequestGeneration \|\| state\.activeStage !== stage/);
  assert.match(calendar, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.sws-workspace-body \{[^}]*grid-template-columns: 56px minmax\(0, 1fr\)/);
  assert.doesNotMatch(css, /\.sws-workspace-rail \.sws-primary-nav-item::after/);
  assert.match(css, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \{[^}]*background: var\(--sws-nav-selected-surface\);[^}]*color: var\(--text-normal\)/);
  assert.match(css, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \.sws-primary-nav-icon \{[^}]*opacity: 1/);
  assert.match(css, /button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \.sws-nav-glyph \.sws-nav-cutout \{[^}]*fill: white;[^}]*stroke: none/s);
  assert.doesNotMatch(css, /is-rail-collapsed/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.sws-primary-nav-item,[\s\S]*?\.sws-primary-nav-icon \{[\s\S]*?transition: none/);
});

test("V4 Calendar colors, Key Event capacity and project deadlines use the new presentation defaults", () => {
  const calendar = source("../src/render/calendar.ts");
  const model = source("../src/settings/model.ts");
  const settings = source("../src/settings/tab.ts");
  const css = source("../styles.css");
  assert.match(model, /calendarProjectDeadlinesEnabled: true/);
  assert.match(model, /calendarColors: \{ \.\.\.DEFAULT_CALENDAR_COLORS \}/);
  assert.match(calendar, /root\.style\.setProperty\(`--sws-calendar-color-\$\{key\}`, value\)/);
  assert.match(settings, /private addCalendarColorPreferences/);
  assert.match(settings, /"keyEvent", "关键"/);
  assert.match(settings, /"projectDeadline", "截止"/);
  for (const key of ["keyEvent", "normal", "important", "projectDeadline", "routine"]) {
    assert.match(css, new RegExp(`var\\(--sws-calendar-color-${key}`));
  }
  assert.match(calendar, /keyEvents\.length <= 3 \? keyEvents\.length : keyEvents\.length === 4 && roomForFourth \? 4 : 3/);
});
